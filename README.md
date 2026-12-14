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
| `hero.json` / `hero.skel` (Spine-style, any version 3.5 to 4.3) | `hero.json` or `hero.skel` of any version 3.5 to 4.3 |

Spine-style files (`.json` and `.skel`, versions 3.8 to 4.3) need no conversion for Rigby2D: it reads them as they are, so the `rigby2d` target writes the same output as `spine`. A file already in the target format is left untouched. Converting to DragonBones is not supported yet: `target: "dragonbones"` throws.

## API

Import from `skeleton-converter`. Everything runs in Node.

### DragonBones

| Function | What it does |
| --- | --- |
| `dragonBonesToSpine(ske, tex, { armatureName? })` | Converts parsed `_ske.json` and `_tex.json` to `{ json, atlas, warnings }`: a Spine-style skeleton (3.8) and the atlas text. |
| `convertDragonBonesFile(skePath, { outDir?, indent?, armatureName? })` | Same for a file: finds `_tex.json` next to it and writes `<name>.json` and `<name>.atlas` (default folder: the input's). Returns `{ json, atlas, warnings }` with the written paths. Throws when the file is not DragonBones or the `_tex.json` is missing. |
| `findDragonBonesAtlas(skePath, name?)` | Finds and parses the `_tex.json` of a `_ske.json`, or `null`. |
| `isDragonBones(obj)`, `isDragonBonesAtlas(obj)` | Whether parsed JSON is DragonBones skeleton data or a DragonBones atlas. |

The `_tex.json` is consumed and the image it points to stays as the atlas page (it is not copied). Armatures shown inside slots (weapons, effects) are flattened into the converted one. Anything that cannot be converted exactly is dropped and listed in `warnings`, so check the result in your runtime.

```ts
import { convertDragonBonesFile, dragonBonesToSpine } from "skeleton-converter";

await convertDragonBonesFile("raw/hero_ske.json", { outDir: "public/hero" }); // hero.json + hero.atlas
const { json, atlas, warnings } = dragonBonesToSpine(ske, tex); // data already in memory
```

### Spine-style versions and formats

| Function | What it does |
| --- | --- |
| `convertSkeleton(input, { version?, format?, pretty? })` | Converts Spine-style data (JSON text, object or `.skel` bytes) to another `version` (`3.5` to `4.3`) and/or `format` (`"json"` or `"binary"`). Returns `{ data, report, lossCount }`: the bytes, what was changed and the number of entries that lost data. Without `version`/`format` the source's are kept. |
| `convertSkeletonFile(file, { version?, format?, pretty?, outDir? })` | Same for a file; writes `<name>.json` or `<name>.skel` and returns `{ path, report, lossCount }`. Throws instead of overwriting the input. |
| `detectSkeleton(input)` | `{ format, version, major, minor, patch }`; `format` is `"unknown"` for anything that is not Spine-style data. |
| `detectSkeletonFormat(obj)` | `"dragonbones"`, `"spine"` or `null` for a parsed JSON file. |

```ts
import { convertSkeleton, convertSkeletonFile, detectSkeleton } from "skeleton-converter";

await convertSkeletonFile("raw/hero.json", { format: "binary", version: "4.3", outDir: "public" }); // -> hero.skel
await convertSkeletonFile("raw/hero.skel", { format: "json", version: "4.2", outDir: "public" }); // -> hero.json
const { data, lossCount } = await convertSkeleton(json, { version: "3.8" });
await detectSkeleton(data); // { format: "json", version: "3.8.99", ... }
```

JSON is the fastest format to read in JavaScript (the browser parser is native) and importable by bundlers; `.skel` is about a third of the size but slower to read. These functions use [`spine-converter`](https://www.npmjs.com/package/spine-converter) (WebAssembly), which is bundled in this package: its code is minified into `dist` and its `.wasm` (about 1 MB, 366 KB gzipped) ships next to it and is loaded once, on the first call. It is under the Spine Runtimes licence (copied to `dist/LICENSE-SPINE-CONVERTER`), so each user needs a Spine Editor licence; the DragonBones conversion does not need it. Runtime support differs: spine-pixi-v8 reads the `.skel` as 4.3 only, while `@rigby2d/pixi-js` 0.6.x does not read the 4.3 `.skel` that `spine-converter` writes. The JSON works everywhere, so prefer it.

### Targets

`SKELETON_TARGETS` is `["spine", "rigby2d"]` and `assertSkeletonTarget(target)` throws for anything else (`"dragonbones"` is not supported yet). `rigby2d` and `spine` write the same output, because Rigby2D reads Spine-style files as they are.

## AssetPack plugin

`skeleton(options)` from `skeleton-converter/assetpack` is an AssetPack pipe. It converts every DragonBones skeleton it finds (`<name>_ske.json` with `<name>_tex.json` next to it) into `<name>.json` and `<name>.atlas`, and leaves all other files untouched. The `_tex.json` is consumed; the image stays. Put the pipe before `json()` and `pixiManifest()`.

```ts
// assetpack.config.js
import { json } from "@assetpack/core/json";
import { pixiManifest } from "@assetpack/core/manifest";
import { skeleton } from "skeleton-converter/assetpack";

export default {
    entry: "./raw",
    output: "./public",
    pipes: [skeleton({ target: "spine", indent: 2 }), json(), pixiManifest()],
};
```

| Option | Default | Meaning |
| --- | --- | --- |
| `target` | `"spine"` | Format every recognised skeleton is converted to: `"spine"` or `"rigby2d"` (both write the Spine-style JSON and atlas). Any other value throws when the pipe is created. |
| `armatureName` | the main armature | Armature to convert when a file has several. |
| `indent` | `0` | Spaces used to indent the written JSON; `0` writes it compact. |

| Tag | Use |
| --- | --- |
| `nc` | Leaves the file as it is: `hero_ske{nc}.json`. |

A DragonBones file without its `_tex.json` is left as it is. Types: `SkeletonOptions`, `SkeletonTags`.
