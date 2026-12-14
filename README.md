# Skeleton Converter

A Node.js converter for 2D skeleton animation files. It turns formats that PixiJS and game runtimes cannot read into the Spine-style skeleton JSON and atlas that [Rigby2D](https://rigby2d.com) and Spine runtimes load. It also ships an [AssetPack](https://pixijs.io/assetpack/) plugin as the `assetpack` submodule, so conversion can run as part of your asset pipeline.

## Installation

```bash
npm install -D skeleton-converter
# or
bun add -d skeleton-converter
```

`@assetpack/core` is an optional peer dependency: install it only if you use the `assetpack` submodule.

## Supported conversions

| Input | Output |
| --- | --- |
| `hero_ske.json` + `hero_tex.json` (DragonBones) | `hero.json` (Spine-style skeleton) + `hero.atlas` |
| `hero.json` / `hero.skel` (Spine-style, any version 3.5 to 4.3) | `hero.json` or `hero.skel` of any version 3.5 to 4.3 (needs the optional `spine-converter`) |

Spine-style files (`.json` and `.skel`, versions 3.8 to 4.3) need no conversion for Rigby2D: it reads them as they are, so the `rigby2d` target writes the same output as `spine`. A file already in the target format is left untouched. Converting to DragonBones is not supported yet: `target: "dragonbones"` throws.

## Usage

```ts
import { convertDragonBonesFile, dragonBonesToSpine } from "skeleton-converter";

// Files: finds hero_tex.json next to hero_ske.json and writes hero.json and hero.atlas
await convertDragonBonesFile("raw/hero_ske.json", { outDir: "public/hero" });

// Data already in memory
const { json, atlas, warnings } = dragonBonesToSpine(ske, tex);
```

```ts
import { convertSkeleton, convertSkeletonFile, detectSkeleton } from "skeleton-converter";

await convertSkeletonFile("raw/hero.json", { format: "binary", version: "4.3", outDir: "public" }); // -> hero.skel
await convertSkeletonFile("raw/hero.skel", { format: "json", version: "4.2", outDir: "public" }); // -> hero.json
const { data, lossCount } = await convertSkeleton(json, { version: "3.8" }); // bytes + what was lost
await detectSkeleton(data); // { format: "json", version: "3.8.99", ... }
```

JSON is the fastest format to read in JavaScript (the browser parser is native) and importable by bundlers; `.skel` is about a third of the size but slower to read. Version and format conversion is done by [`spine-converter`](https://www.npmjs.com/package/spine-converter) (WebAssembly), an optional peer dependency: `npm install spine-converter`. It is under the Spine Runtimes licence, so each user needs a Spine Editor licence; the DragonBones conversion does not need it. Runtime support differs: spine-pixi-v8 reads the `.skel` as 4.3 only, while `@rigby2d/pixi-js` 0.6.x does not read the 4.3 `.skel` that `spine-converter` writes. The JSON works everywhere, so prefer it.

The `_tex.json` is consumed and the image it points to stays as the atlas page. Armatures shown inside slots (weapons, effects) are flattened into the converted one. Anything that cannot be converted exactly is dropped and listed in `warnings`, so check the result in your runtime.

## AssetPack plugin

```ts
// assetpack.config.js
import { json } from "@assetpack/core/json";
import { pixiManifest } from "@assetpack/core/manifest";
import { skeleton } from "skeleton-converter/assetpack";

export default {
    entry: "./raw",
    output: "./public",
    pipes: [skeleton(), json(), pixiManifest()],
};
```

Options: `target` (the format every recognised skeleton is converted to: `spine` or `rigby2d`, both write the Spine-style JSON and atlas; default `spine`), `armatureName` (the armature to convert when a file has several) and `indent` (default `0`, compact). Add the `nc` tag to a file name (`hero_ske{nc}.json`) to leave it as it is.
