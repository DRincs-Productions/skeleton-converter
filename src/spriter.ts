import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { XMLParser } from "fast-xml-parser";
import { decodePng, packImages, type PackInput, type RgbaImage } from "./image";

// Spriter (BrashMonkey .scml / .scon) -> Spine-style JSON 3.8 + atlas.
//
// Model: an entity is a skeleton. Every bone timeline becomes a bone. Every sprite timeline becomes
// a bone (its own transform) plus a slot with region attachments (one per file/pivot it uses). The
// hierarchy and the setup pose come from the first mainline key that uses a timeline, because Spine
// bones have a fixed parent. Spriter angles are degrees counter-clockwise with y up, like Spine.

// biome-ignore lint/suspicious/noExplicitAny: Spriter data is untyped XML/JSON, narrowed by the helpers below
type Obj = Record<string, any>;
type Images = Record<string, RgbaImage> | ((path: string) => RgbaImage);

export interface Options {
    /** Atlas and output name. @default the entity name */
    name?: string;
    /** Entity to convert (name or index). @default the first one */
    entity?: string;
    /** Largest atlas page side. @default 2048 */
    maxSize?: number;
    /** Transparent pixels kept between images. @default 2 */
    padding?: number;
}

export interface Conversion {
    json: Record<string, unknown>;
    atlas: string;
    pages: { fileName: string; png: Uint8Array }[];
    warnings: string[];
}

// biome-ignore lint/suspicious/noExplicitAny: items are untyped Spriter nodes
const arr = (v: unknown): any[] =>
    v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : [v];
const num = (v: unknown, d: number): number => {
    if (v === undefined || v === null || v === "") return d;
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
};
const round = (v: number): number => Math.round(v * 1e4) / 1e4;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

/** True for SCML text or a parsed SCON (or parsed SCML) object. */
export function is(input: string | object): boolean {
    if (typeof input === "string") return /<spriter_data[\s>]/.test(input.slice(0, 4096));
    const o = input as Obj | null;
    if (!o || typeof o !== "object") return false;
    if (o.spriter_data) return true;
    return Array.isArray(o.entity) && (o.scon_version !== undefined || Array.isArray(o.folder));
}

function parseSource(source: string | object): Obj {
    if (typeof source === "string") {
        const text = source.trim();
        if (text.startsWith("{")) return parseSource(JSON.parse(text));
        const doc = new XMLParser({
            ignoreAttributes: false,
            attributeNamePrefix: "",
            parseAttributeValue: false,
        }).parse(text);
        if (!doc.spriter_data) throw new Error("Not a Spriter file: no <spriter_data> element");
        return doc.spriter_data;
    }
    const o = source as Obj;
    return o.spriter_data ?? o;
}

// ---------------------------------------------------------------- curves

interface Curve {
    type: string;
    c: number[];
}

function bernstein(values: number[], t: number): number {
    const v = values.slice();
    for (let n = v.length - 1; n > 0; n--)
        for (let i = 0; i < n; i++) v[i] += (v[i + 1] - v[i]) * t;
    return v[0];
}

/** Eased progress (0..1) of a Spriter curve at time fraction t. */
function ease(curve: Curve, t: number): number {
    const { type, c } = curve;
    if (type === "instant") return t < 1 ? 0 : 1;
    if (type === "quadratic") return bernstein([0, c[0], 1], t);
    if (type === "cubic") return bernstein([0, c[0], c[1], 1], t);
    if (type === "quartic") return bernstein([0, c[0], c[1], c[2], 1], t);
    if (type === "quintic") return bernstein([0, c[0], c[1], c[2], c[3], 1], t);
    if (type === "bezier") {
        const [x1, y1, x2, y2] = c;
        const bez = (a: number, b: number, s: number) =>
            3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
        let lo = 0;
        let hi = 1;
        for (let i = 0; i < 30; i++) {
            const mid = (lo + hi) / 2;
            if (bez(x1, x2, mid) < t) lo = mid;
            else hi = mid;
        }
        return bez(y1, y2, (lo + hi) / 2);
    }
    return t;
}

