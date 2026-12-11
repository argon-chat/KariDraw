import type { RasterPatch, Stroke } from "../model";
import compositeSet from "../shaders/composite.slang";
import { GPU_CACHE_BYTES } from "./types";
import type { RasterBinding } from "./rasterStore";

export type Key =
  | "pen"
  | "pen+"
  | "brush"
  | "brush+"
  | "bristle"
  | "lasso"
  | "marker"
  | "marker-glow"
  | "pencil"
  | "eraser"
  | "eraser+"
  | "spray"
  | "airbrush"
  | "smudge"
  | "image";

export function keyOf(stroke: Stroke): Key {
  const t = stroke.tool;
  if (t === "bucket" && stroke.patch) return "image";
  if (t === "marker" || t === "pencil" || t === "spray" || t === "airbrush" || t === "smudge") return t;
  if (t === "bucket") return "pen";
  if (t === "lasso-fill") return "lasso";
  if (t === "brush" && stroke.bristle) return "bristle";
  return (stroke.opacity ?? 1) < 1 ? `${t}+` : t;
}

export const instanceKey = (key: Key) => key === "spray" || key === "airbrush";

export interface Run {
  locked: boolean;
  key: Key;
  image?: RasterBinding;
  patch?: RasterPatch;
  scope?: number[];
  first: number;
  count: number;
}
export const sameScope = (a?: number[], b?: number[]) =>
  a === b || ((a?.length ?? 0) === (b?.length ?? 0) && (!a || a.every((v, i) => v === b?.[i])));
export interface Target {
  texture: GPUTexture;
  view: GPUTextureView;
  group: GPUBindGroup;
}

export class LayerGpu {
  buffer: GPUBuffer | null = null;
  capacity = 0;
  limit = GPU_CACHE_BYTES;
  streamed = false;
  scoped = false;
  vertices = 0;
  strokes: Stroke[] = [];
  source: readonly Stroke[] | null = null;
  ends: number[] = [];
  runs: Run[] = [];
  target: Target | null = null;
  visible = true;
  opacity = -1;
  blend = -1;
  clipping = false;
  dirty = true;
  paintVersion = 0;

  readonly blending = compositeSet.structs.Blending.writer();

  destroy(device: GPUDevice) {
    this.buffer?.destroy();
    for (const run of this.runs) run.image?.release();
    this.target?.texture.destroy();
    this.runs = [];
    this.blending.gpuBuffer(device).destroy();
  }
}
