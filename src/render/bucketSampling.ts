import { floodContours, type BucketOptions } from "../bucket";
import { canvasBounds, insideCanvas, type CanvasSize } from "../document/canvas";
import { union, type Bounds } from "../geometry";
import { meshOf } from "../meshes";
import type { Layer, Stroke } from "../model";
import { MAX_EXPORT } from "./types";

type ReadPixels = (bounds: Bounds) => Promise<{ pixels: Uint8ClampedArray; w: number; h: number }>;

function intersection(a: Bounds, b: Bounds): Bounds {
  return {
    minX: Math.max(a.minX, b.minX),
    minY: Math.max(a.minY, b.minY),
    maxX: Math.min(a.maxX, b.maxX),
    maxY: Math.min(a.maxY, b.maxY),
  };
}

function wholeSheetFill(stroke: Stroke, sheet: Bounds) {
  if (stroke.tool !== "bucket" || stroke.patch || stroke.contours?.length !== 1) return false;
  const ring = stroke.contours[0]!;
  return (
    ring.length === 8 &&
    ring[0] === ring[6] &&
    ring[1] === ring[3] &&
    ring[2] === ring[4] &&
    ring[5] === ring[7] &&
    ring[0]! <= sheet.minX &&
    ring[1]! <= sheet.minY &&
    ring[2]! >= sheet.maxX &&
    ring[5]! >= sheet.maxY
  );
}

/** Outside these marks the sampled colour is uniform, including a previous whole-sheet bucket fill. */
function markedBounds(layers: readonly Layer[], selected: string | undefined, sheet: Bounds | null) {
  let all: Bounds | null = null;
  for (const layer of layers) {
    if (!layer.visible || layer.opacity === 0 || (selected && layer.id !== selected)) continue;
    let marks: Bounds | null = null;
    let paint = false;
    for (const stroke of layer.strokes) {
      if (stroke.opacity === 0 && stroke.tool !== "smudge") continue;
      if (sheet && wholeSheetFill(stroke, sheet)) {
        paint = true;
        continue;
      }
      const mesh = meshOf(stroke);
      if (!mesh.vertices) continue;
      const b = sheet ? intersection(mesh.bounds, sheet) : mesh.bounds;
      if (b.minX >= b.maxX || b.minY >= b.maxY) continue;
      if (stroke.tool !== "eraser") paint = true;
      marks = union(marks, b);
    }
    if (paint && marks) all = union(all, marks);
  }
  return all;
}

function paddedBounds(marks: Bounds, pad: number, sheet: Bounds | null) {
  // An odd-sized sheet starts at a half pixel. Match the exact pixel grid used by export.
  const x = sheet?.minX ?? 0,
    y = sheet?.minY ?? 0;
  const bounds = {
    minX: x + Math.floor(marks.minX - x) - pad,
    minY: y + Math.floor(marks.minY - y) - pad,
    maxX: x + Math.ceil(marks.maxX - x) + pad,
    maxY: y + Math.ceil(marks.maxY - y) + pad,
  };
  return sheet ? intersection(bounds, sheet) : bounds;
}

function restoreSheetMargins(rings: number[][], sampled: Bounds, sheet: Bounds) {
  if (
    sampled.minX === sheet.minX &&
    sampled.minY === sheet.minY &&
    sampled.maxX === sheet.maxX &&
    sampled.maxY === sheet.maxY
  )
    return rings;
  // The omitted strips contain a single colour. Move only the outer edge of that colour's contour.
  const edge = (v: number, lo: number, hi: number, realLo: number, realHi: number) =>
    v === lo ? realLo : v === hi ? realHi : v;
  return rings.map((ring) =>
    ring.map((v, i) =>
      i % 2 === 0
        ? edge(v, sampled.minX, sampled.maxX, sheet.minX, sheet.maxX)
        : edge(v, sampled.minY, sampled.maxY, sheet.minY, sheet.maxY),
    ),
  );
}

export async function sampleBucket(
  layers: readonly Layer[],
  size: CanvasSize | null,
  x: number,
  y: number,
  options: BucketOptions,
  read: ReadPixels,
): Promise<number[][] | null> {
  if (!Number.isFinite(x) || !Number.isFinite(y) || (size && !insideCanvas(size, x, y))) return null;
  const sheet = size ? canvasBounds(size) : null;
  const marks = markedBounds(layers, options.layer, sheet);
  if (!marks) {
    if (!sheet) return null;
    return [[sheet.minX, sheet.minY, sheet.maxX, sheet.minY, sheet.maxX, sheet.maxY, sheet.minX, sheet.maxY]];
  }
  if (!sheet && (x < marks.minX - 2 || x > marks.maxX + 2 || y < marks.minY - 2 || y > marks.maxY + 2)) return null;
  const area = paddedBounds(marks, Math.ceil(options.gap + options.expand) + 4, sheet);
  const seedX = area.minX + Math.max(0, Math.min(area.maxX - area.minX - 1, Math.floor(x - area.minX)));
  const seedY = area.minY + Math.max(0, Math.min(area.maxY - area.minY - 1, Math.floor(y - area.minY)));
  for (let half = 128; ; half *= 2) {
    const b = intersection(area, { minX: seedX - half, minY: seedY - half, maxX: seedX + half, maxY: seedY + half });
    const width = b.maxX - b.minX,
      height = b.maxY - b.minY;
    if (width > MAX_EXPORT || height > MAX_EXPORT || width * height > 16_777_216)
      throw new Error("This fill region is too large for a document-resolution sample.");
    const { pixels, w, h } = await read(b);
    const rings = floodContours(
      pixels,
      w,
      h,
      seedX - b.minX,
      seedY - b.minY,
      b.minX,
      b.minY,
      options,
      sheet ? area : undefined,
    );
    if (rings) return sheet ? restoreSheetMargins(rings, area, sheet) : rings;
    if (width === area.maxX - area.minX && height === area.maxY - area.minY) return null;
  }
}