/** Spine 3.8 curve fields of a Spriter curve (linear = none). Quartic/quintic are fitted by a cubic. */
function curveFields(curve: Curve, warn: (m: string) => void): Obj {
    const { type, c } = curve;
    if (type === "instant") return { curve: "stepped" };
    if (type === "linear") return {};
    if (type === "bezier")
        return { curve: round(c[0]), c2: round(c[1]), c3: round(c[2]), c4: round(c[3]) };
    // Polynomials in time are cubic Beziers with control x at 1/3 and 2/3.
    if (type === "quadratic")
        return {
            curve: 0.3333,
            c2: round((2 * c[0]) / 3),
            c3: 0.6667,
            c4: round((1 + 2 * c[0]) / 3),
        };
    if (type === "cubic") return { curve: 0.3333, c2: round(c[0]), c3: 0.6667, c4: round(c[1]) };
    if (type === "quartic" || type === "quintic") {
        warn(`${type} curves are approximated by a cubic Bezier`);
        let s11 = 0;
        let s12 = 0;
        let s22 = 0;
        let r1 = 0;
        let r2 = 0;
        for (let i = 1; i < 20; i++) {
            const t = i / 20;
            const b1 = 3 * (1 - t) * (1 - t) * t;
            const b2 = 3 * (1 - t) * t * t;
            const r = ease(curve, t) - t * t * t;
            s11 += b1 * b1;
            s12 += b1 * b2;
            s22 += b2 * b2;
            r1 += b1 * r;
            r2 += b2 * r;
        }
        const det = s11 * s22 - s12 * s12;
        return {
            curve: 0.3333,
            c2: round((r1 * s22 - r2 * s12) / det),
            c3: 0.6667,
            c4: round((s11 * r2 - s12 * r1) / det),
        };
    }
    return {};
}

// ---------------------------------------------------------------- parsed model

interface Key {
    time: number;
    spin: number;
    curve: Curve;
    x: number;
    y: number;
    angle: number;
    sx: number;
    sy: number;
    a: number;
    folder: number;
    file: number;
    px?: number;
    py?: number;
}

interface Timeline {
    id: number;
    name: string;
    type: string;
    keys: Key[];
}

interface Ref {
    id: number;
    parent: number;
    timeline: number;
    z: number;
}

interface MainKey {
    time: number;
    bones: Ref[];
    objects: Ref[];
}

interface Anim {
    name: string;
    length: number;
    looping: boolean;
    main: MainKey[];
    timelines: Map<number, Timeline>;
    events: { name: string; times: number[] }[];
}

interface FileInfo {
    name: string;
    px: number;
    py: number;
}

interface Node {
    kind: "bone" | "sprite";
    name: string; // spine bone (and slot) name
    parent: Node | null;
    setup: Key;
    z: number;
    order: number;
}

function parseKey(k: Obj): Key {
    const p = obj(k.bone ?? k.object);
    const type = String(k.curve_type ?? "linear");
    return {
        time: num(k.time, 0),
        spin: num(k.spin, 1),
        curve: { type, c: [num(k.c1, 0), num(k.c2, 0), num(k.c3, 0), num(k.c4, 0)] },
        x: num(p.x, 0),
        y: num(p.y, 0),
        angle: num(p.angle, 0),
        sx: num(p.scale_x, 1),
        sy: num(p.scale_y, 1),
        a: num(p.a, 1),
        folder: num(p.folder, 0),
        file: num(p.file, 0),
        px: p.pivot_x === undefined ? undefined : num(p.pivot_x, 0),
        py: p.pivot_y === undefined ? undefined : num(p.pivot_y, 1),
    };
}

