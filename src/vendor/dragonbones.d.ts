export interface DragonBonesConversion {
    /** Skeleton JSON (format 3.8), which Spine runtimes and Rigby2D read. */
    json: Record<string, unknown>;
    /** Atlas text for the skeleton. */
    atlas: string;
    /** What could not be converted exactly. */
    warnings: string[];
}
export function isDragonBones(obj: unknown): boolean;
export function isDragonBonesAtlas(obj: unknown): boolean;
export function dragonBonesToSkeleton(
    ske: object,
    tex: object | null,
    options?: { armatureName?: string | null; depth?: number },
): DragonBonesConversion;
