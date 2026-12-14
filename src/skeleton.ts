import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Converter, Detection, ReportEntry } from "spine-converter";

export type { Detection, ReportEntry };

/** Spine-style skeleton data: `.json` text/object, or `.skel` bytes. Rigby2D reads the same files. */
export type SkeletonInput = Uint8Array | string | Record<string, unknown>;

export interface ConvertSkeletonOptions {
    /** Target version, `3.5` to `4.3` (for example `"4.2"`). Absent keeps the source version. */
    version?: string;
    /** `"json"` or `"binary"` (`.skel`). Absent keeps the source format. */
    format?: "json" | "binary";
    /** Indent the written JSON. */
    pretty?: boolean;
}

export interface SkeletonConversion {
    /** The converted file content. */
    data: Uint8Array;
    /** What could not be converted exactly. */
    report: ReportEntry[];
    /** Report entries that are not rewritten (data that was dropped or approximated). */
    lossCount: number;
}

let converter: Promise<Converter> | undefined;

/** The WebAssembly module: next to the built files in `dist`, or in `node_modules` when running from source. */
async function wasmBytes(): Promise<Uint8Array> {
    const here = dirname(fileURLToPath(import.meta.url));
    const fromSource = createRequire(import.meta.url).resolve.bind(null, "spine-converter/spine_converter.wasm");
    for (const path of [join(here, "spine_converter.wasm"), fromSource]) {
        try {
            return new Uint8Array(await readFile(typeof path === "string" ? path : path()));
        } catch {
            // try the next location
        }
    }
    throw new Error("spine_converter.wasm not found: reinstall skeleton-converter.");
}

/** Loads the bundled `spine-converter` WebAssembly module on first use, then reuses it. */
function load(): Promise<Converter> {
    converter ??= import("spine-converter").then(async ({ Converter }) => Converter.load(await wasmBytes()));
    converter.catch(() => {
        converter = undefined;
    });
    return converter;
}

function toBytes(input: SkeletonInput): Uint8Array {
    if (input instanceof Uint8Array) return input;
    return new TextEncoder().encode(typeof input === "string" ? input : JSON.stringify(input));
}

/** Format and version of Spine-style skeleton data (`format` is `"unknown"` for anything else). */
export async function detectSkeleton(input: SkeletonInput): Promise<Detection> {
    return (await load()).detect(toBytes(input));
}

/** Converts Spine-style skeleton data to another version and/or format (JSON or `.skel`). */
export async function convertSkeleton(
    input: SkeletonInput,
    { version, format, pretty }: ConvertSkeletonOptions = {},
): Promise<SkeletonConversion> {
    const { data, report, lossCount } = (await load()).convert(toBytes(input), {
        targetVersion: version,
        targetFormat: format,
        prettyJson: pretty,
    });
    return { data, report, lossCount };
}

/**
 * Converts a skeleton file on disk and writes it next to the input (or in `outDir`) with the extension
 * of the output format: `.skel` for `format: "binary"`, `.json` otherwise. Returns the written path.
 */
export async function convertSkeletonFile(
    file: string,
    options: ConvertSkeletonOptions & { outDir?: string } = {},
): Promise<{ path: string; report: ReportEntry[]; lossCount: number }> {
    const input = resolve(file);
    const bytes = new Uint8Array(await readFile(input));
    const format = options.format ?? ((await detectSkeleton(bytes)).format === "binary" ? "binary" : "json");
    const path = join(options.outDir ?? resolve(input, ".."), `${basename(input, extname(input))}.${format === "binary" ? "skel" : "json"}`);
    if (path === input) throw new Error(`Output would overwrite the input file: ${input}. Pass another outDir.`);
    const { data, report, lossCount } = await convertSkeleton(bytes, { ...options, format });
    await writeFile(path, data);
    return { path, report, lossCount };
}
