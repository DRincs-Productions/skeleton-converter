import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as DragonBones from "../src/dragonbones";
import * as Spine from "../src/spine";

const fixtures = resolve(__dirname, "fixtures");
const read = async (name: string) => JSON.parse(await readFile(resolve(fixtures, name), "utf8"));

// Timings are only meaningful when this file runs alone (`bun run test:perf`); in a full run other files
// compete for the CPU, so the time limit is raised.
vi.setConfig({ testTimeout: 60_000 });

const RUNS = 20;
const results: { step: string; medianMs: number; maxMs: number }[] = [];

/** Runs `fn` once to warm up, then RUNS times; records the median and the slowest run. */
async function measure(step: string, fn: () => unknown, budgetMs: number) {
    await fn();
    const times: number[] = [];
    for (let i = 0; i < RUNS; i++) {
        const t = performance.now();
        await fn();
        times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    const medianMs = times[RUNS >> 1];
    results.push({ step, medianMs: +medianMs.toFixed(2), maxMs: +times[RUNS - 1].toFixed(2) });
    // Generous budgets: they catch order-of-magnitude regressions, not noise from slow machines.
    expect(medianMs).toBeLessThan(budgetMs);
}

describe("conversion time (mecha_1502b fixture)", () => {
    let ske: object;
    let tex: object;
    let json: Record<string, unknown>;
    let skel: Uint8Array;

    beforeAll(async () => {
        ske = await read("mecha_1502b_ske.json");
        tex = await read("mecha_1502b_tex.json");
        json = DragonBones.toSpine(ske, tex).json;
        skel = (await Spine.convert(json, { version: "4.3", format: "binary" })).data;
    });

    it("DragonBones -> Spine-style JSON + atlas", async () => {
        await measure("DragonBones -> JSON 3.8 + atlas", () => DragonBones.toSpine(ske, tex), 500);
    });

    it("JSON -> JSON of another version", async () => {
        for (const version of ["3.8", "4.2", "4.3"]) {
            await measure(`JSON -> JSON ${version}`, () => Spine.convert(json, { version, format: "json" }), 500);
        }
    });

    it("JSON -> .skel", async () => {
        await measure("JSON -> .skel 4.3", () => Spine.convert(json, { version: "4.3", format: "binary" }), 500);
    });

    it(".skel -> JSON", async () => {
        await measure(".skel -> JSON", () => Spine.convert(skel, { format: "json" }), 500);
    });

    it("prints the timing table", () => {
        console.table(results);
        console.info(`sizes: JSON ${JSON.stringify(json).length} bytes, .skel ${skel.length} bytes`);
        expect(results.length).toBeGreaterThan(0);
    });
});
