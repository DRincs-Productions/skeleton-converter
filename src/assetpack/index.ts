import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { type Asset, type AssetPipe, checkExt, createNewAssetAt } from "@assetpack/core";
import * as Aseprite from "../aseprite";
import * as DragonBones from "../dragonbones";
import { decodePng, type RgbaImage } from "../image";
import * as Skeleton from "../skeleton";
import * as Spriter from "../spriter";

export type SkeletonSource = "dragonbones" | "spriter" | "aseprite";

export interface SkeletonOptions {
    /**
     * Format every recognised skeleton is converted to. `rigby2d` and `spine` write the Spine-style
     * skeleton JSON and atlas; files already in that format are left as they are.
     * @default "spine"
     */
    target?: Skeleton.Target;
    /** Source formats to convert. @default all: DragonBones, Spriter and Aseprite */
    sources?: SkeletonSource[];
    /** DragonBones: armature to convert when the file has several. @default the main one */
    armatureName?: string;
    /** Spriter: entity to convert. @default the first one */
    entity?: string;
    /** Space used to indent the written JSON; 0 writes it compact. @default 0 */
    indent?: number;
}

export type SkeletonTags = "nc";

const SOURCES: SkeletonSource[] = ["dragonbones", "spriter", "aseprite"];

/** The files a conversion writes next to the source: `<name>.json`, `<name>.atlas` and the page PNGs. */
function outputs(
    asset: Asset,
    name: string,
    json: unknown,
    atlas: string,
    pages: { fileName: string; png: Uint8Array }[],
    indent: number,
): Asset[] {
    const skeletonAsset = createNewAssetAt(asset, `${name}.json`);
    skeletonAsset.buffer = Buffer.from(JSON.stringify(json, null, indent || undefined));
    const atlasAsset = createNewAssetAt(asset, `${name}.atlas`);
    atlasAsset.buffer = Buffer.from(atlas);
    const pageAssets = pages.map((page) => {
        const pageAsset = createNewAssetAt(asset, page.fileName);
        pageAsset.buffer = Buffer.from(page.png);
        return pageAsset;
    });
    return [skeletonAsset, atlasAsset, ...pageAssets];
}

/**
 * AssetPack pipe that converts skeleton files into a Spine-style skeleton `<name>.json` and a
 * `<name>.atlas`, the files skeleton runtimes such as Rigby2D load:
 * - DragonBones: `<name>_ske.json` with `<name>_tex.json` (consumed; the image it points to stays as the atlas page).
 * - Spriter: `.scml` / `.scon` and the PNGs it references, which are packed into new atlas pages.
 * - Aseprite: `.aseprite` / `.ase`, one slot per layer and one animation per tag, with the atlas pages.
 *
 * Files that cannot be converted (a DragonBones file without its `_tex.json`, for example) are left
 * as they are. Add the `nc` tag to a file name (`hero_ske{nc}.json`) to leave it untouched. Put the
 * pipe before `json()` and `pixiManifest()`.
 * @example
 * ```ts
 * import { skeleton } from "skeleton-converter/assetpack";
 * export default { entry: "./raw", output: "./public", pipes: [skeleton(), json(), pixiManifest()] };
 * ```
 */
export function skeleton(options: SkeletonOptions = {}): AssetPipe<SkeletonOptions, SkeletonTags> {
    Skeleton.assertTarget(options.target ?? "spine");
    const sources = options.sources ?? SOURCES;
    return {
        name: "skeleton",
        folder: false,
        defaultOptions: { target: "spine", indent: 0, ...options },
        tags: { nc: "nc" },
        test(asset) {
            if (asset.metaData.nc) return false;
            return (
                (sources.includes("dragonbones") && checkExt(asset.path, ".json")) ||
                (sources.includes("spriter") && checkExt(asset.path, ".scml", ".scon")) ||
                (sources.includes("aseprite") && checkExt(asset.path, ".aseprite", ".ase"))
            );
        },
        async transform(asset, { armatureName, entity, indent = 0 }) {
            if (checkExt(asset.path, ".aseprite", ".ase")) {
                const bytes = new Uint8Array(asset.buffer);
                if (!Aseprite.is(bytes)) return [asset];
                const name = asset.filename.replace(/\.(aseprite|ase)$/i, "");
                const { json, atlas, pages } = Aseprite.toSpine(bytes, { name });
                return outputs(asset, name, json, atlas, pages, indent);
            }

            if (checkExt(asset.path, ".scml", ".scon")) {
                const text = asset.buffer.toString();
                const source = text.trim().startsWith("{") ? JSON.parse(text) : text;
                if (!Spriter.is(source)) return [asset];
                const folder = dirname(resolve(asset.path));
                const name = asset.filename.replace(/\.(scml|scon)$/i, "");
                const images = (path: string): RgbaImage =>
                    decodePng(
                        new Uint8Array(readFileSync(resolve(folder, path.replace(/\\/g, "/")))),
                    );
                const { json, atlas, pages } = Spriter.toSpine(source, images, { name, entity });
                return outputs(asset, name, json, atlas, pages, indent);
            }

            let parsed: unknown;
            try {
                parsed = JSON.parse(asset.buffer.toString());
            } catch {
                return [asset];
            }
            if (DragonBones.isAtlas(parsed)) return []; // consumed together with its _ske.json
            if (Skeleton.detectFormat(parsed) !== "dragonbones") return [asset]; // other formats are already readable

            const ske = parsed as { name?: string };
            const tex = await DragonBones.findAtlas(asset.path, ske.name);
            if (!tex) return [asset];
            const { json, atlas } = DragonBones.toSpine(ske, tex, { armatureName });
            const name = asset.filename.replace(/(_ske)?\.json$/i, "");
            return outputs(asset, name, json, atlas, [], indent);
        },
    };
}
export type { Target as SkeletonTarget } from "../skeleton";