function parseAnim(a: Obj, index: number): Anim {
    const timelines = new Map<number, Timeline>();
    arr(a.timeline).forEach((t, i) => {
        const id = num(t.id, i);
        const keys = arr(t.key).map(parseKey);
        keys.sort((p, q) => p.time - q.time);
        timelines.set(id, {
            id,
            name: String(t.name ?? `timeline_${id}`),
            type: String(t.object_type ?? "sprite"),
            keys,
        });
    });
    const ref = (r: Obj, i: number): Ref => ({
        id: num(r.id, i),
        parent: num(r.parent, -1),
        timeline: num(r.timeline, -1),
        z: num(r.z_index, 0),
    });
    const main = arr(obj(a.mainline).key).map((k) => ({
        time: num(k.time, 0),
        bones: arr(k.bone_ref).map(ref),
        objects: arr(k.object_ref).map(ref),
    }));
    main.sort((p, q) => p.time - q.time);
    const looping =
        a.looping === undefined ? true : !(a.looping === false || String(a.looping) === "false");
    return {
        name: String(a.name ?? `animation_${index}`),
        length: num(a.length, 0),
        looping,
        main,
        timelines,
        events: arr(a.eventline).map((e) => ({
            name: String(e.name ?? "event"),
            times: arr(e.key).map((k) => num(k.time, 0)),
        })),
    };
}

// ---------------------------------------------------------------- conversion

