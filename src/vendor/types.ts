// SPDX-License-Identifier: MIT OR Apache-2.0
// Types for the DragonBones importer. DragonBones data comes from third-party exporters in several
// versions (4.5, 5.x), so its interfaces are deliberately loose: optional fields plus an index signature.

/** A 2D affine [a, b, c, d, tx, ty]. */
export type Matrix = [number, number, number, number, number, number];

// ---------------------------------------------------------------- DragonBones input

export interface DbTransform { x?: number; y?: number; skX?: number; skY?: number; scX?: number; scY?: number }
export interface DbColor { rM?: number; gM?: number; bM?: number; aM?: number }
export interface DbAction { gotoAndPlay?: string; gotoAndStop?: string; type?: number | string; name?: string }
export interface DbEvent { name?: string; ints?: number[]; floats?: number[]; strings?: string[]; int?: number; float?: number; string?: string }
export interface DbBone { name: string; parent?: string; length?: number; transform?: DbTransform; inheritRotation?: unknown; inheritScale?: unknown; inheritTranslation?: unknown }
export interface DbDisplay {
  type?: string; name: string; path?: string; transform?: DbTransform; pivot?: { x?: number; y?: number };
  vertices?: number[]; uvs?: number[]; triangles?: number[]; edges?: number[]; weights?: number[];
  slotPose?: number[]; bonePose?: number[]; width?: number; height?: number; actions?: DbAction[];
}
export interface DbSkinSlot { name: string; display?: (DbDisplay | null)[] }
export interface DbSkin { name?: string; slot?: DbSkinSlot[] }
export interface DbSlot { name: string; parent: string; displayIndex?: number; color?: DbColor; blendMode?: string }
export interface DbIk { name: string; bone: string; target: string; chain?: number; weight?: number; bendPositive?: unknown }
/** A key of any DragonBones timeline (the fields used depend on the timeline). */
export interface DbFrame {
  duration?: number; tweenEasing?: number | null; curve?: number[]; clockwise?: number;
  x?: number; y?: number; rotate?: number; skew?: number; transform?: DbTransform;
  displayIndex?: number; value?: any; color?: DbColor; actions?: DbAction[]; action?: string;
  offset?: number; vertices?: number[]; weight?: number; bendPositive?: unknown;
  zOrder?: number[]; events?: DbEvent[]; event?: string; sound?: string;
}
export interface DbTimeline {
  name: string; slot?: string; skin?: string; frame?: DbFrame[];
  translateFrame?: DbFrame[]; rotateFrame?: DbFrame[]; scaleFrame?: DbFrame[];
  displayFrame?: DbFrame[]; colorFrame?: DbFrame[];
}
export interface DbAnimation {
  name: string; duration?: number; frameRate?: number; playTimes?: number;
  bone?: DbTimeline[]; slot?: DbTimeline[]; ffd?: DbTimeline[]; mesh?: DbTimeline[]; ik?: DbTimeline[];
  zOrder?: { frame?: DbFrame[] }; frame?: DbFrame[]; surface?: unknown; timeline?: unknown;
}
export interface DbArmature {
  name: string; frameRate?: number; bone?: DbBone[]; slot?: DbSlot[]; skin?: DbSkin[]; ik?: DbIk[];
  animation?: DbAnimation[]; defaultActions?: DbAction[]; aabb?: { x?: number; y?: number; width?: number; height?: number };
}
export interface DbSkeleton { name?: string; version?: string; frameRate?: number; armature: DbArmature[]; skeleton?: unknown }
export interface DbSubTexture {
  name: string; x?: number; y?: number; width?: number; height?: number;
  frameX?: number; frameY?: number; frameWidth?: number; frameHeight?: number; rotated?: boolean;
}
export interface DbAtlas { name?: string; imagePath?: string; width?: number; height?: number; SubTexture: DbSubTexture[] }

// ---------------------------------------------------------------- Spine-style output

/** A timeline key: `time` plus value fields and an optional curve. */
export interface SpineKey { time: number; curve?: number | string; c2?: number; c3?: number; c4?: number; [field: string]: any }
export interface SpineBone { name: string; parent?: string; length?: number; transform?: string; [field: string]: unknown }
export interface SpineSlot { name: string; bone: string; color?: string; attachment?: string; blend?: string }
export interface SpineAttachment { type?: string; path?: string; vertices?: number[]; uvs?: number[]; [field: string]: unknown }
export interface SpineSkin { name: string; attachments: Record<string, Record<string, SpineAttachment>> }
export interface SpineIk { name: string; order: number; bones: string[]; target: string; mix: number; bendPositive: boolean }
export interface SpineAnimation {
  bones?: Record<string, Record<string, SpineKey[]>>;
  slots?: Record<string, Record<string, SpineKey[]>>;
  deform?: Record<string, Record<string, Record<string, SpineKey[]>>>;
  ik?: Record<string, SpineKey[]>;
  drawOrder?: Record<string, unknown>[];
  events?: SpineKey[];
}
export interface SpineJson {
  skeleton: Record<string, unknown>;
  bones: SpineBone[];
  slots: SpineSlot[];
  ik?: SpineIk[];
  skins: SpineSkin[];
  events?: Record<string, Record<string, unknown>>;
  animations: Record<string, SpineAnimation>;
}

/** Per-armature timing needed to bake a nested armature into its parent. */
export interface ArmatureInfo { durations: Record<string, number>; playTimes: Record<string, number>; defaultClip: string | null }
