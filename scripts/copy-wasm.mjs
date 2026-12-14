import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// The converter is WebAssembly: it ships next to the bundles and is read at run time. Its licence
// (Spine Runtimes) must travel with it.
const wasm = createRequire(import.meta.url).resolve("spine-converter/spine_converter.wasm");
const from = dirname(dirname(wasm));
await mkdir("dist", { recursive: true });
await copyFile(wasm, "dist/spine_converter.wasm");
await copyFile(join(from, "LICENSE"), "dist/LICENSE-SPINE-CONVERTER");