/** Converts Spriter data (SCML text, SCON text or parsed object) and its images to a Spine-style skeleton. */
export function toSpine(
    source: string | object,
    images: Images,
    options: Options = {},
): Conversion {
    const data = parseSource(source);
    const warnings = new Set<string>();
    const warn = (m: string) => warnings.add(m);

    const files = new Map<string, FileInfo>();
    arr(data.folder).forEach((f, fi) => {
        const folderId = num(f.id, fi);
        arr(f.file).forEach((file, i) => {
            if (file.type && file.type !== "image")
                warn(`File "${file.name}" has type ${file.type}, which is not supported`);
            files.set(`${folderId}/${num(file.id, i)}`, {
                name: String(file.name ?? "").replace(/\\/g, "/"),
                px: num(file.pivot_x, 0),
                py: num(file.pivot_y, 1),
            });
        });
    });
    if (data.atlas) warn("Spriter atlases are ignored: images are packed again");

    const entities = arr(data.entity);
    if (!entities.length) throw new Error("The Spriter file has no entity");
    const wanted = options.entity;
    const entityIndex =
        wanted === undefined
            ? 0
            : entities.findIndex((e, i) => e.name === wanted || String(num(e.id, i)) === wanted);
    if (entityIndex < 0) throw new Error(`Spriter entity "${wanted}" not found`);
    const entity = entities[entityIndex];
    if (entities.length > 1 && wanted === undefined)
        warn(`The file has ${entities.length} entities: converted "${entity.name}"`);
    if (entity.var_defs) warn("Entity variables are not supported");
    if (arr(entity.character_map).length) warn("Character maps are not supported");
    for (const info of arr(entity.obj_info)) {
        if (info.type && info.type !== "bone" && info.type !== "sprite")
            warn(`Object "${info.name}" of type ${info.type} is not supported`);
    }

    const anims = arr(entity.animation).map(parseAnim);
    const rawAnims = arr(entity.animation);

    // --- nodes (bones, and one bone + slot per sprite), registered in animation order
    const nodes = new Map<string, Node>();
    const usedNames = new Set<string>(["root"]);
    const uniqueName = (base: string) => {
        let n = base;
        for (let i = 2; usedNames.has(n); i++) n = `${base}_${i}`;
        usedNames.add(n);
        return n;
    };
    // Timeline id -> node, per animation (names are matched across animations).
    const nodeOf: Map<number, Node>[] = [];
    const parentWarned = new Set<string>();

    anims.forEach((anim, ai) => {
        const map = new Map<number, Node>();
        nodeOf.push(map);
        const rawA = rawAnims[ai];
        if (arr(rawA.soundline).length)
            warn(`Animation "${anim.name}": sound lines are not supported`);
        const meta = obj(rawA.meta);
        if (arr(meta.varline).length)
            warn(`Animation "${anim.name}": variable lines are not supported`);
        if (arr(meta.tagline).length) warn(`Animation "${anim.name}": tag lines are not supported`);
        const seenNames = new Map<string, number>();
        const keyOf = (tl: Timeline, kind: string) => {
            const k = `${kind}:${tl.name}`;
            const prev = seenNames.get(k);
            if (prev !== undefined && prev !== tl.id) return `${k}#${tl.id}`;
            seenNames.set(k, tl.id);
            return k;
        };
        for (const mk of anim.main) {
            const boneRefs = new Map(mk.bones.map((r) => [r.id, r]));
            const toNode = (r: Ref, kind: "bone" | "sprite"): Node | null => {
                const tl = anim.timelines.get(r.timeline);
                if (!tl) return null;
                if (kind === "bone" ? tl.type !== "bone" : tl.type !== "sprite") {
                    if (kind === "sprite")
                        warn(
                            `Animation "${anim.name}": ${tl.type} object "${tl.name}" is not supported and was skipped`,
                        );
                    else
                        warn(
                            `Animation "${anim.name}": bone reference "${tl.name}" is not a bone timeline and was skipped`,
                        );
                    return null;
                }
                const key = keyOf(tl, kind);
                let node = nodes.get(key);
                if (!node) {
                    node = {
                        kind,
                        name: uniqueName(tl.name),
                        parent: null,
                        setup: tl.keys[0],
                        z: r.z,
                        order: nodes.size,
                    };
                    if (!node.setup) return null;
                    nodes.set(key, node);
                    (node as Node & { fresh?: boolean }).fresh = true;
                }
                map.set(tl.id, node);
                return node;
            };
            const link = (node: Node, r: Ref) => {
                const parentRef = boneRefs.get(r.parent);
                const parent = parentRef ? (map.get(parentRef.timeline) ?? null) : null;
                const fresh = (node as Node & { fresh?: boolean }).fresh;
                if (fresh) {
                    node.parent = parent;
                    (node as Node & { fresh?: boolean }).fresh = false;
                } else if (node.parent !== parent && !parentWarned.has(node.name)) {
                    parentWarned.add(node.name);
                    warn(`"${node.name}" changes parent between keys: the first parent is kept`);
                }
            };
            // Bones in id order, so parents are known first.
            for (const r of mk.bones) {
                const node = toNode(r, "bone");
                if (node) link(node, r);
            }
            for (const r of mk.objects) {
                const node = toNode(r, "sprite");
                if (node) link(node, r);
            }
        }
    });

    // --- bone list, parents first
    const rootName = "root";
    const bones: Obj[] = [{ name: rootName }];
    const emitted = new Set<Node>();
    const visit = (node: Node) => {
        if (emitted.has(node)) return;
        const chain: Node[] = [];
        for (let n: Node | null = node; n && !emitted.has(n); n = n.parent) {
            if (chain.includes(n)) break; // cycle guard
            chain.push(n);
        }
        for (const n of chain.reverse()) {
            emitted.add(n);
            const b: Obj = {
                name: n.name,
                parent: n.parent && emitted.has(n.parent) ? n.parent.name : rootName,
            };
            if (n.setup.x) b.x = round(n.setup.x);
            if (n.setup.y) b.y = round(n.setup.y);
            if (n.setup.angle) b.rotation = round(n.setup.angle);
            if (n.setup.sx !== 1) b.scaleX = round(n.setup.sx);
            if (n.setup.sy !== 1) b.scaleY = round(n.setup.sy);
            bones.push(b);
        }
    };
    const all = [...nodes.values()];
    all.forEach(visit);

    // --- slots (setup draw order = z at first appearance)
    const sprites = all
        .filter((n) => n.kind === "sprite")
        .sort((p, q) => p.z - q.z || p.order - q.order);
    const slotIndex = new Map(sprites.map((n, i) => [n, i]));

    // --- attachments
    const atts = new Map<Node, Map<string, Obj>>();
    const usedFiles = new Map<string, FileInfo>();
    const lookup = (path: string): RgbaImage => {
        const img = typeof images === "function" ? images(path) : images[path];
        if (!img) throw new Error(`Spriter image "${path}" not provided`);
        return img;
    };
    const attachmentFor = (node: Node, k: Key): string | null => {
        const file = files.get(`${k.folder}/${k.file}`);
        if (!file) {
            warn(`"${node.name}" uses a missing file ${k.folder}/${k.file}`);
            return null;
        }
        usedFiles.set(file.name, file);
        const base = file.name.replace(/\.[^./]+$/, "");
        const px = k.px ?? file.px;
        const py = k.py ?? file.py;
        const custom = px !== file.px || py !== file.py;
        const name = custom ? `${base}@${round(px)}_${round(py)}` : base;
        let map = atts.get(node);
        if (!map) {
            map = new Map();
            atts.set(node, map);
        }
        if (!map.has(name)) {
            const img = lookup(file.name);
            const a: Obj = {
                x: round((0.5 - px) * img.width),
                y: round((0.5 - py) * img.height),
                width: img.width,
                height: img.height,
            };
            if (name !== base) a.path = base;
            map.set(name, a);
        }
        return name;
    };
    const hex = (a: number) =>
        Math.round(Math.max(0, Math.min(1, a)) * 255)
            .toString(16)
            .padStart(2, "0");

    const slots = sprites.map((n) => {
        const s: Obj = { name: n.name, bone: n.name };
        const att = attachmentFor(n, n.setup);
        if (att) s.attachment = att;
        if (n.setup.a !== 1) s.color = `ffffff${hex(n.setup.a)}`;
        return s;
    });

    // --- animations
    const animations: Record<string, Obj> = {};
    const eventNames = new Set<string>();
    anims.forEach((anim, ai) => {
        const map = nodeOf[ai];
        const L = anim.length;
        const boneOut: Record<string, Obj> = {};
        const slotOut: Record<string, Obj> = {};
        const cf = (k: Key) => curveFields(k.curve, warn);

        // Keys plus the closing key at the animation length (looping returns to the first key).
        const extend = (keys: Key[]): Key[] => {
            const last = keys[keys.length - 1];
            if (last.time >= L) return keys;
            return [...keys, { ...(anim.looping ? keys[0] : last), time: L }];
        };
        const track = (
            keys: Key[],
            mk: (k: Key) => Obj,
            identity: (k: Key) => boolean,
        ): Obj[] | null => {
            if (keys.every(identity)) return null;
            const ext = extend(keys);
            return ext.map((k, i) => ({
                time: round(k.time / 1000),
                ...mk(k),
                ...(i < ext.length - 1 ? cf(k) : {}),
            }));
        };

        const seen = new Set<Node>();
        for (const [tlId, node] of map) {
            if (seen.has(node)) continue;
            seen.add(node);
            const tl = anim.timelines.get(tlId);
            if (!tl?.keys.length) continue;
            const keys = tl.keys;
            const s = node.setup;
            const out: Obj = {};
            const eq = (a: number, b: number) => Math.abs(a - b) < 1e-6;

            const translate = track(
                keys,
                (k) => ({ x: round(k.x - s.x), y: round(k.y - s.y) }),
                (k) => eq(k.x, s.x) && eq(k.y, s.y),
            );
            if (translate) out.translate = translate;

            const sx = s.sx || 1;
            const sy = s.sy || 1;
            const scale = track(
                keys,
                (k) => ({ x: round(k.sx / sx), y: round(k.sy / sy) }),
                (k) => eq(k.sx, s.sx) && eq(k.sy, s.sy),
            );
            if (scale) out.scale = scale;

            const rotate = rotation(extend(keys), keys, s.angle, cf);
            if (rotate) out.rotate = rotate;
            if (Object.keys(out).length) boneOut[node.name] = out;

            if (node.kind === "sprite") {
                const slotTracks: Obj = {};
                // "alpha" is understood by Spine 4.x and Rigby2D; the 3.8 "color" timeline is not read by Spine 4.
                const alpha = track(
                    keys,
                    (k) => ({ value: round(k.a) }),
                    (k) => eq(k.a, s.a),
                );
                if (alpha) slotTracks.alpha = alpha;
                slotTracks.attachment = attachmentTrack(anim, tlId, keys, node);
                slotOut[node.name] = slotTracks;
            }
        }
        // Sprites that this animation never shows are hidden.
        for (const n of sprites)
            if (!seen.has(n)) slotOut[n.name] = { attachment: [{ time: 0, name: null }] };

        const out: Obj = {};
        if (Object.keys(boneOut).length) out.bones = boneOut;
        if (Object.keys(slotOut).length) out.slots = slotOut;
        const drawOrder = drawOrderTrack(anim, map, slotIndex, sprites.length);
        if (drawOrder) out.drawOrder = drawOrder;
        const events: Obj[] = [];
        for (const e of anim.events) {
            eventNames.add(e.name);
            for (const t of e.times) events.push({ time: round(t / 1000), name: e.name });
        }
        if (events.length) out.events = events.sort((p, q) => p.time - q.time);
        out.loop = anim.looping;
        let name = anim.name;
        for (let i = 2; name in animations; i++) name = `${anim.name}_${i}`;
        animations[name] = out;
    });

    function attachmentTrack(anim: Anim, tlId: number, keys: Key[], node: Node): Obj[] {
        const times = new Set<number>([0]);
        for (const mk of anim.main) times.add(mk.time);
        for (const k of keys) times.add(k.time);
        const out: Obj[] = [];
        let prev: string | null | undefined;
        for (const t of [...times].sort((p, q) => p - q)) {
            let mk = anim.main[0];
            for (const m of anim.main) if (m.time <= t) mk = m;
            const present = mk?.objects.some((r) => r.timeline === tlId);
            let key = keys[0];
            for (const k of keys) if (k.time <= t) key = k;
            const att = present ? attachmentFor(node, key) : null;
            if (att !== prev) out.push({ time: round(t / 1000), name: att });
            prev = att;
        }
        return out;
    }

    // --- pack images
    const inputs: PackInput[] = [];
    for (const [name, file] of usedFiles)
        inputs.push({ name: name.replace(/\.[^./]+$/, ""), image: lookup(file.name) });
    const name = options.name ?? String(entity.name ?? "spriter");
    const packed = packImages(inputs, { name, maxSize: options.maxSize, padding: options.padding });

    const skinAttachments: Record<string, Record<string, Obj>> = {};
    for (const [node, map] of atts) skinAttachments[node.name] = Object.fromEntries(map);

    const json: Record<string, unknown> = {
        skeleton: { spine: "3.8.99", images: "" },
        bones,
        slots,
        skins: [{ name: "default", attachments: skinAttachments }],
        ...(eventNames.size
            ? { events: Object.fromEntries([...eventNames].map((e) => [e, {}])) }
            : {}),
        animations,
    };
    return { json, atlas: packed.atlas, pages: packed.pages, warnings: [...warnings] };
}

