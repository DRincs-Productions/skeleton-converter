# @drincs/assetpack-plugin-skeleton

An [AssetPack](https://pixijs.io/assetpack/) plugin that converts 2D skeleton animation files PixiJS runtimes cannot read into plain ones.

| Input | Output |
| --- | --- |
| `hero_ske.json` + `hero_tex.json` (DragonBones) | `hero.json` (Spine-style skeleton) + `hero.atlas` |

The `_tex.json` is consumed and the image it points to stays as the atlas page. Armatures shown inside slots (weapons, effects) are flattened into the converted one. Anything that cannot be converted exactly is dropped, so check the result in your runtime (for example [Rigby2D](https://rigby2d.com)).

`@assetpack/core` is an optional peer dependency.

```ts
// assetpack.config.js
import { json } from "@assetpack/core/json";
import { pixiManifest } from "@assetpack/core/manifest";
import { skeleton } from "@drincs/assetpack-plugin-skeleton";

export default {
    entry: "./raw",
    output: "./public",
    pipes: [skeleton(), json(), pixiManifest()],
};
```

Options: `armatureName` (the armature to convert when a file has several) and `indent` (default `0`, compact). Add the `nc` tag to a file name (`hero_ske{nc}.json`) to leave it as it is.

The conversion code comes from Rigby2D (MIT OR Apache-2.0); see `src/vendor/`.
