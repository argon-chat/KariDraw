import { STRIDE, type Stroke } from "../model";
import type { Mesh } from "./mesh";
import { emptyBounds } from "./trace";

/** Each triangle toggles stencil parity. Closing the contour back to its first point is implicit. */
export class LassoFan {
  readonly bounds = emptyBounds();
  private points = 0;
  private firstX = 0;
  private firstY = 0;
  private lastX = 0;
  private lastY = 0;
  private hasTriangles = false;

  startRing() {
    this.points = 0;
  }

  add(mesh: Mesh, x: number, y: number) {
    const b = this.bounds;
    b.minX = Math.min(b.minX, x);
    b.maxX = Math.max(b.maxX, x);
    b.minY = Math.min(b.minY, y);
    b.maxY = Math.max(b.maxY, y);
    if (this.points === 0) {
      this.firstX = x;
      this.firstY = y;
    } else if (this.points >= 2) {
      mesh.vertex(this.firstX, this.firstY, 0, 1, 0, 0, 0);
      mesh.vertex(this.lastX, this.lastY, 0, 1, 0, 0, 0);
      mesh.vertex(x, y, 0, 1, 0, 0, 0);
      this.hasTriangles = true;
    }
    this.lastX = x;
    this.lastY = y;
    this.points++;
  }

  /** One bounding quad colours the odd samples and clears their stencil for the next stroke. */
  cover(mesh: Mesh) {
    if (!this.hasTriangles) return;
    const { minX: l, minY: t, maxX: r, maxY: b } = this.bounds;
    mesh.vertex(l, t, 0, 1, 0, 0, 0);
    mesh.vertex(r, t, 0, 1, 0, 0, 0);
    mesh.vertex(l, b, 0, 1, 0, 0, 0);
    mesh.vertex(l, b, 0, 1, 0, 0, 0);
    mesh.vertex(r, t, 0, 1, 0, 0, 0);
    mesh.vertex(r, b, 0, 1, 0, 0, 0);
  }
}

export function lassoVertices(stroke: Stroke): number {
  const triangles = stroke.contours
    ? stroke.contours.reduce((n, ring) => n + Math.max(0, ring.length / 2 - 2), 0)
    : Math.max(0, stroke.points.length / STRIDE - 2);
  return triangles ? triangles * 3 + 6 : 0;
}

export function tessellateLasso(stroke: Stroke, mesh: Mesh) {
  const fan = new LassoFan();
  const stride = stroke.contours ? 2 : STRIDE;
  for (const ring of stroke.contours ?? [stroke.points]) {
    fan.startRing();
    for (let i = 0; i < ring.length; i += stride) fan.add(mesh, ring[i]!, ring[i + 1]!);
  }
  fan.cover(mesh);
  return fan.bounds;
}
