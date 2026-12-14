import { Asset } from "@assetpack/core";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { skeleton } from "../src/assetpack";

const fixtures = resolve(__dirname, "fixtures");
const pipe = skeleton();
const options = { indent: 0 } as never;

/** A real AssetPack asset, as the pipeline builds them. */
function load(path: string) {
    const asset = new Asset({ path });
    asset.buffer = readFileSync(path);
    asset.transformName = "skeleton";
    return asset;
}

describe("skeleton pipe", () => {
    it("converts DragonBones to a skeleton JSON and an atlas", async () => {
        const asset = load(resolve(fixtures, "mecha_1502b_ske.json"));
        expect(pipe.test?.(asset, options)).toBe(true);
        const [json, atlas] = await pipe.transform!(asset, options, {} as never);
        expect(json.filename).toBe("mecha_1502b.json");
        expect(atlas.filename).toBe("mecha_1502b.atlas");
        const data = JSON.parse(json.buffer.toString());
        expect(Object.keys(data.animations)).toContain("walk");
        expect(data.bones.length).toBeGreaterThan(17); // weapons and flames flattened in
        expect(atlas.buffer.toString()).toContain("mecha_1502b_tex.png");
    });

    it("consumes the _tex.json", async () => {
        expect(await pipe.transform!(load(resolve(fixtures, "mecha_1502b_tex.json")), options, {} as never)).toEqual([]);
    });

    it("leaves other JSON untouched", async () => {
        const path = resolve(dirname(fixtures), "../package.json");
        const asset = load(path);
        expect(await pipe.transform!(asset, options, {} as never)).toEqual([asset]);
    });

    it("skips files tagged nc", () => {
        const asset = load(resolve(fixtures, "mecha_1502b_ske.json"));
        asset.metaData.nc = true;
        expect(pipe.test?.(asset, options)).toBe(false);
    });

    it("writes the same Spine-style files for the rigby2d target", async () => {
        const rigby = skeleton({ target: "rigby2d" });
        const asset = load(resolve(fixtures, "mecha_1502b_ske.json"));
        const [json, atlas] = await rigby.transform!(asset, { target: "rigby2d", indent: 0 } as never, {} as never);
        expect(json.filename).toBe("mecha_1502b.json");
        expect(atlas.filename).toBe("mecha_1502b.atlas");
    });

    it("rejects a target it cannot write", () => {
        expect(() => skeleton({ target: "dragonbones" as never })).toThrow(/Unsupported skeleton target/);
    });

    it("leaves a skeleton that is already Spine-style untouched", async () => {
        const [json] = await pipe.transform!(load(resolve(fixtures, "mecha_1502b_ske.json")), options, {} as never);
        const path = join(mkdtempSync(join(tmpdir(), "skeleton-pipe-")), "hero.json");
        writeFileSync(path, json.buffer);
        const spine = load(path);
        expect(await pipe.transform!(spine, options, {} as never)).toEqual([spine]);
    });

    it("leaves a DragonBones file without a _tex.json untouched", async () => {
        const path = join(mkdtempSync(join(tmpdir(), "skeleton-pipe-")), "alone_ske.json");
        copyFileSync(resolve(fixtures, "mecha_1502b_ske.json"), path);
        const asset = load(path);
        expect(await pipe.transform!(asset, options, {} as never)).toEqual([asset]);
    });
});
