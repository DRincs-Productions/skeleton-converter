import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import Aseprite from "ase-parser";
import { packImages, type PackInput } from "./image";

/** True when the bytes start like an Aseprite file (magic 0xA5E0 at offset 4). */
export function is(bytes: Uint8Array): boolean {
    return bytes.length >= 6 && bytes[4] === 0xe0 && bytes[5] === 0xa5;
}

export interface Options {
    /** Base name of the atlas pages (`<name>.png`, `<name>_2.png`...). @default "aseprite" */
    name?: string;
    /** Largest atlas page side. @default 2048 */
    maxSize?: number;
    /** Transparent pixels kept between images. @default 2 */
    padding?: number;
}

export interface Conversion {
    /** Spine-style skeleton JSON (3.8), as an object. */
    json: Record<string, unknown>;
    /** The `.atlas` text. */
    atlas: string;
    pages: { fileName: string; png: Uint8Array }[];
    warnings: string[];
}

interface Cel {
    layerIndex: number;
    xpos: number;
    ypos: number;
    opacity: number;
    celType: number;
    zIndex: number;
    link?: number;
    w: number;
    h: number;
    rawCelData?: Buffer;
}

// Aseprite blend modes with a Spine equivalent (see the format spec for the full list).
const BLEND: Record<number, string> = { 0: "normal", 1: "multiply", 2: "screen", 16: "additive" };
const BLEND_NAMES = [
    "normal",
    "multiply",
    "screen",
    "overlay",
    "darken",
    "lighten",
    "color dodge",
    "color burn",
    "hard light",
    "soft light",
    "difference",
    "exclusion",
    "hue",
    "saturation",
    "color",
    "luminosity",
    "addition",
    "subtract",
    "divide",
];

const hex2 = (v: number) =>
    Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, "0");
const round = (n: number) => Math.round(n * 1000) / 1000;

function uniqueName(base: string, used: Set<string>): string {
    let name = base || "layer";
    for (let i = 2; used.has(name); i++) name = `${base}_${i}`;
    used.add(name);
    return name;
}

/** Cel pixels as straight RGBA (RGBA, grayscale and indexed files). */
function celToRgba(ase: Aseprite, cel: Cel, background: boolean): Uint8Array {
    const src = cel.rawCelData as Buffer;
    const n = cel.w * cel.h;
    const out = new Uint8Array(n * 4);
    if (ase.colorDepth === 32) {
        out.set(src.subarray(0, n * 4));
    } else if (ase.colorDepth === 16) {
        for (let i = 0; i < n; i++)
            out.set([src[i * 2], src[i * 2], src[i * 2], src[i * 2 + 1]], i * 4);
    } else {
        const colors = ase.palette.colors;
        for (let i = 0; i < n; i++) {
            const idx = src[i];
            const c = colors[idx];
            if (!c || (!background && idx === ase.paletteIndex)) continue;
            out.set([c.red, c.green, c.blue, c.alpha], i * 4);
        }
    }
    return out;
}

/** Frame order of a tag range, expanded for its direction. */
function sequence(from: number, to: number, direction: string): number[] {
    const fwd: number[] = [];
    for (let f = from; f <= to; f++) fwd.push(f);
    const rev = [...fwd].reverse();
    switch (direction) {
        case "Reverse":
            return rev;
        case "Ping-pong":
            return [...fwd, ...rev.slice(1, -1)];
        case "Ping-pong Reverse":
            return [...rev, ...fwd.slice(1, -1)];
        default:
            return fwd;
    }
}

/**
 * Converts an Aseprite file into a Spine-style skeleton (3.8) and atlas for pixel-art animations.
 * Every image layer is a slot on a `root` bone (at the bottom centre of the canvas, Y up); every
 * distinct cel image (and position) is a region attachment; every tag, or the whole timeline when
 * there are none, is an animation that swaps attachments at the frame durations.
 */
