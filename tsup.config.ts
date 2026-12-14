import { defineConfig } from "tsup";

export default defineConfig([
    {
        target: "es2022",
        platform: "node",
        entry: {
            index: "src/index.ts",
            assetpack: "src/assetpack/index.ts",
        },
        format: ["cjs", "esm"],
        dts: true,
        treeshake: true,
        clean: false,
        bundle: true,
        skipNodeModulesBundle: false,
        external: ["@assetpack/core"],
        noExternal: ["spine-converter"],
        shims: true,
        minify: true,
        // The converter is WebAssembly: it ships next to the bundles and is read at run time.
        onSuccess: "node scripts/copy-wasm.mjs",
        outExtension({ format }) {
            return {
                js: format === "esm" ? ".mjs" : ".cjs",
            };
        },
    },
]);