/** Rotate track: Spriter spin decides the direction, Spine always takes the short way, so long turns get helper keys. */
function rotation(ext: Key[], keys: Key[], setupAngle: number, cf: (k: Key) => Obj): Obj[] | null {
    if (keys.every((k) => Math.abs(k.angle - setupAngle) < 1e-6)) return null;
    const out: Obj[] = [];
    let cum = ext[0].angle - setupAngle;
    for (let i = 0; i < ext.length; i++) {
        const k = ext[i];
        const last = i === ext.length - 1;
        if (last) {
            out.push({ time: round(k.time / 1000), angle: round(cum) });
            break;
        }
        const next = ext[i + 1];
        const mod = (v: number) => ((v % 360) + 360) % 360;
        let d: number;
        if (k.spin > 0) d = mod(next.angle - k.angle);
        else if (k.spin < 0) d = -mod(k.angle - next.angle);
        else {
            d = mod(next.angle - k.angle);
            if (d > 180) d -= 360;
        }
        const stepped = k.spin === 0 || k.curve.type === "instant";
        const n = stepped ? 1 : Math.ceil(Math.abs(d) / 170);
        if (n > 1) {
            out.push({ time: round(k.time / 1000), angle: round(cum) });
            for (let j = 1; j < n; j++) {
                const f = j / n;
                out.push({
                    time: round((k.time + f * (next.time - k.time)) / 1000),
                    angle: round(cum + d * ease(k.curve, f)),
                });
            }
        } else {
            out.push({
                time: round(k.time / 1000),
                angle: round(cum),
                ...(k.spin === 0 ? { curve: "stepped" } : cf(k)),
            });
        }
        cum += d;
    }
    return out;
}

