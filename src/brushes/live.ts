import { STRIDE, type Stroke } from "../model";
import { dabStream } from "../pigments";
import { Mesh } from "./mesh";
import { LassoFan } from "./lasso";
import { Ribbon } from "./ribbon";
import { curve, ease, shape, taperLength, tapers, type Sink } from "./trace";
import { dabVertex, tessellate } from "./tessellate";

/** Geometry the renderer draws while a stroke is in progress. */
export interface LiveSource {
  readonly stroke: Stroke;
  readonly settled: Mesh;
  readonly tail: Mesh;
}

/** A shape being dragged out: rebuilt whole on every move, since every point moves. */
export class LiveShape implements LiveSource {
  readonly settled = new Mesh(1);
  readonly tail = new Mesh(2048);

  constructor(readonly stroke: Stroke) {}

  set(points: number[]) {
    this.stroke.points = points;
    this.tail.reset();
    if (points.length) tessellate(this.stroke, this.tail);
  }
}

/** A stroke being drawn: settled geometry is appended once, the moving end is rebuilt each frame. */
export class LiveStroke implements LiveSource {
  readonly settled = new Mesh(4096);
  readonly tail = new Mesh(1024);
  private ribbon: Ribbon;
  private lasso: LassoFan | null = null;
  private dabs: ReturnType<typeof dabStream> | null = null;
  private finalized = 0;
  private s = 0;
  private lx = 0;
  private ly = 0;

  constructor(readonly stroke: Stroke) {
    this.settled.style(stroke);
    this.tail.style(stroke);
    this.ribbon = new Ribbon(this.settled);
    if (stroke.tool === "lasso-fill") this.lasso = new LassoFan();
    if (stroke.tool === "spray" || stroke.tool === "airbrush") this.dabs = dabStream(stroke);
  }

  get count() {
    return this.stroke.points.length / STRIDE;
  }

  add(x: number, y: number, p: number, tiltX: number, tiltY: number, twist: number, t: number) {
    const pts = this.stroke.points;
    pts.push(x, y, p, tiltX, tiltY, twist, t);
    const count = this.count;
    if (this.dabs) {
      this.dabs(pts.length - STRIDE, dabVertex(this.settled, this.stroke));
      return;
    }
    if (this.lasso) return this.lasso.add(this.settled, x, y);
    if (this.stroke.tool === "smudge" || this.stroke.tool === "bucket") return;
    if (count === 1) {
      this.lx = x;
      this.ly = y;
      this.emit(this.ribbon, x, y, p, tiltX, tiltY);
    }
    while (this.finalized + 2 < count) curve(pts, count, this.finalized++, null, this.sinkFor(this.ribbon));
  }

  /** Rebuilds the tail: the last curve, then the predicted readings, each `[x, y]` in document space. */
  build(predicted: readonly (readonly [number, number])[]) {
    this.tail.reset();
    if (this.dabs || this.stroke.tool === "smudge") return;
    if (this.lasso) return this.lasso.cover(this.tail);
    if (this.stroke.tool === "bucket") {
      tessellate(this.stroke, this.tail);
      return;
    }
    const ribbon = this.ribbon.clone(this.tail);
    const { s, lx, ly } = this;
    const pts = this.stroke.points;
    const count = this.count;
    const sink = this.sinkFor(ribbon);
    if (count >= 2) curve(pts, count, count - 2, predicted[0] ?? null, sink);
    const last = (count - 1) * STRIDE;
    for (const [x, y] of predicted) sink(x, y, pts[last + 2]!, pts[last + 3]!, pts[last + 4]!);
    ribbon.finish();
    Object.assign(this, { s, lx, ly });
  }

  private sinkFor(ribbon: Ribbon): Sink {
    return (x, y, p, tx, ty) => this.emit(ribbon, x, y, p, tx, ty);
  }

  private emit(ribbon: Ribbon, x: number, y: number, p: number, tx: number, ty: number) {
    const { tool, width } = this.stroke;
    this.s += Math.hypot(x - this.lx, y - this.ly);
    this.lx = x;
    this.ly = y;
    let [r, a, b] = shape(tool, width, p, tx, ty);
    if (tapers(tool)) r *= ease(this.s / taperLength(width));
    ribbon.push(x, y, r, a, b, this.s);
  }
}
