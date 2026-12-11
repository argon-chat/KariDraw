import { apply, IDENTITY, type Bounds } from "../geometry";
import { STRIDE, type Stroke } from "../model";
import { dabStream, pigmentDabCount, pathBounds, polygonMesh, strokeRings, type Dab } from "../pigments";
import { Mesh } from "./mesh";
import { lassoVertices, tessellateLasso } from "./lasso";
import { Ribbon, SHARP } from "./ribbon";
import {
  curve,
  cursorAtStart,
  emptyBounds,
  shape,
  taperedLength,
  trace,
  traceRange,
  type Cursor,
  type Sink,
} from "./trace";

export const MAX_FILL_VERTICES = 300_000;
const RIBBON_PAGE_POINTS = 96;

/** Keep each ribbon's curve neighbors, distance, and pending join across independently rebuildable mesh pages. */
export function tessellatePages(
  stroke: Stroke,
  scratch: Mesh,
  emit: (rebuild: (target: Mesh) => void) => void,
): Bounds {
  const count = stroke.points.length / STRIDE;
  const ribbonTool = ["pen", "pencil", "brush", "marker", "eraser"].includes(stroke.tool);
  if (stroke.patch || !ribbonTool || count <= RIBBON_PAGE_POINTS) {
    const rebuild = (target: Mesh) => {
      target.reset();
      return tessellate(stroke, target);
    };
    const bounds = rebuild(scratch);
    emit(rebuild);
    return bounds;
  }
  const bounds = emptyBounds(),
    length = taperedLength(stroke);
  const ribbon = new Ribbon(scratch),
    cursor = cursorAtStart(stroke);
  for (let from = 0; from < count; from += RIBBON_PAGE_POINTS) {
    const to = Math.min(count, from + RIBBON_PAGE_POINTS);
    const startRibbon = ribbon.clone(scratch),
      startCursor = { ...cursor };
    const render = (r: Ribbon, c: Cursor, b?: Bounds) => {
      r.mesh.reset();
      r.mesh.style(stroke);
      traceRange(stroke, from, to, length, c, (x, y, radius, a, shade, at) => r.push(x, y, radius, a, shade, at), b);
      if (to === count) r.finish();
    };
    render(ribbon, cursor, bounds);
    emit((target) => render(startRibbon.clone(target), { ...startCursor }));
  }
  return bounds;
}

/** Counts ribbon subdivisions and joins without building their vertices. Untapered cap radii bound tapered caps. */
export function estimateStrokeVertices(stroke: Stroke, limit: number): number {
  if (stroke.patch) return 6;
  const { tool, points: p, width } = stroke;
  if (tool === "smudge") return 0;
  if (tool === "spray" || tool === "airbrush") return pigmentDabCount(stroke, limit);
  if (tool === "lasso-fill") return lassoVertices(stroke);
  if (tool === "bucket") return polygonMesh(strokeRings(stroke), undefined, limit);
  let count = 0,
    stops = 0,
    ax = 0,
    ay = 0,
    bx = 0,
    by = 0,
    ra = 0,
    rb = 0;
  const cap = (r: number) => 3 * Math.min(40, Math.max(12, Math.round(8 + r * 1.5)));
  const sink: Sink = (x, y, pressure, tx, ty) => {
    const [r] = shape(tool, width, pressure, tx, ty);
    if (!stops) {
      ax = x;
      ay = y;
      ra = r;
      stops = 1;
      return;
    }
    if (stops === 1) {
      if (Math.hypot(x - ax, y - ay) < 0.05) {
        ra = Math.max(ra, r);
        return;
      }
      count += cap(ra);
    } else {
      const ox = x - bx,
        oy = y - by,
        len = Math.hypot(ox, oy);
      if (len < 0.05) return;
      const ix = bx - ax,
        iy = by - ay;
      count += 6;
      if ((ix * ox + iy * oy) / ((Math.hypot(ix, iy) || 1) * len) < SHARP) count += cap(rb);
      ax = bx;
      ay = by;
    }
    bx = x;
    by = y;
    rb = r;
    stops++;
  };
  const n = p.length / STRIDE;
  for (let i = 0; i < n && count <= limit; i++) {
    const k = i * STRIDE;
    if (i === 0 || stroke.shape) sink(p[k]!, p[k + 1]!, p[k + 2]!, p[k + 3]!, p[k + 4]!);
    else curve(p, n, i - 1, null, sink);
  }
  return count + (stops === 0 ? 0 : stops === 1 ? cap(ra) : 6 + cap(rb));
}

/** The whole stroke, end taper included: what is stored on the GPU once committed. */
export function tessellate(stroke: Stroke, mesh: Mesh): Bounds {
  mesh.style(stroke);
  if (stroke.patch) {
    if (stroke.tool === "smudge") mesh.reveal(stroke.points.length / STRIDE);
    const patch = stroke.patch,
      m = patch.transform ?? IDENTITY;
    const bounds: Bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [0, 1],
      [1, 0],
      [1, 1],
    ] as const) {
      const x = u * patch.width,
        y = v * patch.height;
      const q = apply(m, patch.x + x, patch.y + y);
      mesh.vertex(q.x, q.y, 0, 1, 0, x, y);
      bounds.minX = Math.min(bounds.minX, q.x);
      bounds.maxX = Math.max(bounds.maxX, q.x);
      bounds.minY = Math.min(bounds.minY, q.y);
      bounds.maxY = Math.max(bounds.maxY, q.y);
    }
    return bounds;
  }
  if (stroke.tool === "lasso-fill") return tessellateLasso(stroke, mesh);
  if (stroke.tool === "bucket") {
    if (
      polygonMesh(strokeRings(stroke), (x, y) => mesh.vertex(x, y, 0, 1, 0, 0, 0), MAX_FILL_VERTICES) >
      MAX_FILL_VERTICES
    )
      throw new Error("This fill has too many intersecting edges.");
    return pathBounds(stroke);
  }
  if (stroke.tool === "spray" || stroke.tool === "airbrush") {
    const emit = dabVertex(mesh, stroke);
    const add = dabStream(stroke);
    for (let i = 0; i < stroke.points.length; i += STRIDE) add(i, emit);
    return pathBounds(stroke, stroke.width * (stroke.tool === "spray" ? 2 : 0.5));
  }
  if (stroke.tool === "smudge") return pathBounds(stroke, stroke.width / 2);
  const ribbon = new Ribbon(mesh);
  const bounds = trace(stroke, (x, y, r, a, b, s) => ribbon.push(x, y, r, a, b, s));
  ribbon.finish();
  return bounds;
}

export function dabVertex(mesh: Mesh, stroke: Stroke) {
  return ({ x, y, radius, opacity }: Dab) => mesh.vertex(x, y, 0, opacity, stroke.hardness ?? 0.25, radius, 0);
}
