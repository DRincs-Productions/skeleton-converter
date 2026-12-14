import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
    AtlasAttachmentLoader,
    SkeletonBinary,
    SkeletonJson,
    SpineTexture,
    TextureAtlas,
} from "@esotericsoftware/spine-pixi-v8";
import { rigbyPixi } from "@rigby2d/pixi-js";
import * as PIXI from "pixi.js";
import { beforeAll, describe, expect, it } from "vitest";
import { convertDragonBonesFile, convertSkeleton, convertSkeletonFile, detectSkeleton } from "../src";

const fixtures = resolve(__dirname, "fixtures");
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const spineAtlas = (atlasText: string) => {
    const atlas = new TextureAtlas(atlasText);
    for (const page of atlas.pages) page.setTexture(SpineTexture.from(PIXI.Texture.EMPTY.source));
    return new AtlasAttachmentLoader(atlas);
};
const { parseRigby } = rigbyPixi(PIXI as never, { loaders: false } as never);

describe("Spine-style skeleton conversion (versions and JSON / .skel)", () => {
    let json: string;
    let atlasText: string;
    let dir: string;

    beforeAll(async () => {
        dir = await mkdtemp(join(tmpdir(), "skeleton-format-"));
        const out = await convertDragonBonesFile(resolve(fixtures, "mecha_1502b_ske.json"), { outDir: dir });
        json = await readFile(out.json, "utf8");
        atlasText = await readFile(out.atlas, "utf8");
    });

    it("detects format and version", async () => {
        expect(await detectSkeleton(json)).toMatchObject({ format: "json", major: 3, minor: 8 });
        expect((await detectSkeleton("{}")).format).toBe("unknown");
    });

    it("writes JSON of other versions, readable by both runtimes", async () => {
        for (const version of ["3.8", "4.2", "4.3"]) {
            const { data } = await convertSkeleton(json, { version, format: "json" });
            const out = text(data);
            expect((await detectSkeleton(out)).version).toMatch(new RegExp(`^${version}`));
            expect(parseRigby(out, atlasText, () => PIXI.Texture.EMPTY).skeleton.animations.length).toBeGreaterThan(0);
            if (version === "4.3") {
                const spine = new SkeletonJson(spineAtlas(atlasText)).readSkeletonData(out);
                expect(spine.findAnimation("walk")).not.toBeNull();
            }
        }
    });

    it("writes a 4.3 .skel that spine-pixi-v8 reads, and reads it back as JSON", async () => {
        const { data: skel } = await convertSkeleton(json, { version: "4.3", format: "binary" });
        expect((await detectSkeleton(skel)).format).toBe("binary");
        const spine = new SkeletonBinary(spineAtlas(atlasText)).readSkeletonData(skel);
        expect(spine.findAnimation("walk")).not.toBeNull();
        const back = JSON.parse(text((await convertSkeleton(skel, { format: "json" })).data));
        expect(back.bones.length).toBeGreaterThan(17);
    });

    // Known gap: @rigby2d/pixi-js 0.6.x does not read the 4.3 .skel that spine-converter writes
    // (readAnimation fails on a bone index). Give Rigby2D the JSON. Remove `.fails` when it works.
    it.fails("the 4.3 .skel from spine-converter loads in @rigby2d/pixi-js", async () => {
        const { data } = await convertSkeleton(json, { version: "4.3", format: "binary" });
        parseRigby(data, atlasText, () => PIXI.Texture.EMPTY);
    });

    it("converts files and refuses to overwrite the input", async () => {
        const jsonPath = join(dir, "mecha_1502b.json");
        const out = await mkdtemp(join(tmpdir(), "skeleton-format-"));
        const skel = await convertSkeletonFile(jsonPath, { format: "binary", version: "4.3", outDir: out });
        expect(skel.path).toBe(join(out, "mecha_1502b.skel"));
        const back = await convertSkeletonFile(skel.path, { format: "json", version: "4.2", outDir: out });
        expect(JSON.parse(await readFile(back.path, "utf8")).bones.length).toBeGreaterThan(17);
        await expect(convertSkeletonFile(jsonPath, { version: "4.3" })).rejects.toThrow(/overwrite/);
    });
});
