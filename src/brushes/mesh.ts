import { rgb, type Stroke } from "../model";

/**
 * x, y (float32), edge/a/b/ink-flag (snorm8x4), colour (unorm8x4), depth (float32), then the
 * stroke's own coordinates: distance along it and across it (float32 × 2).
 */
export const VERTEX_BYTES = 28;
const DEPTH_STEPS = 2 ** 23;

export class Mesh {
  count = 0;
  private bytes: ArrayBuffer;
  private f32: Float32Array;
  private i8: Int8Array;
  private u8: Uint8Array;
  private red = 0;
  private green = 0;
  private blue = 0;
  private alpha = 255;
  private ink = 0;
  private depth = 0;
  private noise = 0;

  constructor(capacity = 1024) {
    this.bytes = new ArrayBuffer(capacity * VERTEX_BYTES);
    this.f32 = new Float32Array(this.bytes);
    this.i8 = new Int8Array(this.bytes);
    this.u8 = new Uint8Array(this.bytes);
  }

  style(stroke: Stroke) {
    const [r, g, b] = stroke.color === "ink" ? [0, 0, 0] : rgb(stroke.color);
    const alpha = (stroke.tool === "marker" ? 0.4 : stroke.tool === "pencil" ? 0.92 : 1) * (stroke.opacity ?? 1);
    this.noise = stroke.tool === "pencil" || stroke.bristle ? (stroke.seed ?? 0) % 65521 : 0;
    this.red = r;
    this.green = g;
    this.blue = b;
    this.alpha = Math.round(alpha * 255);
    const phase = this.noise % 127;
    this.ink = stroke.color === "ink" ? phase + 1 : -phase;
    this.depth = Math.min(stroke.seq, DEPTH_STEPS) / DEPTH_STEPS;
  }

  reveal(count: number) {
    this.depth = count;
    this.alpha = 255;
  }

  reset() {
    this.count = 0;
  }

  vertex(x: number, y: number, edge: number, a: number, b: number, u: number, v: number) {
    if ((this.count + 1) * VERTEX_BYTES > this.bytes.byteLength) this.grow();
    const f = this.count * 7;
    const o = this.count * VERTEX_BYTES + 8;
    this.f32[f] = x;
    this.f32[f + 1] = y;
    this.i8[o] = Math.round(edge * 127);
    this.i8[o + 1] = Math.round(a * 127);
    this.i8[o + 2] = Math.round(b * 127);
    this.i8[o + 3] = this.ink;
    this.u8[o + 4] = this.red;
    this.u8[o + 5] = this.green;
    this.u8[o + 6] = this.blue;
    this.u8[o + 7] = this.alpha;
    this.f32[f + 4] = this.depth;
    this.f32[f + 5] = u + this.noise;
    this.f32[f + 6] = v;
    this.count++;
  }

  /** The vertices from `from` on, without copying. */
  view(from = 0): Uint8Array {
    return new Uint8Array(this.bytes, from * VERTEX_BYTES, (this.count - from) * VERTEX_BYTES);
  }

  private grow() {
    const next = new ArrayBuffer(this.bytes.byteLength * 2);
    new Uint8Array(next).set(this.u8);
    this.bytes = next;
    this.f32 = new Float32Array(next);
    this.i8 = new Int8Array(next);
    this.u8 = new Uint8Array(next);
  }
}