function drawOrderTrack(
    anim: Anim,
    map: Map<number, Node>,
    slotIndex: Map<Node, number>,
    count: number,
): Obj[] | null {
    const result: Obj[] = [];
    let any = false;
    for (const mk of anim.main) {
        const present: { idx: number; z: number }[] = [];
        for (const r of mk.objects) {
            const node = map.get(r.timeline);
            const idx = node && slotIndex.get(node);
            if (idx !== undefined) present.push({ idx, z: r.z });
        }
        present.sort((p, q) => p.z - q.z || p.idx - q.idx);
        const positions = present.map((p) => p.idx).sort((p, q) => p - q);
        const desired = Array.from({ length: count }, (_, i) => i);
        present.forEach((p, j) => {
            desired[positions[j]] = p.idx;
        });
        const offsets: Obj[] = [];
        for (let s = 0; s < count; s++) {
            const final = desired.indexOf(s);
            if (final !== s)
                offsets.push({
                    slot: [...slotIndex].find(([, i]) => i === s)?.[0].name,
                    offset: final - s,
                });
        }
        if (offsets.length) any = true;
        result.push({ time: round(mk.time / 1000), ...(offsets.length ? { offsets } : {}) });
    }
    return any ? result : null;
}

// ---------------------------------------------------------------- files

