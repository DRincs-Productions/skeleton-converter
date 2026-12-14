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
        minify: false,
        bundle: true,
        skipNodeModulesBundle: false,
        external: ["@assetpack/core", "spine-converter"],
        outExtension({ format }) {
            return {
                js: format === "esm" ? ".mjs" : ".cjs",
            };
        },
    },
]);
