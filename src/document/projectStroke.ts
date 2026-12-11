import { estimateStrokeVertices, MAX_FILL_VERTICES } from "../ink";
import { isColor, isTool, type RasterPatch, type Stroke, type Tool } from "../model";
import { pigmentDabCount } from "../pigments";
import { LIMITS, Reader, Writer } from "../recording/codec/binary";
import { enumerate, patch, readPatch, type Context } from "../recording/codec/drawing";
import { WIRE } from "../recording/codec/ids";
import { invalid, ProjectBody, readBoolean, writeBoolean } from "./projectBinary";
import { readPoints, writePoints } from "./projectPoints";

const RATIOS = ["opacity", "density", "hardness", "scatter"] as const;
const MAX_SCOPE = 256;
const MAX_CONTOURS = 65_536;

function checkPaint(stroke: Stroke, ctx: Context) {
  if (
    !Number.isFinite(stroke.width) ||
    stroke.width <= 0 ||
    stroke.width > 1e6 ||
    !isTool(stroke.tool) ||
    !isColor(stroke.color) ||
    (stroke.bristle && stroke.tool !== "brush")
  )
    invalid("invalid brush parameters");
  for (const key of RATIOS) {
    const value = stroke[key];
    if (value !== undefined && !(value >= 0 && value <= 1)) invalid("invalid paint setting");
  }
  if (stroke.patch) return;
  if (stroke.tool === "spray" || stroke.tool === "airbrush") {
    const n = pigmentDabCount(stroke, ctx.budget.dabs);
    if (n > ctx.budget.dabs) invalid("pigment budget exceeded");
    ctx.budget.dabs -= n;
  }
  if (stroke.tool === "bucket" && estimateStrokeVertices(stroke, MAX_FILL_VERTICES) > MAX_FILL_VERTICES)
    invalid("fill has too many intersecting edges");
}

function writeRaster(body: ProjectBody, p: RasterPatch, ctx: Context, tool: Tool) {
  const planes = [p.png, p.darkPng, p.coveragePng].filter((plane) => plane !== undefined);
  if (
    planes.reduce((bytes, plane) => bytes + plane.length, 0) > LIMITS.chunk ||
    p.width * p.height * planes.length > ctx.budget.pixels
  )
    invalid("raster budget exceeded");
  // Keep the exact document origin alongside the shared PNG container, which uses a 1/16-pixel grid.
  const w = new Writer();
  w.float(p.x);
  w.float(p.y);
  patch(w, p);
  // A file reported as saved must also be readable, including the CRCs of existing imported PNGs.
  const verified = new Reader(w.result());
  readRaster(verified, ctx, tool);
  if (verified.left) invalid("unexpected raster data");
  body.append(w);
}

function readRaster(r: Reader, ctx: Context, tool: Tool) {
  const x = r.float(),
    y = r.float();
  const p = readPatch(r, ctx, tool);
  if (
    Math.abs(x) > 2 ** 31 ||
    Math.abs(y) > 2 ** 31 ||
    Math.round(x * 16) / 16 !== p.x ||
    Math.round(y * 16) / 16 !== p.y
  )
    invalid("invalid raster origin");
  return { ...p, x, y };
}

export function writeProjectStroke(body: ProjectBody, stroke: Stroke, ctx: Context) {
  if (--ctx.budget.strokes < 0) invalid("too many strokes");
  const w = new Writer();
  if (!Number.isSafeInteger(stroke.seq) || stroke.seq < 0 || stroke.seq > 0xffffffff) invalid("invalid stroke ID");
  if (stroke.seed !== undefined && (!Number.isSafeInteger(stroke.seed) || stroke.seed < 0 || stroke.seed > 0xffffffff))
    invalid("invalid brush seed");
  w.uint(stroke.seq);
  w.byte(WIRE.tool[stroke.tool]);
  w.text(stroke.color);
  w.float(stroke.width);
  let flags = 0;
  for (let i = 0; i < RATIOS.length; i++) if (stroke[RATIOS[i]!] !== undefined) flags |= 1 << i;
  if (stroke.seed !== undefined) flags |= 16;
  if (stroke.contours !== undefined) flags |= 32;
  if (stroke.patch) flags |= 64;
  if (stroke.bristle) flags |= 128;
  w.byte(flags);
  for (const key of RATIOS) {
    const value = stroke[key];
    if (value !== undefined) w.float(value);
  }
  if (stroke.seed !== undefined) w.u32(stroke.seed);
  writeBoolean(w, stroke.shape);
  writeBoolean(w, stroke.alphaLocked);
  if ((stroke.scope?.length ?? 0) > MAX_SCOPE) invalid("paint groups are nested too deeply");
  w.uint(stroke.scope ? stroke.scope.length + 1 : 0);
  for (const id of stroke.scope ?? []) {
    if (id > 0xffffffff) invalid("invalid paint group ID");
    w.uint(id);
  }
  if (stroke.contours) {
    if (stroke.contours.length > MAX_CONTOURS) invalid("too many contours");
    w.uint(stroke.contours.length);
  }
  body.append(w);
  writePoints(body, stroke.points, 7, ctx);
  for (const ring of stroke.contours ?? []) writePoints(body, ring, 2, ctx);
  if (stroke.patch) writeRaster(body, stroke.patch, ctx, stroke.tool);
  checkPaint(stroke, ctx);
}

export function readProjectStroke(r: Reader, ctx: Context): Stroke {
  if (--ctx.budget.strokes < 0) return invalid("too many strokes");
  const seq = r.uint(0xffffffff),
    tool = enumerate(WIRE.tool, r.byte());
  const stroke: Stroke = { seq, tool, color: r.text(), width: r.float(), points: [] };
  const flags = r.byte();
  for (let i = 0; i < RATIOS.length; i++) if (flags & (1 << i)) stroke[RATIOS[i]!] = r.float();
  if (flags & 16) stroke.seed = r.u32();
  if (flags & 128) stroke.bristle = true;
  const shape = readBoolean(r),
    locked = readBoolean(r);
  if (shape !== undefined) stroke.shape = shape;
  if (locked !== undefined) stroke.alphaLocked = locked;
  const scopeSize = r.uint(MAX_SCOPE + 1);
  if (scopeSize) {
    stroke.scope = [];
    for (let i = 1; i < scopeSize; i++) stroke.scope.push(r.uint(0xffffffff));
  }
  const contourCount = flags & 32 ? r.uint(MAX_CONTOURS) : 0;
  stroke.points = readPoints(r, 7, ctx);
  if (flags & 32) {
    stroke.contours = [];
    for (let i = 0; i < contourCount; i++) stroke.contours.push(readPoints(r, 2, ctx));
  }
  if (flags & 64) stroke.patch = readRaster(r, ctx, tool);
  checkPaint(stroke, ctx);
  return stroke;
}
