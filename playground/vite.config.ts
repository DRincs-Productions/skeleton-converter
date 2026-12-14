import { vitePluginPixivn } from "@drincs/pixi-vn/vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
    plugins: [react(), vitePluginPixivn({ testing: true })],
    resolve: {
        alias: {
            "skeleton-converter/assetpack": resolve(__dirname, "../src/assetpack/index.ts"),
            "skeleton-converter": resolve(__dirname, "../src/index.ts"),
            // needed for the library's internal "@/" imports (e.g. "@/functions/...")
            "@": resolve(__dirname, "../src"),
        },
    },
});
