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

| Input                                                                                                                 | Output                                                 |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `hero_ske.json` + `hero_tex.json` (DragonBones)                                                                       | `hero.json` (Spine-style skeleton, 3.8) + `hero.atlas` |
| `hero.scml` / `hero.scon` (Spriter) + the PNGs it uses                                                                | `hero.json` + `hero.atlas` + atlas page PNGs           |
| `hero.aseprite` / `hero.ase` (Aseprite)                                                                               | `hero.json` + `hero.atlas` + atlas page PNGs           |
| `hero.json` / `hero.skel` (Spine-style, any version 3.5 to 4.3)                                                       | `hero.json` or `hero.skel` of any version 3.5 to 4.3   |
| TexturePacker JSON (also the Pixi spritesheet), Starling XML, Cocos plist, Aseprite sheet JSON, Spine/libGDX `.atlas` | any of those                                           |

Spine-style files (`.json` and `.skel`) need no conversion for Rigby2D: it reads them as they are, so the `rigby2d` target writes the same output as `spine`. The converted skeletons are Spine 3.8 JSON; Spine 4.x runtimes need `spine.convert(json, { version: "4.3" })` (Rigby2D reads either). Not supported: Live2D (a different model, parameter-driven meshes instead of bones), DragonBones binary `.dbbin` (no maintained reader exists and the format is lossy), and DragonBones as an output.

## API

Everything runs in Node. Each format has a namespace; the functions share the same names across namespaces.

```ts
import { aseprite, atlas, dragonbones, image, skeleton, spine, spriter } from "skeleton-converter";
```