export function toSpine(
    bytes: Uint8Array,
    { name = "aseprite", maxSize, padding }: Options = {},
): Conversion {
    if (!is(bytes)) throw new Error("Not an Aseprite file");
    const warnings: string[] = [];
    const warn = (m: string) => {
        if (!warnings.includes(m)) warnings.push(m);
    };
    const ase = new Aseprite(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), name);
    ase.parse();
    if (![8, 16, 32].includes(ase.colorDepth))
        throw new Error(`Unsupported Aseprite color depth ${ase.colorDepth}`);
    const W = ase.width;
    const H = ase.height;

    // Layers: only visible image layers (and whose groups are visible) become slots.
    const effective = ase.layers.map((layer, i) => {
        let visible = layer.flags.visible;
        let opacity = layer.opacity / 255;
        let level = layer.layerChildLevel;
        for (let j = i - 1; j >= 0 && level > 0; j--) {
            const p = ase.layers[j];
            if (p.type === 1 && p.layerChildLevel < level) {
                level = p.layerChildLevel;
                visible = visible && p.flags.visible;
                opacity *= p.opacity / 255;
            }
        }
        return { visible, opacity };
    });
    const slotNames = new Map<number, string>();
    const usedSlots = new Set<string>(["root"]);
    ase.layers.forEach((layer, i) => {
        if (layer.type === 2)
            warn(`layer '${layer.name}': tilemap layers are not supported and were left out`);
        if (layer.type !== 0 || !effective[i].visible) return;
        if (layer.flags.reference) return;
        if (!(layer.blendMode in BLEND))
            warn(
                `layer '${layer.name}': blend mode '${BLEND_NAMES[layer.blendMode] ?? layer.blendMode}' is not supported, drawn as normal`,
            );
        slotNames.set(i, uniqueName(layer.name, usedSlots));
    });

    // Distinct images: by pixels and position.
    const inputs: PackInput[] = [];
    const attachments = new Map<
        string,
        { name: string; x: number; y: number; w: number; h: number }
    >();
    const usedAtt = new Set<string>();
    const skinAtt: Record<string, Record<string, unknown>> = {};
    const resolved = new Map<Cel, { att: string | null; alpha: number }>();
    let usedZ = false;
    ase.frames.forEach((frame) => {
        for (const cel of frame.cels as Cel[]) {
            const slot = slotNames.get(cel.layerIndex);
            if (slot === undefined) continue;
            const src =
                cel.celType === 1
                    ? ((ase.frames[cel.link as number].cels as Cel[]).find(
                          (c) => c.layerIndex === cel.layerIndex,
                      ) ?? cel)
                    : cel;
            if (cel.celType === 3 || !src.rawCelData || !src.w || !src.h) {
                resolved.set(cel, { att: null, alpha: 0 });
                continue;
            }
            if (cel.zIndex) usedZ = true;
            const key = `${cel.layerIndex}:${src.xpos},${src.ypos}:${src.w}x${src.h}:${createHash("sha1").update(src.rawCelData).digest("hex")}`;
            let att = attachments.get(key);
            if (!att) {
                const attName = uniqueName(slot, usedAtt);
                att = { name: attName, x: src.xpos, y: src.ypos, w: src.w, h: src.h };
                attachments.set(key, att);
                const image = {
                    width: src.w,
                    height: src.h,
                    data: celToRgba(ase, src, ase.layers[cel.layerIndex].flags.background),
                };
                inputs.push({ name: attName, image });
                skinAtt[slot] ??= {};
                skinAtt[slot][attName] = {
                    x: round(src.xpos + src.w / 2 - W / 2),
                    y: round(H - (src.ypos + src.h / 2)),
                    width: src.w,
                    height: src.h,
                };
            }
            resolved.set(cel, { att: att.name, alpha: cel.opacity / 255 });
        }
    });
    if (usedZ) warn("cel z-index is not supported and was ignored");

    const slots = [...slotNames.entries()].map(([i, slot]) => {
        const layer = ase.layers[i];
        const out: Record<string, unknown> = { name: slot, bone: "root" };
        if (effective[i].opacity < 1) out.color = `ffffff${hex2(effective[i].opacity * 255)}`;
        if (BLEND[layer.blendMode] && BLEND[layer.blendMode] !== "normal")
            out.blend = BLEND[layer.blendMode];
        return out;
    });

    // Animations: one per tag, or the whole timeline.
    const ranges = ase.tags.length
        ? ase.tags.map((t) => ({
              name: t.name,
              from: Math.max(0, t.from),
              to: Math.min(ase.frames.length - 1, t.to),
              direction: t.animDirection,
              repeat: t.repeat,
          }))
        : [
              {
                  name: "default",
                  from: 0,
                  to: ase.frames.length - 1,
                  direction: "Forward",
                  repeat: 0,
              },
          ];
    const animations: Record<string, unknown> = {};
    const usedAnim = new Set<string>();
    for (const r of ranges) {
        if (r.repeat > 1)
            warn(`tag '${r.name}': repeat ${r.repeat} is not supported, it loops or plays once`);
        const frames = sequence(r.from, r.to, r.direction);
        const slotKeys: Record<
            string,
            {
                attachment: { time: number; name: string | null }[];
                color: { time: number; color: string; curve: string }[];
            }
        > = {};
        for (const [, slot] of slotNames) slotKeys[slot] = { attachment: [], color: [] };
        let t = 0;
        for (const f of frames) {
            const time = round(t / 1000);
            const cels = ase.frames[f].cels as Cel[];
            for (const [i, slot] of slotNames) {
                const cel = cels.find((c) => c.layerIndex === i);
                const res = cel ? resolved.get(cel) : undefined;
                const att = res?.att ?? null;
                const keys = slotKeys[slot];
                const last = keys.attachment[keys.attachment.length - 1];
                if (!last || last.name !== att) keys.attachment.push({ time, name: att });
                if (!att) continue;
                const color = `ffffff${hex2((res?.alpha ?? 1) * effective[i].opacity * 255)}`;
                const lc = keys.color[keys.color.length - 1];
                if (!lc || lc.color !== color) keys.color.push({ time, color, curve: "stepped" });
            }
            t += ase.frames[f].frameDuration;
        }
        const end = round(t / 1000);
        const out: Record<string, unknown> = {};
        for (const [i, slot] of slotNames) {
            const { attachment, color } = slotKeys[slot];
            const entry: Record<string, unknown> = { attachment };
            // Per-cel opacity: color keys only when it differs from the slot's own color.
            if (color.some((c) => c.color !== `ffffff${hex2(effective[i].opacity * 255)}`))
                entry.color = color;
            out[slot] = entry;
        }
        // A closing key at the end of the last frame gives the animation its full duration.
        for (const slot of Object.keys(out)) {
            const entry = out[slot] as { attachment: { time: number; name: string | null }[] };
            const lastKey = entry.attachment[entry.attachment.length - 1];
            if (end > lastKey.time) entry.attachment.push({ time: end, name: lastKey.name });
        }
        animations[uniqueName(r.name || "default", usedAnim)] = { slots: out };
    }

    const packed = packImages(inputs.length ? inputs : [], { name, maxSize, padding });
    // Pixel art is drawn with nearest filtering.
    const atlas = packed.atlas.replace(/^filter:.*$/gm, "filter: Nearest,Nearest");
    const json = {
        skeleton: { spine: "3.8.99", images: "", x: -W / 2, y: 0, width: W, height: H },
        bones: [{ name: "root" }],
        slots,
        skins: [{ name: "default", attachments: skinAtt }],
        animations,
    };
    return { json, atlas, pages: packed.pages, warnings };
}

