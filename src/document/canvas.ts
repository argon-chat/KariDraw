import type { Bounds } from "../geometry";

export interface CanvasSize {
  readonly width: number;
  readonly height: number;
}

export const MAX_CANVAS_SIDE = 8192;
export const DEFAULT_CANVAS: CanvasSize = Object.freeze({ width: 1600, height: 1200 });
export const EXPORT_SCALES = [1, 2, 4] as const;

export function canvasExportScale(size: CanvasSize | null, requested: number) {
  const max = size ? MAX_CANVAS_SIDE / Math.max(size.width, size.height) : Infinity;
  return EXPORT_SCALES.findLast((scale) => scale <= requested && scale <= max) ?? 1;
}

export function validCanvasSize(value: unknown): value is CanvasSize {
  if (!value || typeof value !== "object" || !("width" in value) || !("height" in value)) return false;
  return validSide(value.width) && validSide(value.height);
}

function validSide(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_CANVAS_SIDE;
}

export function sameCanvasSize(a: CanvasSize | null, b: CanvasSize | null) {
  return a?.width === b?.width && a?.height === b?.height;
}

export function insideCanvas(size: CanvasSize, x: number, y: number) {
  return x >= -size.width / 2 && x < size.width / 2 && y >= -size.height / 2 && y < size.height / 2;
}

/** Canvas dimensions are document pixels centered at the existing document origin. */
export function canvasBounds(size: CanvasSize): Bounds {
  return { minX: -size.width / 2, minY: -size.height / 2, maxX: size.width / 2, maxY: size.height / 2 };
}
