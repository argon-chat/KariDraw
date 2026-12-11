import type { Bounds } from "./geometry";

export interface BucketOptions {
  layer?: string;
  tolerance: number;
  gap: number;
  expand: number;
}

function grow(mask: Uint8Array, w: number, h: number, radius: number) {
  if (!radius) return mask;
  const temp = new Uint8Array(mask.length);
  const result = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let count = 0;
    for (let x = -radius; x < w; x++) {
      if (x + radius < w) count += mask[row + x + radius]!;
      if (x - radius - 1 >= 0) count -= mask[row + x - radius - 1]!;
      if (x >= 0) temp[row + x] = Number(count > 0);
    }
  }
  for (let x = 0; x < w; x++) {
    let count = 0;
    for (let y = -radius; y < h; y++) {
      if (y + radius < h) count += temp[(y + radius) * w + x]!;
      if (y - radius - 1 >= 0) count -= temp[(y - radius - 1) * w + x]!;
      if (y >= 0) result[y * w + x] = Number(count > 0);
    }
  }
  return result;
}

function rings(mask: Uint8Array, w: number, h: number, ox: number, oy: number) {
  const edges = new Map<number, number>();
  const stride = w + 1;
  const mark = (p: number, d: number) => edges.set(p, (edges.get(p) ?? 0) | (1 << d));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!mask[p]) continue;
      const a = y * stride + x;
      if (!y || !mask[p - w]) mark(a, 0);
      if (x + 1 === w || !mask[p + 1]) mark(a + 1, 1);
      if (y + 1 === h || !mask[p + w]) mark(a + stride + 1, 2);
      if (!x || !mask[p - 1]) mark(a + stride, 3);
    }
  const output: number[][] = [];
  const steps = [1, stride, -1, -stride];
  const turns = [1, 0, 3, 2];
  while (edges.size) {
    const it = edges.entries().next();
    if (it.done) break;
    const [start, directions] = it.value;
    let p = start,
      d = 0;
    while (!(directions & (1 << d))) d++;
    const ring: number[] = [ox + (start % stride), oy + Math.floor(start / stride)];
    do {
      const bits = (edges.get(p) ?? 0) & ~(1 << d);
      if (bits) edges.set(p, bits);
      else edges.delete(p);
      const next = p + steps[d]!;
      const remaining = edges.get(next) ?? 0;
      let turn: number | undefined;
      for (const offset of turns) {
        const direction = (d + offset) % 4;
        if (remaining & (1 << direction)) {
          turn = direction;
          break;
        }
      }
      if (next !== start && turn !== d) ring.push(ox + (next % stride), oy + Math.floor(next / stride));
      p = next;
      if (p !== start && turn === undefined) throw new Error("Could not trace the fill boundary.");
      d = turn ?? 0;
    } while (p !== start);
    if (ring.length >= 6) output.push(simplify(ring));
  }
  return output;
}

function simplify(ring: number[]) {
  if (ring.length < 10) return ring;
  if (ring[0] === ring.at(-2) && ring[1] === ring.at(-1)) ring.splice(-2);
  const p = ring.concat(ring[0]!, ring[1]!);
  const keep = new Set([0, p.length - 2]);
  const pending: [number, number][] = [[0, p.length - 2]];
  let interval: [number, number] | undefined;
  while ((interval = pending.pop())) {
    const [a, b] = interval;
    const dx = p[b]! - p[a]!,
      dy = p[b + 1]! - p[a + 1]!;
    const length = dx * dx + dy * dy;
    let furthest = 0.32,
      index = -1;
    for (let j = a + 2; j < b; j += 2) {
      const ox = p[j]! - p[a]!,
        oy = p[j + 1]! - p[a + 1]!;
      const t = length ? Math.max(0, Math.min(1, (ox * dx + oy * dy) / length)) : 0;
      const dist = (ox - t * dx) ** 2 + (oy - t * dy) ** 2;
      if (dist > furthest) {
        index = j;
        furthest = dist;
      }
    }
    if (index >= 0) {
      keep.add(index);
      pending.push([a, index], [index, b]);
    }
  }
  const result: number[] = [];
  for (let i = 0; i < ring.length; i += 2) if (keep.has(i)) result.push(ring[i]!, ring[i + 1]!);
  return result.length >= 6 ? result : ring;
}

export function floodContours(
  pixels: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  ox: number,
  oy: number,
  options: BucketOptions,
  closedBounds?: Bounds,
): number[][] | null {
  const start = y * w + x;
  if (x < 0 || y < 0 || x >= w || y >= h) return null;
  const wall = new Uint8Array(w * h);
  const seed = start * 4;
  for (let p = 0; p < wall.length; p++) {
    const a = pixels[p * 4 + 3]! / 255,
      b = pixels[seed + 3]! / 255;
    let diff = Math.abs(a - b) * 255;
    for (let c = 0; c < 3; c++) diff = Math.max(diff, Math.abs(pixels[p * 4 + c]! * a - pixels[seed + c]! * b));
    wall[p] = Number(diff > options.tolerance);
  }
  const close = Math.ceil(Math.max(0, options.gap) / 2);
  const blocked = grow(wall, w, h, close);
  if (blocked[start]) return [];
  const expansion = close + Math.round(Math.max(0, options.expand));
  // Only actual sheet edges stop the flood. Reaching the margin of a partial sample requests a wider read.
  const leftOpen = ox !== closedBounds?.minX,
    rightOpen = ox + w !== closedBounds?.maxX;
  const topOpen = oy !== closedBounds?.minY,
    bottomOpen = oy + h !== closedBounds?.maxY;
  const fill = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let read = 0,
    write = 1;
  queue[0] = start;
  fill[start] = 1;
  const push = (p: number) => {
    if (!blocked[p] && !fill[p]) {
      fill[p] = 1;
      queue[write++] = p;
    }
  };
  while (read < write) {
    const p = queue[read++]!;
    const col = p % w;
    if (
      (leftOpen && col <= expansion) ||
      (rightOpen && col >= w - 1 - expansion) ||
      (topOpen && p < w * (expansion + 1)) ||
      (bottomOpen && p >= w * (h - expansion - 1))
    )
      return null;
    if (col > 0) push(p - 1);
    if (col + 1 < w) push(p + 1);
    if (p >= w) push(p - w);
    if (p < w * (h - 1)) push(p + w);
  }
  return rings(grow(fill, w, h, expansion), w, h, ox, oy);
}