export interface ConvertFileOptions {
    /** Folder to write to. @default the folder of the input */
    outDir?: string;
    /** Space used to indent the written JSON; 0 writes it compact. @default 0 */
    indent?: number;
    maxSize?: number;
    padding?: number;
}

/** Converts an `.aseprite`/`.ase` file and writes `<name>.json`, `<name>.atlas` and the page PNGs. */
export async function convertFile(
    path: string,
    { outDir, indent = 0, maxSize, padding }: ConvertFileOptions = {},
): Promise<{ json: string; atlas: string; images: string[]; warnings: string[] }> {
    const bytes = await readFile(path);
    if (!is(bytes)) throw new Error(`${path} is not an Aseprite file`);
    const name = basename(path, extname(path));
    const result = toSpine(bytes, { name, maxSize, padding });
    const folder = resolve(outDir ?? dirname(path));
    await mkdir(folder, { recursive: true });
    const jsonPath = join(folder, `${name}.json`);
    const atlasPath = join(folder, `${name}.atlas`);
    await writeFile(jsonPath, JSON.stringify(result.json, null, indent || undefined));
    await writeFile(atlasPath, result.atlas);
    const images: string[] = [];
    for (const page of result.pages) {
        const p = join(folder, page.fileName);
        await writeFile(p, page.png);
        images.push(p);
    }
    return { json: jsonPath, atlas: atlasPath, images, warnings: result.warnings };
}
