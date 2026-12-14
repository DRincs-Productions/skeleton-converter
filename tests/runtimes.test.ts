import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { rigbyPixi } from "@rigby2d/pixi-js";
import { AtlasAttachmentLoader, SkeletonData, SpineTexture, SkeletonJson, TextureAtlas } from "@esotericsoftware/spine-pixi-v8";
import * as PIXI from "pixi.js";
import { beforeAll, describe, expect, it } from "vitest";
import * as DragonBones from "../src/dragonbones";

const fixtures = resolve(__dirname, "fixtures");

describe("converted DragonBones output loads in both runtimes", () => {
    let jsonText = "";
    let atlasText = "";

    beforeAll(async () => {
        const outDir = await mkdtemp(join(tmpdir(), "skeleton-runtimes-"));
        const { json, atlas } = await DragonBones.convertFile(resolve(fixtures, "mecha_1502b_ske.json"), { outDir });
        jsonText = await readFile(json, "utf8");
        atlasText = await readFile(atlas, "utf8");
    });

    it("loads in @rigby2d/pixi-js (parseRigby)", () => {
        const { parseRigby } = rigbyPixi(PIXI as never, { loaders: false } as never);
        const data = parseRigby(jsonText, atlasText, () => PIXI.Texture.EMPTY);
        expect(data).toBeTruthy();
        expect(data.skeleton.animations.some((a: { name: string }) => a.name === "walk")).toBe(true);
    });

    it("loads in spine-pixi-v8 (SkeletonJson + TextureAtlas)", () => {
        const spineAtlas = new TextureAtlas(atlasText);
        for (const page of spineAtlas.pages) page.setTexture(SpineTexture.from(PIXI.Texture.EMPTY.source));
        const data: SkeletonData = new SkeletonJson(new AtlasAttachmentLoader(spineAtlas)).readSkeletonData(jsonText);
        expect(data.findAnimation("walk")).not.toBeNull();
        expect(data.bones.length).toBeGreaterThan(17);
    });
});
