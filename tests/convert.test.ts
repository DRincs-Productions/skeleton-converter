import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
    assertSkeletonTarget,
    convertDragonBonesFile,
    detectSkeletonFormat,
    dragonBonesToSpine,
    isDragonBones,
    isDragonBonesAtlas,
} from "../src";

const fixtures = resolve(__dirname, "fixtures");
const read = async (name: string) => JSON.parse(await readFile(resolve(fixtures, name), "utf8"));

describe("converter", () => {
    it("recognises DragonBones files", async () => {
        expect(isDragonBones(await read("mecha_1502b_ske.json"))).toBe(true);
        expect(isDragonBonesAtlas(await read("mecha_1502b_tex.json"))).toBe(true);
        expect(isDragonBones({})).toBe(false);
    });

    it("converts parsed DragonBones data to a Spine-style skeleton and atlas", async () => {
        const { json, atlas } = dragonBonesToSpine(
            await read("mecha_1502b_ske.json"),
            await read("mecha_1502b_tex.json"),
        );
        expect(Object.keys(json.animations as object)).toContain("walk");
        expect(atlas).toContain("mecha_1502b_tex.png");
    });

    it("converts a file and writes the skeleton and the atlas", async () => {
        const outDir = await mkdtemp(join(tmpdir(), "skeleton-converter-"));
        const result = await convertDragonBonesFile(resolve(fixtures, "mecha_1502b_ske.json"), { outDir });
        expect(result.json).toBe(join(outDir, "mecha_1502b.json"));
        expect(JSON.parse(await readFile(result.json, "utf8")).bones.length).toBeGreaterThan(17);
        expect(await readFile(result.atlas, "utf8")).toContain("mecha_1502b_tex.png");
    });

    it("rejects files that are not DragonBones", async () => {
        await expect(convertDragonBonesFile(resolve(__dirname, "../package.json"))).rejects.toThrow(
            /not a DragonBones/,
        );
    });

    it("detects the format of a skeleton file", async () => {
        const outDir = await mkdtemp(join(tmpdir(), "skeleton-converter-"));
        const { json } = await convertDragonBonesFile(resolve(fixtures, "mecha_1502b_ske.json"), { outDir });
        expect(detectSkeletonFormat(await read("mecha_1502b_ske.json"))).toBe("dragonbones");
        expect(detectSkeletonFormat(JSON.parse(await readFile(json, "utf8")))).toBe("spine");
        expect(detectSkeletonFormat(await read("mecha_1502b_tex.json"))).toBeNull();
        expect(detectSkeletonFormat(null)).toBeNull();
    });

    it("accepts spine and rigby2d as targets and rejects the others", () => {
        expect(() => assertSkeletonTarget("spine")).not.toThrow();
        expect(() => assertSkeletonTarget("rigby2d")).not.toThrow();
        expect(() => assertSkeletonTarget("dragonbones")).toThrow(/Unsupported skeleton target/);
    });

    it("picks one armature and indents the written JSON", async () => {
        const ske = await read("mecha_1502b_ske.json");
        const name = ske.armature[0].name;
        const outDir = await mkdtemp(join(tmpdir(), "skeleton-converter-"));
        const { json } = await convertDragonBonesFile(resolve(fixtures, "mecha_1502b_ske.json"), {
            outDir,
            indent: 2,
            armatureName: name,
        });
        expect(await readFile(json, "utf8")).toContain("\n  ");
    });

    it("fails when the _tex.json is missing", async () => {
        const outDir = await mkdtemp(join(tmpdir(), "skeleton-converter-"));
        const alone = join(outDir, "alone_ske.json");
        await writeFile(alone, await readFile(resolve(fixtures, "mecha_1502b_ske.json")));
        await expect(convertDragonBonesFile(alone)).rejects.toThrow(/No DragonBones _tex.json/);
    });
});
