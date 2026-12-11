import { coordinate16, pressure12 } from "../precision";
import { Reader, Writer } from "../recording/codec/binary";
import { columns, readColumns, type Context } from "../recording/codec/drawing";
import { invalid, ProjectBody } from "./projectBinary";

type Stride = 2 | 7;
const BLOCK = 8192;
const MAX_COORD = 2 ** 31;

/** Normal pen samples use the recording codec's grid. Full-precision input uses IEEE doubles. */
function inspect(points: readonly number[], stride: Stride, previousTime = 0, origin = 0) {
  let compact = true;
  for (let i = 0; i < points.length; i += stride) {
    const x = points[i]!,
      y = points[i + 1]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > MAX_COORD || Math.abs(y) > MAX_COORD)
      invalid("coordinate outside the document range");
    if (coordinate16(x) !== x || coordinate16(y) !== y) compact = false;
    if (stride === 2) continue;
    const p = points[i + 2]!,
      tx = points[i + 3]!,
      ty = points[i + 4]!,
      twist = points[i + 5]!,
      t = points[i + 6]!;
    if (!(p >= 0 && p <= 1 && Math.abs(tx) <= 90 && Math.abs(ty) <= 90 && twist >= 0 && twist < 360))
      invalid("invalid pen reading");
    const absoluteTime = origin + t;
    if (!(absoluteTime >= previousTime && absoluteTime <= Number.MAX_SAFE_INTEGER)) invalid("invalid pen timestamp");
    previousTime = absoluteTime;
    if (
      pressure12(p) !== p ||
      !Number.isInteger(tx) ||
      !Number.isInteger(ty) ||
      !Number.isInteger(twist) ||
      !Number.isInteger(t) ||
      t - points[6]! > 7 * 86400_000
    )
      compact = false;
  }
  return compact;
}

export function writePoints(body: ProjectBody, values: readonly number[], stride: Stride, ctx: Context) {
  const count = values.length / stride;
  if (!Number.isInteger(count) || count < (stride === 2 ? 3 : 1) || count > ctx.budget.points)
    invalid("invalid point count");
  ctx.budget.points -= count;
  const header = new Writer();
  header.uint(count);
  body.append(header);
  let time = 0;
  for (let at = 0; at < count; at += BLOCK) {
    const block = count <= BLOCK ? values : values.slice(at * stride, Math.min(count, at + BLOCK) * stride);
    const compact = inspect(block, stride, time);
    const w = new Writer();
    w.byte(compact ? 0 : 1);
    if (compact) {
      if (stride === 7) w.float(block[6]!);
      columns(w, block, stride);
    } else for (const value of block) w.float(value);
    body.append(w);
    if (stride === 7) time = block[block.length - 1]!;
  }
}

export function readPoints(r: Reader, stride: Stride, ctx: Context) {
  const count = r.uint(ctx.budget.points);
  if (count < (stride === 2 ? 3 : 1) || Math.ceil(count / BLOCK) * 3 > r.left) invalid("invalid point count");
  const result: number[] = [];
  let time = 0;
  for (let at = 0; at < count; at += BLOCK) {
    const size = Math.min(count - at, BLOCK);
    const encoding = r.byte();
    let origin = 0;
    let block: number[];
    if (encoding === 0) {
      origin = stride === 7 ? r.float() : 0;
      block = readColumns(r, ctx, stride, size);
    } else if (encoding === 1) {
      if (r.left < size * stride * 8) invalid("incomplete point block");
      ctx.budget.points -= size;
      block = [];
      for (let i = 0; i < size * stride; i++) block.push(r.float());
    } else return invalid("unknown point encoding");
    inspect(block, stride, time, origin);
    if (stride === 7) time = origin + block[block.length - 1]!;
    if (!origin && size === count) return block;
    // A malformed short payload cannot force the complete claimed stroke to be allocated in advance.
    for (let i = 0; i < block.length; i++) result.push(origin && i % stride === 6 ? origin + block[i]! : block[i]!);
  }
  return result;
}
