import { type AssetPipe, checkExt, createNewAssetAt } from "@assetpack/core";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { dragonBonesToSkeleton, isDragonBones, isDragonBonesAtlas } from "./vendor/dragonbones.js";

export interface SkeletonOptions {
    /** Armature to convert when the file has several. @default the main one */
    armatureName?: string;
    /** Space used to indent the written JSON; 0 writes it compact. @default 0 */
    indent?: number;
}

export type SkeletonTags = "nc";

/**
 * AssetPack pipe that converts DragonBones skeleton data (`<name>_ske.json` with `<name>_tex.json`) into
 * a Spine-style skeleton `<name>.json` and a `<name>.atlas`, the files skeleton runtimes such as
 * Rigby2D load. The `_tex.json` is consumed; the image it points to stays as the atlas page. Armatures
 * shown inside slots (weapons, effects) are flattened into the converted one.
 *
 * Add the `nc` tag to a file name (`hero_ske{nc}.json`) to leave it untouched. Put the pipe before
 * `json()` and `pixiManifest()`.
 * @example
 * ```ts
 * import { skeleton } from "@drincs/assetpack-plugin-skeleton";
 * export default { entry: "./raw", output: "./public", pipes: [skeleton(), json(), pixiManifest()] };
 * ```
 */
export function skeleton(options: SkeletonOptions = {}): AssetPipe<SkeletonOptions, SkeletonTags> {
    return {
        name: "skeleton",
        folder: false,
        defaultOptions: { indent: 0, ...options },
        tags: { nc: "nc" },
        test(asset) {
            return !asset.metaData.nc && checkExt(asset.path, ".json");
        },
        async transform(asset, { armatureName, indent }) {
            let parsed: unknown;
            try {
                parsed = JSON.parse(asset.buffer.toString());
            } catch {
                return [asset];
            }
            if (isDragonBonesAtlas(parsed)) return []; // consumed together with its _ske.json
            if (!isDragonBones(parsed)) return [asset];

            const ske = parsed as { name?: string };
            const tex = await findAtlas(asset.path, ske.name);
            if (!tex) return [asset];
            const { json, atlas } = dragonBonesToSkeleton(ske, tex, {
                armatureName: armatureName ?? null,
            });
            const name = asset.filename.replace(/(_ske)?\.json$/i, "");
            const skeletonAsset = createNewAssetAt(asset, `${name}.json`);
            skeletonAsset.buffer = Buffer.from(JSON.stringify(json, null, indent || undefined));
            const atlasAsset = createNewAssetAt(asset, `${name}.atlas`);
            atlasAsset.buffer = Buffer.from(atlas);
            return [skeletonAsset, atlasAsset];
        },
    };
}

async function findAtlas(skePath: string, name?: string): Promise<object | null> {
    const candidates = [
        skePath.replace(/_ske\.json$/i, "_tex.json"),
        join(dirname(skePath), `${name ?? ""}_tex.json`),
    ];
    for (const candidate of candidates) {
        try {
            const parsed = JSON.parse(await readFile(candidate, "utf8"));
            if (isDragonBonesAtlas(parsed)) return parsed;
        } catch {
            // try the next candidate
        }
    }
    return null;
}
