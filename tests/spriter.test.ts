import { mkdtemp, readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AtlasAttachmentLoader, SkeletonJson, SpineTexture, TextureAtlas } from "@esotericsoftware/spine-pixi-v8";
import { rigbyPixi } from "@rigby2d/pixi-js";
import * as PIXI from "pixi.js";
import { describe, expect, it } from "vitest";
import { encodePng, type RgbaImage } from "../src/image";

const dir = resolve(__dirname, "fixtures/spriter");

function solid(width: number, height: number, rgba: [number, number, number, number]): RgbaImage {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set(rgba, i * 4);
    return { width, height, data };
}

const images: Record<string, RgbaImage> = {
    "head/head.png": solid(16, 16, [255, 0, 0, 255]),
    "head/head2.png": solid(16, 16, [0, 255, 0, 255]),
    "arm/arm.png": solid(32, 8, [0, 0, 255, 255]),
};

type J = any;
const convert = async (file: string) => Spriter.toSpine(await readFile(join(dir, file), "utf8"), images);

describe("Spriter.is", () => {
    it("recognises SCML text, SCON text-free objects and rejects others", async () => {
        expect(Spriter.is(await readFile(join(dir, "hero.scml"), "utf8"))).toBe(true);
        expect(Spriter.is(JSON.parse(await readFile(join(dir, "hero.scon"), "utf8")))).toBe(true);
        expect(Spriter.is({ armature: [] })).toBe(false);
        expect(Spriter.is("<svg/>")).toBe(false);
    });
});

