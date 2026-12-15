// Converts texture-atlas descriptions between Spine/libGDX .atlas, TexturePacker/Pixi JSON,
// Starling XML, Cocos plist and Aseprite JSON. Parsing/serializing of the non-Spine formats is
// done by @flighthq/spritesheet-formats; the Spine 4.x `.atlas` (bounds/offsets) uses our parser.
import {
    detectSpritesheetFormat,
    parseAsepriteSpritesheet,
    parseCocosPlistSpritesheet,
    parseStarlingSpritesheet,
    parseTexturePackerSpritesheet,
    serializeAsepriteSpritesheet,
    serializeCocosPlistSpritesheet,
    serializeStarlingSpritesheet,
    serializeTexturePackerSpritesheet,
} from "@flighthq/spritesheet-formats";
import {
    createSpritesheetData,
    createSpritesheetFrameData,
    type SpritesheetData,
} from "@flighthq/spritesheet/contract";
import { type AtlasRegion, parseAtlas, writeAtlas } from "./vendor/atlas";

export type Format =
    | "spine"
    | "texturepacker"
    | "texturepacker-array"
    | "starling"
    | "cocos"
    | "aseprite"
    | "aseprite-array";
export type Target = Format | "pixi";

const FORMATS: readonly string[] = [
    "spine",
    "texturepacker",
    "texturepacker-array",
    "starling",
    "cocos",
    "aseprite",
    "aseprite-array",
    "pixi",
];

