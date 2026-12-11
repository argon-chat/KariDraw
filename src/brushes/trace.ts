import type { Bounds } from "../geometry";
import { STRIDE, type Stroke, type Tool } from "../model";

/** Radius, density and shading of a tool at one reading. */
export function shape(tool: Tool, width: number, p: number, tiltX: number, tiltY: number): [number, number, number] {
  const half = width / 2;
  const tilt = Math.min(1, Math.hypot(tiltX, tiltY) / 60);
  switch (tool) {
    case "pen":
      return [half * (0.25 + 0.95 * p ** 0.8), 1, 0];
    case "brush":
      return [half * (0.25 + 0.95 * p) * (1 + 1.8 * tilt), 1, 0];
    case "marker":
      return [half, 1, 0];
    case "pencil":
      return [half * (0.8 + 0.3 * p) * (1 + 2.4 * tilt), Math.min(1, (0.35 + 0.65 * p) * (1 - 0.15 * tilt)), tilt];
    case "bucket":
    case "lasso-fill":
    case "spray":
    case "airbrush":
    case "smudge":
      return [half, 1, 0];
    case "eraser":
      return [half * (0.8 + 0.4 * p), 1, 0];
  }
}

export const tapers = (tool: Tool) => tool === "pen" || tool === "brush";
export const taperLength = (width: number) => 4 + width * 2.5;
export const ease = (t: number) => 0.4 + 0.6 * (1 - (1 - Math.min(1, t)) ** 2);

export type Sink = (x: number, y: number, p: number, tiltX: number, tiltY: number) => void;

/** The centripetal Catmull–Rom curve from point i to i + 1, without its first sample. */
export function curve(pts: ArrayLike<number>, count: number, i: number, after: ArrayLike<number> | null, sink: Sink) {
  const k0 = Math.max(i - 1, 0) * STRIDE;
  const k1 = i * STRIDE;
  const k2 = (i + 1) * STRIDE;
  const x0 = pts[k0]!,
    y0 = pts[k0 + 1]!;
  const x1 = pts[k1]!,
    y1 = pts[k1 + 1]!;
  const x2 = pts[k2]!,
    y2 = pts[k2 + 1]!;
  let x3 = x2,
    y3 = y2;
  if (i + 2 < count) {
    x3 = pts[k2 + STRIDE]!;
    y3 = pts[k2 + STRIDE + 1]!;
  } else if (after) {
    x3 = after[0]!;
    y3 = after[1]!;
  }
  const len = Math.hypot(x2 - x1, y2 - y1);
  const turn = Math.abs(
    Math.atan2((x2 - x0) * (y3 - y1) - (y2 - y0) * (x3 - x1), (x2 - x0) * (x3 - x1) + (y2 - y0) * (y3 - y1)),
  );
  const n = Math.min(48, Math.max(1, Math.ceil(len / 1.5), Math.ceil(turn / 0.08)));
  const t1 = Math.max(Math.sqrt(Math.hypot(x1 - x0, y1 - y0)), 1e-3);
  const t2 = t1 + Math.max(Math.sqrt(len), 1e-3);
  const t3 = t2 + Math.max(Math.sqrt(Math.hypot(x3 - x2, y3 - y2)), 1e-3);
  for (let s = 1; s <= n; s++) {
    const u = s / n;
    const t = t1 + (t2 - t1) * u;
    const a1x = ((t1 - t) * x0 + t * x1) / t1;
    const a1y = ((t1 - t) * y0 + t * y1) / t1;
    const a2x = ((t2 - t) * x1 + (t - t1) * x2) / (t2 - t1);
    const a2y = ((t2 - t) * y1 + (t - t1) * y2) / (t2 - t1);
    const a3x = ((t3 - t) * x2 + (t - t2) * x3) / (t3 - t2);
    const a3y = ((t3 - t) * y2 + (t - t2) * y3) / (t3 - t2);
    const b1x = ((t2 - t) * a1x + t * a2x) / t2;
    const b1y = ((t2 - t) * a1y + t * a2y) / t2;
    const b2x = ((t3 - t) * a2x + (t - t1) * a3x) / (t3 - t1);
    const b2y = ((t3 - t) * a2y + (t - t1) * a3y) / (t3 - t1);
    const x = ((t2 - t) * b1x + (t - t1) * b2x) / (t2 - t1);
    const y = ((t2 - t) * b1y + (t - t1) * b2y) / (t2 - t1);
    const lerp = (o: number) => pts[k1 + o]! + (pts[k2 + o]! - pts[k1 + o]!) * u;
    sink(x, y, lerp(2), lerp(3), lerp(4));
  }
}

type Trace = (x: number, y: number, r: number, a: number, b: number, s: number) => void;

function readings(stroke: Stroke, from: number, to: number, sink: Sink) {
  const { points } = stroke;
  const count = points.length / STRIDE;
  for (let i = from; i < to; i++) {
    const k = i * STRIDE;
    if (i === 0 || stroke.shape) sink(points[k]!, points[k + 1]!, points[k + 2]!, points[k + 3]!, points[k + 4]!);
    else curve(points, count, i - 1, null, sink);
  }
}

export const cursorAtStart = (stroke: Stroke) => ({ x: stroke.points[0] ?? 0, y: stroke.points[1] ?? 0, at: 0 });
export type Cursor = ReturnType<typeof cursorAtStart>;
export const emptyBounds = (): Bounds => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });

function advance(cursor: Cursor, x: number, y: number) {
  cursor.at += Math.hypot(x - cursor.x, y - cursor.y);
  cursor.x = x;
  cursor.y = y;
}

export function taperedLength(stroke: Stroke): number | undefined {
  const count = stroke.points.length / STRIDE;
  if (stroke.shape || !tapers(stroke.tool) || count < 2) return;
  const cursor = cursorAtStart(stroke);
  readings(stroke, 0, count, (x, y) => advance(cursor, x, y));
  return cursor.at;
}

export function traceRange(
  stroke: Stroke,
  from: number,
  to: number,
  length: number | undefined,
  cursor: Cursor,
  out: Trace,
  bounds?: Bounds,
) {
  const L = taperLength(stroke.width);
  const endL = Math.max(1e-3, Math.min(L, (length ?? 0) * 0.45));
  readings(stroke, from, to, (x, y, pressure, tx, ty) => {
    advance(cursor, x, y);
    const at = cursor.at;
    let [r, a, b] = shape(stroke.tool, stroke.width, pressure, tx, ty);
    if (length !== undefined) r *= ease(at / L) * ease((length - at) / endL);
    out(x, y, r, a, b, at);
    if (bounds) {
      bounds.minX = Math.min(bounds.minX, x - r);
      bounds.minY = Math.min(bounds.minY, y - r);
      bounds.maxX = Math.max(bounds.maxX, x + r);
      bounds.maxY = Math.max(bounds.maxY, y + r);
    }
  });
}

/** Walks the finished outline with the taper measured along its full smoothed path. */
export function trace(stroke: Stroke, out: Trace): Bounds {
  const bounds = emptyBounds();
  traceRange(stroke, 0, stroke.points.length / STRIDE, taperedLength(stroke), cursorAtStart(stroke), out, bounds);
  return bounds;
}