export interface ConvertFileOptions {
    /** Folder to write `<name>.json`, `<name>.atlas` and the page PNGs to. @default the folder of the input */
    outDir?: string;
    /** Space used to indent the written JSON. @default 0 */
    indent?: number;
    /** Entity to convert. @default the first one */
    entity?: string;
}

/**
 * Converts a `.scml` or `.scon` file; its PNGs are read relative to it. Writes `<name>.json`,
 * `<name>.atlas` and the atlas page PNGs, and returns the written paths.
 */
export async function convertFile(
    path: string,
    { outDir, indent = 0, entity }: ConvertFileOptions = {},
): Promise<{ json: string; atlas: string; images: string[]; warnings: string[] }> {
    const text = await readFile(path, "utf8");
    if (!is(text.trim().startsWith("{") ? JSON.parse(text) : text))
        throw new Error(`${path} is not a Spriter file`);
    const data = parseSource(text);
    const folder = dirname(resolve(path));
    const loaded: Record<string, RgbaImage> = {};
    for (const f of arr(data.folder)) {
        for (const file of arr(f.file)) {
            const rel = String(file.name ?? "").replace(/\\/g, "/");
            if (!rel || rel in loaded) continue;
            try {
                loaded[rel] = decodePng(new Uint8Array(await readFile(resolve(folder, rel))));
            } catch {
                // reported when the file is used
            }
        }
    }
    const name = basename(path, extname(path));
    const out = resolve(outDir ?? folder);
    const { json, atlas, pages, warnings } = toSpine(data, loaded, { name, entity });
    await mkdir(out, { recursive: true });
    const jsonPath = join(out, `${name}.json`);
    const atlasPath = join(out, `${name}.atlas`);
    await writeFile(jsonPath, JSON.stringify(json, null, indent || undefined));
    await writeFile(atlasPath, atlas);
    const images: string[] = [];
    for (const page of pages) {
        const p = join(out, page.fileName);
        await writeFile(p, page.png);
        images.push(p);
    }
    return { json: jsonPath, atlas: atlasPath, images, warnings };
}
