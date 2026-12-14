import * as DragonBones from "./dragonbones";
import * as Spriter from "./spriter";

/** Skeleton formats this package can recognise in a parsed `.json` file. */
export type Format = "dragonbones" | "spine" | "spriter";

/**
 * Formats a skeleton can be converted to. `rigby2d` is the same output as `spine`: Rigby2D reads the
 * Spine-style skeleton JSON and atlas as they are.
 */
export type Target = "spine" | "rigby2d";

export const TARGETS: readonly Target[] = ["spine", "rigby2d"];

/** Throws when `target` is not one of {@link TARGETS} (for example `dragonbones`, not supported yet). */
export function assertTarget(target: string): asserts target is Target {
    if (!TARGETS.includes(target as Target)) {
        throw new Error(
            `Unsupported skeleton target "${target}". Supported targets: ${TARGETS.join(", ")}.`,
        );
    }
}

/** Which skeleton format a parsed `.json` is, or `null` when it is not a skeleton file. */
export function detectFormat(obj: unknown): Format | null {
    if (DragonBones.is(obj)) return "dragonbones";
    if (obj && typeof obj === "object" && Spriter.is(obj)) return "spriter";
    const o = obj as { skeleton?: unknown; bones?: unknown } | null;
    if (o && typeof o === "object" && typeof o.skeleton === "object" && Array.isArray(o.bones)) {
        return "spine";
    }
    return null;
}

