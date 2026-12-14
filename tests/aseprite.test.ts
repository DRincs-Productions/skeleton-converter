import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { AsepriteFile, createPixels } from "aseprite-io";
import { AtlasAttachmentLoader, SkeletonJson, SpineTexture, TextureAtlas } from "@esotericsoftware/spine-pixi-v8";
import { rigbyPixi } from "@rigby2d/pixi-js";
import * as PIXI from "pixi.js";
import { describe, expect, it } from "vitest";
import { decodePng } from "../src/image";
import * as Aseprite from "../src/aseprite";

const solid = (w: number, h: number, [r, g, b, a]: number[]) => {
    const d = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) d.set([r, g, b, a], i * 4);
    return createPixels(d, w, h, "rgba");
};
const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];
const BLUE = [0, 0, 255, 255];

/** 8x8, durations 100/200/300/400 ms; frame 3 links to frame 0 on "body". */
function build(): Uint8Array {
    const f = new AsepriteFile(8, 8, "rgba");
    const body = f.addLayer("body");
    const fx = f.addLayer("fx", { blendMode: "addition", opacity: 128 });
    const hidden = f.addLayer("hidden", { visible: false });
    const overlay = f.addLayer("overlay", { blendMode: "overlay" });
    for (const d of [100, 200, 300, 400]) f.addFrame(d);
    f.setCel(body, 0, solid(4, 4, RED), { x: 2, y: 3 });
    f.setCel(body, 1, solid(4, 4, GREEN), { x: 2, y: 3 });
    f.setCel(body, 2, solid(4, 4, BLUE), { x: 0, y: 0 });
    f.setLinkedCel(body, 3, 0);
    f.setCel(fx, 1, solid(2, 2, GREEN));
    f.setCel(hidden, 0, solid(2, 2, RED));
    f.setCel(overlay, 0, solid(1, 1, RED));
    f.addTag("idle", 0, 1, "forward");
    f.addTag("back", 0, 2, "reverse");
    f.addTag("pp", 0, 2, "ping-pong");
    return f.write();
}

type Key = { time: number; name: string | null };
const anim = (r: ReturnType<typeof Aseprite.toSpine>, n: string) =>
    (r.json.animations as Record<string, { slots: Record<string, { attachment: Key[]; color?: unknown[] }> }>)[n];

