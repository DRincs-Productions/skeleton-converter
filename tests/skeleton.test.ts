import { Asset } from "@assetpack/core";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { skeleton } from "../src";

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
});
