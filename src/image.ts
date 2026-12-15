import { decode, encode } from "fast-png";
import { MaxRectsPacker } from "maxrects-packer";
import { writeAtlas } from "./vendor/atlas";

/** Straight (non-premultiplied) RGBA pixels, 4 bytes per pixel. */
export interface RgbaImage {
    width: number;
    height: number;
    data: Uint8Array | Uint8ClampedArray;
}

/** Decodes a PNG to RGBA8 pixels (palette, grey and 16-bit PNGs are expanded). */
export function decodePng(bytes: Uint8Array): RgbaImage {
    const png = decode(bytes);
    const { width, height, channels, depth } = png;
    const src = png.data as ArrayLike<number>;
    const max = (1 << depth) - 1;
    const data = new Uint8Array(width * height * 4);
    const palette = png.palette as number[][] | undefined;
    for (let i = 0; i < width * height; i++) {
        const o = i * 4;
        const v = (k: number) => Math.round((src[i * channels + k] * 255) / max);
        if (palette && channels === 1) {
            const c = palette[src[i]];
            data.set([c[0], c[1], c[2], c[3] ?? 255], o);
        } else if (channels === 1) data.set([v(0), v(0), v(0), 255], o);
        else if (channels === 2) data.set([v(0), v(0), v(0), v(1)], o);
        else data.set([v(0), v(1), v(2), channels === 4 ? v(3) : 255], o);
    }
    return { width, height, data };
}

/** Encodes RGBA8 pixels as a PNG. */
export function encodePng(image: RgbaImage): Uint8Array {
    return encode({
        width: image.width,
        height: image.height,
        data: image.data,
        channels: 4,
        depth: 8,
    });
}

export interface PackInput {
    /** Region name in the atlas. */
    name: string;
    image: RgbaImage;
}

export interface PackOptions {
    /** Atlas file name without extension. @default "atlas" */
    name?: string;
    /** Largest page side. @default 2048 */
    maxSize?: number;
    /** Transparent pixels kept between images. @default 2 */
    padding?: number;
}

export interface PackedAtlas {
    /** The `.atlas` text. */
    atlas: string;
    /** The page images, `<name>.png`, `<name>_2.png`... */
    pages: { fileName: string; png: Uint8Array }[];
}

/** Packs images into one or more PNG pages and writes the matching `.atlas` text. */
export function packImages(
    inputs: PackInput[],
    { name = "atlas", maxSize = 2048, padding = 2 }: PackOptions = {},
): PackedAtlas {
    const packer = new MaxRectsPacker(maxSize, maxSize, padding, {
        smart: true,
        pot: false,
        square: false,
    });
    for (const input of inputs) {
        if (input.image.width > maxSize || input.image.height > maxSize) {
            throw new Error(
                `Image "${input.name}" (${input.image.width}x${input.image.height}) is larger than maxSize ${maxSize}`,
            );
        }
        packer.add(input.image.width, input.image.height, { input });
    }
    const pages: PackedAtlas["pages"] = [];
    const atlasPages = packer.bins.map((bin, n) => {
        const width = Math.max(1, bin.width);
        const height = Math.max(1, bin.height);
        const data = new Uint8Array(width * height * 4);
        for (const rect of bin.rects) {
            const { image } = (rect.data as { input: PackInput }).input;
            for (let y = 0; y < image.height; y++) {
                const from = y * image.width * 4;
                data.set(
                    image.data.subarray(from, from + image.width * 4),
                    ((rect.y + y) * width + rect.x) * 4,
                );
            }
        }
        const fileName = `${name}${n ? `_${n + 1}` : ""}.png`;
        pages.push({ fileName, png: encodePng({ width, height, data }) });
        return {
            name: fileName,
            width,
            height,
            filter: ["Linear", "Linear"],
            regions: bin.rects.map((r) => ({
                name: (r.data as { input: PackInput }).input.name,
                x: r.x,
                y: r.y,
                width: r.width,
                height: r.height,
            })),
        };
    });
    return { atlas: writeAtlas(atlasPages), pages };
}