describe("Aseprite.toSpine", () => {
    const bytes = build();
    const r = Aseprite.toSpine(bytes, { name: "hero" });

    it("detects the format", () => {
        expect(Aseprite.is(bytes)).toBe(true);
        expect(Aseprite.is(new Uint8Array(10))).toBe(false);
    });

    it("makes a slot per visible image layer, with blend and opacity", () => {
        const slots = r.json.slots as { name: string; blend?: string; color?: string }[];
        expect(slots.map((s) => s.name)).toEqual(["body", "fx", "overlay"]);
        expect(slots[1]).toMatchObject({ blend: "additive", color: "ffffff80" });
        expect(slots[0].blend).toBeUndefined();
        expect(r.warnings.some((w) => w.includes("overlay"))).toBe(true);
    });

    it("makes one attachment per distinct image and position (linked cels are shared)", () => {
        const att = (r.json.skins as { attachments: Record<string, Record<string, unknown>> }[])[0].attachments;
        expect(Object.keys(att.body)).toHaveLength(3);
        // 8x8 canvas, 4x4 cel at (2,3): centre x = 4 - 4 = 0, y from the bottom = 8 - 5 = 3
        expect(Object.values(att.body)[0]).toMatchObject({ x: 0, y: 3, width: 4, height: 4 });
    });

    it("swaps attachments at the frame durations", () => {
        const idle = anim(r, "idle").slots.body.attachment;
        expect(idle.map((k) => k.time)).toEqual([0, 0.1, 0.3]);
        expect(idle[0].name).toBe("body");
        expect(idle[1].name).toBe("body_2");
        expect(idle[2].name).toBe("body_2"); // closing key sets the duration
        const fx = anim(r, "idle").slots.fx.attachment;
        expect(fx).toEqual([{ time: 0, name: null }, { time: 0.1, name: "fx" }, { time: 0.3, name: "fx" }]);
    });

    it("expands reverse and ping-pong directions", () => {
        // reverse 2,1,0: 300 + 200 + 100 ms
        expect(anim(r, "back").slots.body.attachment.map((k) => [k.time, k.name])).toEqual([
            [0, "body_3"], [0.3, "body_2"], [0.5, "body"], [0.6, "body"],
        ]);
        // ping-pong 0,1,2,1: 100 + 200 + 300 + 200
        expect(anim(r, "pp").slots.body.attachment.map((k) => [k.time, k.name])).toEqual([
            [0, "body"], [0.1, "body_2"], [0.3, "body_3"], [0.6, "body_2"], [0.8, "body_2"],
        ]);
    });

    it("uses one animation over the whole timeline when there are no tags", () => {
        const f = new AsepriteFile(4, 4, "rgba");
        const l = f.addLayer("a");
        f.addFrame(50);
        f.addFrame(50);
        f.setCel(l, 0, solid(2, 2, RED));
        f.setCel(l, 1, solid(2, 2, BLUE));
        const out = Aseprite.toSpine(f.write());
        expect(Object.keys(out.json.animations as object)).toEqual(["default"]);
        expect(anim(out, "default").slots.a.attachment.map((k) => k.time)).toEqual([0, 0.05, 0.1]);
        expect(out.warnings).toEqual([]);
    });

    it("packs the cel pixels into the atlas page", () => {
        const page = decodePng(r.pages[0].png);
        const m = /^body_2\n\s+bounds:(\d+),(\d+),(\d+),(\d+)/m.exec(r.atlas) ?? /body_2\n[\s\S]*?(?:xy|bounds)[:\s]+(\d+),\s*(\d+)/.exec(r.atlas);
        expect(m).toBeTruthy();
        const x = Number(m![1]);
        const y = Number(m![2]);
        const px = (page.data as Uint8Array).slice((y * page.width + x) * 4, (y * page.width + x) * 4 + 4);
        expect([...px]).toEqual(GREEN);
        expect(r.atlas).toContain("Nearest");
    });

    it("loads in spine-pixi-v8 and @rigby2d/pixi-js", () => {
        const json = JSON.stringify(r.json);
        const spineAtlas = new TextureAtlas(r.atlas);
        for (const p of spineAtlas.pages) p.setTexture(SpineTexture.from(PIXI.Texture.EMPTY.source));
        const data = new SkeletonJson(new AtlasAttachmentLoader(spineAtlas)).readSkeletonData(json);
        expect(data.slots.map((s) => s.name)).toEqual(["body", "fx", "overlay"]);
        expect(data.findAnimation("pp")?.duration).toBeCloseTo(0.8);
        const { parseRigby } = rigbyPixi(PIXI as never, { loaders: false } as never);
        const rigby = parseRigby(json, r.atlas, () => PIXI.Texture.EMPTY);
        expect(rigby.skeleton.animations.map((a: { name: string }) => a.name)).toEqual(["idle", "back", "pp"]);
    });

    it("converts a file into a folder", async () => {
        const dir = await mkdtemp(join(tmpdir(), "aseprite-"));
        const src = join(dir, "hero.aseprite");
        await writeFile(src, bytes);
        const out = await Aseprite.convertFile(src, { outDir: join(dir, "out"), indent: 2 });
        expect(JSON.parse(await readFile(out.json, "utf8")).bones[0].name).toBe("root");
        expect(await readFile(out.atlas, "utf8")).toContain("hero.png");
        expect(out.images).toHaveLength(1);
        expect((await readFile(out.images[0])).subarray(1, 4).toString()).toBe("PNG");
    });

    it("rejects other files", () => {
        expect(() => Aseprite.toSpine(new Uint8Array(20))).toThrow(/Aseprite/);
    });

    it("converts a 32x32, 20-frame, 3-layer file quickly", () => {
        const f = new AsepriteFile(32, 32, "rgba");
        const layers = [f.addLayer("a"), f.addLayer("b"), f.addLayer("c")];
        for (let i = 0; i < 20; i++) {
            f.addFrame(80);
            layers.forEach((l, k) => f.setCel(l, i, solid(32, 32, [i * 10, k * 80, 5, 255])));
        }
        const big = f.write();
        const times: number[] = [];
        for (let i = 0; i < 20; i++) {
            const t = performance.now();
            Aseprite.toSpine(big);
            times.push(performance.now() - t);
        }
        times.sort((a, b) => a - b);
        console.log(`aseprite conversion median ${times[10].toFixed(1)} ms`);
        expect(times[10]).toBeLessThan(2000);
    });
});