describe("Spriter.toSpine structure", () => {
    it("maps bones, slots, skins and animations", async () => {
        const { json, atlas, pages, warnings } = await convert("hero.scml");
        const j = json as J;
        expect(warnings).toEqual([]);
        expect(j.skeleton.spine).toBe("3.8.99");
        expect(j.bones.map((b: J) => b.name)).toEqual(["root", "arm", "head", "armimg"]);
        const arm = j.bones[1];
        expect(arm).toMatchObject({ parent: "root", x: 10, y: 20 });
        expect(j.bones[2]).toMatchObject({ parent: "arm", y: 30 });
        // setup draw order follows z_index: head (z0) before armimg (z1)
        expect(j.slots.map((s: J) => s.name)).toEqual(["head", "armimg"]);
        expect(j.slots[0].attachment).toBe("head/head");
        // pivot (0.5,0.5) -> centred; arm pivot (0,0.5) -> image extends to +x
        expect(j.skins[0].attachments.head["head/head"]).toMatchObject({ x: 0, y: 0, width: 16, height: 16 });
        expect(j.skins[0].attachments.head["head/head2"]).toBeDefined();
        expect(j.skins[0].attachments.armimg["arm/arm"]).toMatchObject({ x: 16, y: 0, width: 32, height: 8 });
        expect(Object.keys(j.animations)).toEqual(["idle", "spin"]);
        expect(atlas).toContain("head/head");
        expect(atlas).toContain("arm/arm");
        expect(pages).toHaveLength(1);

        const idle = j.animations.idle;
        expect(idle.loop).toBe(true);
        expect(j.animations.spin.loop).toBe(false);
        // rotation is relative to setup; quadratic c1=.5 on the translate key becomes a cubic bezier
        expect(idle.bones.arm.rotate.map((k: J) => [k.time, k.angle])).toEqual([
            [0, 0],
            [0.5, 90],
            [0.75, 225], // spin 1 turns 90 -> 0 counter-clockwise (+270): a helper key keeps steps under 180
            [1, 360],
        ]);
        expect(idle.bones.arm.scale[1]).toMatchObject({ time: 0.5, x: 2, y: 1 });
        expect(idle.bones.arm.translate).toBeUndefined(); // never moves from setup
        // file switch + alpha
        expect(idle.slots.head.attachment).toEqual([
            { time: 0, name: "head/head" },
            { time: 0.5, name: "head/head2" },
        ]);
        expect(idle.slots.head.alpha.map((k: J) => k.value)).toEqual([1, 0.5, 1]);
        // bezier curve of the head key
        expect(idle.slots.head.alpha[0]).toMatchObject({ curve: 0.25, c2: 0.1, c3: 0.25, c4: 1 });
        // z order change at 0.5s: head moves above armimg
        expect(idle.drawOrder).toEqual([
            { time: 0 },
            { time: 0.5, offsets: [{ slot: "head", offset: 1 }, { slot: "armimg", offset: -1 }] },
        ]);
        // sprite not in "spin" is hidden there
        expect(j.animations.spin.slots.armimg.attachment).toEqual([{ time: 0, name: null }]);
    });

    it("maps curves", () => {
        const scon = sconModel();
        const keys = scon.entity[0].animation[0].timeline[0].key;
        keys[0].curve_type = "instant";
        keys[1].curve_type = "bezier";
        Object.assign(keys[1], { c1: 0.1, c2: 0.2, c3: 0.3, c4: 0.4 });
        keys.push({ id: 2, time: 800, curve_type: "cubic", c1: 0.2, c2: 0.8, bone: { x: 5, angle: 10 } });
        keys.push({ id: 3, time: 900, curve_type: "quintic", c1: 0, c2: 0, c3: 0, c4: 1, bone: { x: 6, angle: 10 } });
        keys.push({ id: 4, time: 950, bone: { x: 7, angle: 10 } });
        const r = Spriter.toSpine(scon, images);
        const t = (r.json as J).animations.idle.bones.arm.translate;
        expect(t[0].curve).toBe("stepped");
        expect(t[1]).toMatchObject({ curve: 0.1, c2: 0.2, c3: 0.3, c4: 0.4 });
        expect(t[2]).toMatchObject({ curve: 0.3333, c2: 0.2, c3: 0.6667, c4: 0.8 });
        expect(typeof t[3].c2).toBe("number");
        expect(r.warnings.some((w) => w.includes("quintic"))).toBe(true);
    });

    it("takes the spin direction into account (Spine always rotates the short way)", async () => {
        const j = (await convert("hero.scml")).json as J;
        const angles = j.animations.spin.bones.arm.rotate.map((k: J) => k.angle);
        // 0 -> 270 counter-clockwise, 270 -> 0 clockwise (-270): helper keys keep each step < 180
        expect(Math.max(...angles)).toBe(270);
        expect(angles[0]).toBe(0);
        expect(angles.at(-1)).toBe(0);
        for (let i = 1; i < angles.length; i++) expect(Math.abs(angles[i] - angles[i - 1])).toBeLessThan(180);
        expect(angles.length).toBeGreaterThan(3);
        // clockwise short way: spin -1, 10 -> 350 is -20, not +340
        const scon = sconModel();
        const keys = scon.entity[0].animation[0].timeline[0].key;
        keys[0].spin = -1;
        keys[0].bone.angle = 10;
        keys[1].bone.angle = 350;
        const rot = (Spriter.toSpine(scon, images).json as J).animations.idle.bones.arm.rotate;
        expect(rot[1].angle - rot[0].angle).toBe(-20);
        keys[0].spin = 0;
        const stepped = (Spriter.toSpine(scon, images).json as J).animations.idle.bones.arm.rotate;
        expect(stepped[0].curve).toBe("stepped");
    });

    it("builds the SCML and SCON outputs identically", async () => {
        const a = await convert("hero.scml");
        const b = await convert("hero.scon");
        expect(b.json).toEqual(a.json);
        expect(b.atlas).toEqual(a.atlas);
        const parsed = Spriter.toSpine(JSON.parse(await readFile(join(dir, "hero.scon"), "utf8")), images);
        expect(parsed.json).toEqual(a.json);
    });

    it("accepts an image lookup function and reports a missing image", async () => {
        const text = await readFile(join(dir, "hero.scml"), "utf8");
        const r = Spriter.toSpine(text, (p) => images[p]);
        expect(r.pages).toHaveLength(1);
        expect(() => Spriter.toSpine(text, { "head/head.png": images["head/head.png"] })).toThrow(/not provided/);
    });

    it("selects an entity and warns about unsupported features", () => {
        const scon = sconModel();
        const anim = scon.entity[0].animation[0];
        anim.timeline.push({ id: 3, name: "hitbox", object_type: "box", key: [{ id: 0, object: { x: 0, y: 0 } }] });
        anim.mainline.key[0].object_ref.push({ id: 2, parent: 0, timeline: 3, key: 0, z_index: 3 });
        anim.soundline = [{ id: 0, name: "s", key: [{ id: 0, time: 0 }] }];
        anim.meta = { varline: [{ id: 0, def: 0, key: [] }], tagline: [{ id: 0, key: [] }] };
        anim.eventline = [{ id: 0, name: "hit", key: [{ id: 0, time: 250 }] }];
        scon.entity[0].var_defs = [{ id: 0, name: "hp", type: "int" }];
        scon.entity[0].character_map = [{ id: 0, name: "alt", map: [] }];
        scon.entity[0].obj_info.push({ name: "p", type: "point" });
        scon.entity.push({ id: 1, name: "other", animation: [] });
        const r = Spriter.toSpine(scon, images);
        const w = r.warnings.join("\n");
        expect(w).toMatch(/2 entities/);
        expect(w).toMatch(/box object "hitbox"/);
        expect(w).toMatch(/sound lines/);
        expect(w).toMatch(/variable lines/);
        expect(w).toMatch(/tag lines/);
        expect(w).toMatch(/Entity variables/);
        expect(w).toMatch(/Character maps/);
        expect(w).toMatch(/type point/);
        // events are mapped
        expect((r.json as J).events).toEqual({ hit: {} });
        expect((r.json as J).animations.idle.events).toEqual([{ time: 0.25, name: "hit" }]);
        expect(() => Spriter.toSpine(scon, images, { entity: "nope" })).toThrow(/not found/);
        const other = Spriter.toSpine(scon, images, { entity: "other" });
        expect((other.json as J).bones).toEqual([{ name: "root" }]);
    });

    it("warns when a bone changes parent between keys", () => {
        const scon = sconModel();
        const main = scon.entity[0].animation[0].mainline.key;
        // a second bone: head hangs from it in key 1 instead of arm
        for (const [i, k] of main.entries()) {
            k.bone_ref.push({ id: 1, timeline: 3, key: i });
            k.object_ref[0].parent = i === 0 ? 0 : 1;
        }
        scon.entity[0].animation[0].timeline.push({
            id: 3,
            name: "other",
            object_type: "bone",
            key: [
                { id: 0, bone: { x: 1 } },
                { id: 1, time: 500, bone: { x: 2 } },
            ],
        });
        const r = Spriter.toSpine(scon, images);
        expect(r.warnings.join()).toMatch(/"head" changes parent/);
        expect((r.json as J).bones.find((b: J) => b.name === "head").parent).toBe("arm");
    });
});