/** Detects the format of an atlas text, or returns null when it is not recognized. */
export function detect(text: string): Format | null {
    const t = text.replace(/^﻿/, "").trimStart();
    if (!t) return null;
    if (!/^[{<]/.test(t)) {
        // Spine/libGDX: first line is a page image name, followed by `key: value` lines.
        const [first, second] = t.split(/\r?\n/).map((l) => l.trim());
        return first && !first.includes(":") && second?.includes(":") ? "spine" : null;
    }
    const kind = detectSpritesheetFormat(t);
    if (kind === "Starling") return "starling";
    if (kind === "CocosPlist") return "cocos";
    if (kind === "Aseprite" || kind === "TexturePacker") {
        const array = Array.isArray((safeJson(t) as { frames?: unknown } | null)?.frames);
        const base = kind === "Aseprite" ? "aseprite" : "texturepacker";
        return array ? (`${base}-array` as Format) : base;
    }
    return null;
}

/**
 * Converts atlas `text` to the `to` format. `from` is autodetected when omitted.
 * Lossy conversions are reported in `warnings` rather than thrown.
 */
export function convert(
    text: string,
    opts: { to: Target; from?: Format | "pixi" },
): { text: string; warnings: string[] } {
    if (!FORMATS.includes(opts.to))
        throw new Error(`Unknown target atlas format: ${String(opts.to)}`);
    if (opts.from !== undefined && !FORMATS.includes(opts.from))
        throw new Error(`Unknown source atlas format: ${String(opts.from)}`);
    const from = opts.from ? normalize(opts.from) : detect(text);
    if (!from) throw new Error("Unknown atlas format: could not detect the format of the input");
    const to = normalize(opts.to);
    const warnings: string[] = [];

    const data = parse(text, from, warnings);
    if (from !== "spine") {
        if (
            data.animations.length &&
            to !== "aseprite" &&
            to !== "aseprite-array" &&
            to !== "texturepacker" &&
            to !== "texturepacker-array"
        )
            warnings.push(
                `${data.animations.length} animation tag(s) are not supported by the "${to}" format and were dropped`,
            );
        if (
            data.frames.some((f) => f.pivotX != null || f.pivotY != null) &&
            to !== "texturepacker" &&
            to !== "texturepacker-array" &&
            to !== "starling"
        )
            warnings.push(`frame pivots are not supported by the "${to}" format and were dropped`);
    }
    if (!data.imageWidth || !data.imageHeight)
        warnings.push(
            "page size is unknown (0x0) in the source; the output size field may be wrong",
        );
    return { text: serialize(data, to), warnings };
}

function normalize(f: Format | "pixi"): Format {
    return f === "pixi" ? "texturepacker" : f;
}

function safeJson(t: string): unknown {
    try {
        return JSON.parse(t);
    } catch {
        return null;
    }
}

function parse(text: string, from: Format, warnings: string[]): SpritesheetData {
    switch (from) {
        case "spine":
            return parseSpine(text, warnings);
        case "texturepacker":
        case "texturepacker-array":
            return parseTexturePackerSpritesheet(text);
        case "aseprite":
        case "aseprite-array":
            return parseAsepriteSpritesheet(text);
        case "starling":
            return parseStarlingSpritesheet(text);
        case "cocos":
            return parseCocosPlistSpritesheet(text);
    }
}

function serialize(data: SpritesheetData, to: Format): string {
    switch (to) {
        case "spine":
            return serializeSpine(data);
        case "texturepacker":
            return serializeTexturePackerSpritesheet(data, undefined, { variant: "hash" });
        case "texturepacker-array":
            return serializeTexturePackerSpritesheet(data, undefined, { variant: "array" });
        case "aseprite":
            return serializeAsepriteSpritesheet(data, undefined, { variant: "hash" });
        case "aseprite-array":
            return serializeAsepriteSpritesheet(data, undefined, { variant: "array" });
        case "starling":
            return serializeStarlingSpritesheet(data);
        case "cocos":
            return serializeCocosPlistSpritesheet(data);
    }
}

// Spine regions: offsetY is measured from the bottom of the original image, the library's from the top.
function parseSpine(text: string, warnings: string[]): SpritesheetData {
    const { pages } = parseAtlas(text);
    const page = pages[0];
    if (!page) throw new Error("Spine atlas has no pages");
    if (pages.length > 1)
        warnings.push(`only the first of ${pages.length} atlas pages was converted`);
    const lost = new Set<string>();
    if (page.pma) lost.add("pma");
    if (page.filter.some((f) => f !== "Nearest") || page.filter.some((f) => f !== "Linear"))
        lost.add("filter");
    if (page.repeat !== "none") lost.add("repeat");
    if (page.format !== "RGBA8888") lost.add("format");
    for (const k of Object.keys(page.extra)) lost.add(k);
    const frames = page.regions.map((r: AtlasRegion) => {
        if (r.split) lost.add("split");
        if (r.pad) lost.add("pad");
        if (r.index !== -1) lost.add("index");
        for (const k of Object.keys(r.extra)) lost.add(k);
        if (r.rotate && r.rotate !== 90)
            warnings.push(`region "${r.name}" has rotate: ${r.rotate}; treated as 90`);
        return createSpritesheetFrameData({
            name: r.name,
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            rotated: r.rotate !== 0,
            offsetX: r.offsetX,
            offsetY: r.originalHeight - r.height - r.offsetY,
            sourceWidth: r.originalWidth,
            sourceHeight: r.originalHeight,
        });
    });
    if (lost.size)
        warnings.push(
            `Spine atlas fields not representable in other formats were dropped: ${[...lost].sort().join(", ")}`,
        );
    return createSpritesheetData({
        frames,
        imageFile: page.name,
        imageWidth: page.width,
        imageHeight: page.height,
        scale: page.scale ?? 1,
    });
}

function serializeSpine(data: SpritesheetData): string {
    return writeAtlas([
        {
            name: data.imageFile,
            width: data.imageWidth,
            height: data.imageHeight,
            scale: data.scale !== 1 ? data.scale : null,
            regions: data.frames.map((f) => ({
                name: f.name,
                x: f.x,
                y: f.y,
                width: f.width,
                height: f.height,
                rotate: f.rotated ? 90 : 0,
                offsetX: f.offsetX,
                offsetY: f.sourceHeight - f.height - f.offsetY,
                originalWidth: f.sourceWidth,
                originalHeight: f.sourceHeight,
            })),
        },
    ]);
}

export { type PackInput, type PackOptions, type PackedAtlas, packImages as pack } from "./image";
