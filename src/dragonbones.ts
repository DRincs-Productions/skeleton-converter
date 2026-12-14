import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import {
    type DragonBonesConversion,
    dragonBonesToSkeleton,
    isDragonBones,
    isDragonBonesAtlas,
} from "./vendor/dragonbones";

export type Conversion = DragonBonesConversion;

/** Whether a parsed JSON file is DragonBones skeleton data (`_ske.json`). */
export const is = isDragonBones;

/** Whether a parsed JSON file is a DragonBones texture atlas (`_tex.json`). */
export const isAtlas = isDragonBonesAtlas;

export interface Options {
    /** Armature to convert when the file has several. @default the main one */
    armatureName?: string;
}

/**
 * Converts DragonBones data (`_ske.json` and `_tex.json`, already parsed) into a Spine-style skeleton
 * JSON (format 3.8, which Spine runtimes and Rigby2D read) and the matching atlas text. Armatures shown
 * inside slots (weapons, effects) are flattened into the converted one; what cannot be converted
 * exactly is dropped and listed in `warnings`.
 */
export function toSpine(
    ske: object,
    tex: object,
    options: Options = {},
): Conversion {
    return dragonBonesToSkeleton(ske, tex, { armatureName: options.armatureName ?? null });
}

/**
 * Finds the `_tex.json` that goes with a `_ske.json`: `<name>_tex.json` next to it, then
 * `<armature name>_tex.json`. Returns `null` when there is none.
 */
export async function findAtlas(skePath: string, name?: string): Promise<object | null> {
    const candidates = [
        skePath.replace(/_ske\.json$/i, "_tex.json"),
        join(dirname(skePath), `${name ?? ""}_tex.json`),
    ];
    for (const candidate of candidates) {
        try {
            const parsed = JSON.parse(await readFile(candidate, "utf8"));
            if (isAtlas(parsed)) return parsed;
        } catch {
            // try the next candidate
        }
    }
    return null;
}

export interface ConvertFileOptions extends Options {
    /** Folder to write `<name>.json` and `<name>.atlas` to. @default the folder of the input */
    outDir?: string;
    /** Space used to indent the written JSON; 0 writes it compact. @default 0 */
    indent?: number;
}

/**
 * Converts a DragonBones `_ske.json` file (its `_tex.json` is found next to it) and writes the
 * Spine-style `<name>.json` and `<name>.atlas`. The image the atlas points to is not copied.
 * @returns the written paths and the conversion warnings.
 */
export async function convertFile(
    skePath: string,
    { outDir, indent = 0, armatureName }: ConvertFileOptions = {},
): Promise<{ json: string; atlas: string; warnings: string[] }> {
    const ske = JSON.parse(await readFile(skePath, "utf8"));
    if (!is(ske)) throw new Error(`${skePath} is not a DragonBones skeleton file`);
    const tex = await findAtlas(skePath, ske.name);
    if (!tex) throw new Error(`No DragonBones _tex.json found for ${skePath}`);
    const { json, atlas, warnings } = toSpine(ske, tex, { armatureName });
    const name = basename(skePath).replace(/(_ske)?\.json$/i, "");
    const folder = resolve(outDir ?? dirname(skePath));
    const jsonPath = join(folder, `${name}.json`);
    const atlasPath = join(folder, `${name}.atlas`);
    await writeFile(jsonPath, JSON.stringify(json, null, indent || undefined));
    await writeFile(atlasPath, atlas);
    return { json: jsonPath, atlas: atlasPath, warnings };
}