describe("converted Spriter output loads in both runtimes", () => {
    for (const file of ["hero.scml", "hero.scon"]) {
        it(`${file} loads in @rigby2d/pixi-js and spine-pixi-v8`, async () => {
            const { json, atlas } = await convert(file);
            const jsonText = JSON.stringify(json);
            const { parseRigby } = rigbyPixi(PIXI as never, { loaders: false } as never);
            const rigby = parseRigby(jsonText, atlas, () => PIXI.Texture.EMPTY);
            expect(rigby.skeleton.animations.some((a: { name: string }) => a.name === "idle")).toBe(true);
            expect(rigby.skeleton.animations.some((a: { name: string }) => a.name === "spin")).toBe(true);

            const spineAtlas = new TextureAtlas(atlas);
            for (const page of spineAtlas.pages) page.setTexture(SpineTexture.from(PIXI.Texture.EMPTY.source));
            const data = new SkeletonJson(new AtlasAttachmentLoader(spineAtlas)).readSkeletonData(jsonText);
            expect(data.findAnimation("idle")).not.toBeNull();
            expect(data.findAnimation("spin")?.duration).toBeCloseTo(0.8);
            expect(data.findAnimation("idle")?.duration).toBeCloseTo(1);
            expect(data.bones.map((b) => b.name)).toEqual(["root", "arm", "head", "armimg"]);
            expect(data.findSlot("head")).not.toBeNull();
        });
    }
});