Every `toSpine` returns `{ json, atlas, warnings }` (Aseprite and Spriter also `pages`, the atlas page PNGs as `{ fileName, png }`). Anything that cannot be converted exactly is dropped and listed in `warnings`, so check the result in your runtime. Every `convertFile` writes `<name>.json` and `<name>.atlas` (and the page PNGs) into `outDir` (default: the input's folder) and returns the written paths and `warnings`; `indent` indents the JSON (default `0`, compact).

### `dragonbones`

| Function                                                    | What it does                                                                                               |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `toSpine(ske, tex, { armatureName? })`                      | Converts parsed `_ske.json` and `_tex.json`.                                                               |
| `convertFile(skePath, { outDir?, indent?, armatureName? })` | Finds `_tex.json` next to the file. Throws when the file is not DragonBones or the `_tex.json` is missing. |
| `findAtlas(skePath, name?)`                                 | Finds and parses the `_tex.json` of a `_ske.json`, or `null`.                                              |
| `is(obj)`, `isAtlas(obj)`                                   | Whether parsed JSON is DragonBones skeleton data or a DragonBones atlas.                                   |

The `_tex.json` is consumed and the image it points to stays as the atlas page (it is not copied). Armatures shown inside slots (weapons, effects) are flattened into the converted one.

```ts
await dragonbones.convertFile("raw/hero_ske.json", { outDir: "public/hero" }); // hero.json + hero.atlas
const { json, atlas, warnings } = dragonbones.toSpine(ske, tex); // data already in memory
```

### `spriter`

| Function                                                          | What it does                                                                                                                                                                     |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toSpine(source, images, { name?, entity?, maxSize?, padding? })` | `source` is SCML text or parsed SCON; `images` is a record or a function from the file path in the Spriter file to an `image.RgbaImage`. The images are packed into atlas pages. |
| `convertFile(path, { outDir?, indent?, entity? })`                | Reads the PNGs referenced by the file, relative to it.                                                                                                                           |
| `is(input)`                                                       | Whether SCML text or parsed SCON is Spriter data.                                                                                                                                |

Mapped: entity, bones, sprites (as a bone and a slot each), file switches, pivots, alpha, z order, events, looping, spin direction and curves (instant, linear, quadratic, cubic; quartic and quintic are approximated, with a warning). Not mapped, each with a warning: sub-entities, boxes, points, variables, character maps, sounds, tags, and parent changes between keys.

### `aseprite`

| Function                                                      | What it does                                                                                                                                                                                                                                   |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toSpine(bytes, { name?, maxSize?, padding? })`               | Every visible image layer becomes a slot on a `root` bone, every distinct cel an attachment, each tag an animation (forward, reverse, ping-pong) that swaps attachments at the frame durations. Without tags there is one `default` animation. |
| `convertFile(path, { outDir?, indent?, maxSize?, padding? })` | Writes the JSON, the atlas and the page PNGs.                                                                                                                                                                                                  |
| `is(bytes)`                                                   | Whether the bytes are an Aseprite file.                                                                                                                                                                                                        |

Layer opacity and the normal, multiply, screen and addition blends are kept; other blend modes, tilemap layers, cel z-index and tag repeat counts are not, each with a warning.

### `spine`

Spine-style data: JSON text, a parsed object or `.skel` bytes.

| Function                                                     | What it does                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `convert(input, { version?, format?, pretty? })`             | Converts to another `version` (`3.5` to `4.3`) and/or `format` (`"json"` or `"binary"`). Returns `{ data, report, lossCount }`: the bytes, what was changed and the number of entries that lost data. Without options the source's version and format are kept. |
| `convertFile(file, { version?, format?, pretty?, outDir? })` | Same for a file; writes `<name>.json` or `<name>.skel`. Throws instead of overwriting the input.                                                                                                                                                                |
| `detect(input)`                                              | `{ format, version, major, minor, patch }`; `format` is `"unknown"` for anything else.                                                                                                                                                                          |

```ts
await spine.convertFile("raw/hero.json", { format: "binary", version: "4.3", outDir: "public" }); // -> hero.skel
const { data, lossCount } = await spine.convert(json, { version: "4.2" });
await spine.detect(data); // { format: "json", version: "4.2.x", ... }
```

JSON is the fastest format to read in JavaScript (the browser parser is native) and importable by bundlers; `.skel` is about a third of the size but slower to read. These functions use [`spine-converter`](https://www.npmjs.com/package/spine-converter) (WebAssembly), which is bundled in this package: its code is minified into `dist` and its `.wasm` (about 1 MB, 366 KB gzipped) ships next to it and is loaded once, on the first call. It is under the Spine Runtimes licence (copied to `dist/LICENSE-SPINE-CONVERTER`), so each user needs a Spine Editor licence; the other namespaces do not use it. Runtime support differs: spine-pixi-v8 reads the `.skel` as 4.3 only, while `@rigby2d/pixi-js` 0.6.x does not read the 4.3 `.skel` that `spine-converter` writes. The JSON works everywhere, so prefer it.

### `atlas`

| Function                                      | What it does                                                                                                                                                                                                               |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `convert(text, { to, from? })`                | Converts an atlas description between `spine`, `texturepacker` (alias `pixi`), `texturepacker-array`, `starling`, `cocos`, `aseprite` and `aseprite-array`. `from` is detected when omitted. Returns `{ text, warnings }`. |
| `detect(text)`                                | The format name, or `null`.                                                                                                                                                                                                |
| `pack(inputs, { name?, maxSize?, padding? })` | Packs `{ name, image }` entries into PNG pages and writes the Spine `.atlas` text: `{ atlas, pages }`.                                                                                                                     |

The libraries behind it are `@flighthq/spritesheet-formats` (parsing and serializing) and the Spine `.atlas` reader and writer vendored from Rigby2D.

### `skeleton` and `Image`

`skeleton.detectFormat(obj)` tells `"dragonbones"`, `"spine"` or `"spriter"` for a parsed JSON file (or `null`). `skeleton.TARGETS` is `["spine", "rigby2d"]` and `skeleton.assertTarget(target)` throws for anything else; both targets write the same output. `image.decodePng`, `image.encodePng` and `image.packImages` work on `RgbaImage` (`{ width, height, data }`, RGBA8).

## AssetPack plugin

`skeleton(options)` from `skeleton-converter/assetpack` is an AssetPack pipe. It converts every DragonBones (`<name>_ske.json` with `<name>_tex.json` next to it), Spriter (`.scml`, `.scon`) and Aseprite (`.aseprite`, `.ase`) file it finds into `<name>.json` and `<name>.atlas` (plus the atlas page PNGs for Spriter and Aseprite), and leaves all other files untouched. For DragonBones the `_tex.json` is consumed and the image stays. Put the pipe before `json()` and `pixiManifest()`.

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

| Option         | Default           | Meaning                                                                                                                                                                  |
| -------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `target`       | `"spine"`         | Format every recognised skeleton is converted to: `"spine"` or `"rigby2d"` (both write the Spine-style JSON and atlas). Any other value throws when the pipe is created. |
| `sources`      | all               | Which source formats to convert: `"dragonbones"`, `"spriter"`, `"aseprite"`.                                                                                             |
| `armatureName` | the main armature | DragonBones: armature to convert when a file has several.                                                                                                                |
| `entity`       | the first one     | Spriter: entity to convert.                                                                                                                                              |
| `indent`       | `0`               | Spaces used to indent the written JSON; `0` writes it compact.                                                                                                           |

| Tag  | Use                                            |
| ---- | ---------------------------------------------- |
| `nc` | Leaves the file as it is: `hero_ske{nc}.json`. |

A DragonBones file without its `_tex.json` is left as it is. Types: `SkeletonOptions`, `SkeletonTags`.

### Recommended setup

Use `skeleton({ sources: ["dragonbones", "spriter"] })`. It is the best way to coexist with an Aseprite plugin such as `@drincs/assetpack-plugin-aseprite`: both pipes accept `.ase` and `.aseprite` and write a `<name>.json`, so with the default `sources` the pipe that comes first in `pipes` takes the file and the two outputs collide. Restricting `sources` gives each pipe its own extensions: this one handles DragonBones and Spriter, the Aseprite plugin handles `.ase`, `.aseprite` and `.pxo` as PixiJS spritesheets.

```ts
pipes: [
    skeleton({ sources: ["dragonbones", "spriter"] }),
    aseprite(), // spritesheets from .ase / .aseprite / .pxo
    json(),
    pixiManifest(),
],
```

Keep `"aseprite"` in `sources` only if you want Aseprite files converted to a Spine skeleton (one slot per layer, one animation per tag) instead of a spritesheet.
