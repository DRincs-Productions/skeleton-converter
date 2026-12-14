import { describe, expect, it } from "vitest";
import { decodePng, encodePng, packImages } from "../src/image";

const solid = (width: number, height: number, value: number) => ({
    width,
    height,
    data: new Uint8Array(width * height * 4).fill(value),
});

describe("image helpers", () => {
    it("round-trips a PNG", () => {
        const decoded = decodePng(encodePng(solid(3, 2, 200)));
        expect([decoded.width, decoded.height, decoded.data[0], decoded.data[23]]).toEqual([3, 2, 200, 200]);
    });

    it("packs images into a page and writes the atlas", () => {
        const { atlas, pages } = packImages(
            [
                { name: "a", image: solid(10, 8, 255) },
                { name: "b", image: solid(6, 6, 100) },
            ],
            { name: "hero" },
        );
        expect(pages.map((p) => p.fileName)).toEqual(["hero.png"]);
        expect(atlas).toContain("hero.png");
        expect(atlas).toMatch(/^a$/m);
        expect(atlas).toMatch(/^b$/m);
        expect(decodePng(pages[0].png).width).toBeGreaterThanOrEqual(10);
    });

    it("splits into several pages and rejects oversized images", () => {
        const four = [1, 2, 3, 4].map((n) => ({ name: `i${n}`, image: solid(40, 40, 9) }));
        expect(packImages(four, { maxSize: 64, padding: 0 }).pages.length).toBeGreaterThan(1);
        expect(() => packImages([{ name: "big", image: solid(100, 10, 1) }], { maxSize: 64 })).toThrow(/larger/);
    });
});