describe("Spriter.convertFile", () => {
    it("reads PNGs next to the file and writes json, atlas and pages", async () => {
        const src = await mkdtemp(join(tmpdir(), "spriter-src-"));
        const out = join(await mkdtemp(join(tmpdir(), "spriter-out-")), "nested");
        for (const [name, img] of Object.entries(images)) {
            await mkdir(join(src, name, ".."), { recursive: true });
            await writeFile(join(src, name), encodePng(img));
        }
        await writeFile(join(src, "hero.scml"), await readFile(join(dir, "hero.scml")));
        await writeFile(join(src, "hero2.scon"), await readFile(join(dir, "hero.scon")));
        const r = await Spriter.convertFile(join(src, "hero.scml"), { outDir: out, indent: 2 });
        expect(r.warnings).toEqual([]);
        expect(r.json).toBe(join(out, "hero.json"));
        expect(r.images).toEqual([join(out, "hero.png")]);
        expect((await readdir(out)).sort()).toEqual(["hero.atlas", "hero.json", "hero.png"]);
        expect(JSON.parse(await readFile(r.json, "utf8")).animations.idle).toBeDefined();
        expect(await readFile(r.atlas, "utf8")).toContain("hero.png");
        const scon = await Spriter.convertFile(join(src, "hero2.scon"), { outDir: out });
        expect(scon.json).toBe(join(out, "hero2.json"));
        await writeFile(join(src, "bad.scml"), "<foo/>");
        await expect(Spriter.convertFile(join(src, "bad.scml"))).rejects.toThrow(/not a Spriter/);
    });
});

describe("performance", () => {
    it("converts a ~50 bone skeleton quickly", () => {
        const model = bigModel(50);
        const times: number[] = [];
        for (let i = 0; i < 20; i++) {
            const t0 = performance.now();
            Spriter.toSpine(model, images);
            times.push(performance.now() - t0);
        }
        times.sort((a, b) => a - b);
        process.stderr.write(`spriter 50 bones (+50 sprites, 2 animations): median ${times[10].toFixed(2)} ms\n`);
        expect(times[10]).toBeLessThan(1000);
    });
});

/** SCON model equal to hero.scon, mutable per test. */
function sconModel(): J {
    return JSON.parse(heroScon);
}

import heroScon from "./fixtures/spriter/hero.scon?raw";
import * as Spriter from "../src/spriter";

function bigModel(n: number): J {
    const bones = Array.from({ length: n }, (_, i) => i);
    const mk = (time: number, k: number) => ({
        id: k,
        time,
        bone_ref: bones.map((i) => ({ id: i, ...(i ? { parent: i - 1 } : {}), timeline: i, key: k })),
        object_ref: bones.map((i) => ({ id: n + i, parent: i, timeline: n + i, key: k, z_index: i })),
    });
    const timeline = (name: string, type: string, id: number, sprite: boolean) => ({
        id,
        name,
        ...(sprite ? {} : { object_type: type }),
        key: [0, 500, 1000].map((time, k) => ({
            id: k,
            time,
            spin: 1,
            curve_type: "cubic",
            c1: 0.3,
            c2: 0.6,
            [sprite ? "object" : "bone"]: { x: id + k, y: k * 3, angle: k * 40, scale_x: 1 + k / 10, ...(sprite ? { folder: 0, file: 0 } : {}) },
        })),
    });
    const anim = (id: number, name: string) => ({
        id,
        name,
        length: 1000,
        mainline: { key: [mk(0, 0), mk(500, 1), mk(1000, 2)] },
        timeline: [...bones.map((i) => timeline(`b${i}`, "bone", i, false)), ...bones.map((i) => timeline(`s${i}`, "sprite", n + i, true))],
    });
    return {
        scon_version: "1.0",
        folder: [{ id: 0, file: [{ id: 0, name: "head/head.png", pivot_x: 0.5, pivot_y: 0.5 }] }],
        entity: [{ id: 0, name: "big", animation: [anim(0, "a"), anim(1, "b")] }],
    };
}
