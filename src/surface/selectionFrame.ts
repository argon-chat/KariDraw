import { apply, IDENTITY, insidePolygon, type Affine, type Bounds } from "../geometry";
import type { SurfaceView } from "./view";

const HANDLE_HIT = 11;
const RESIZE_HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type Handle = (typeof RESIZE_HANDLES)[number] | "rotate" | "move";

export const CORNERS: Record<Exclude<Handle, "rotate" | "move">, [number, number]> = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  e: [1, 0.5],
  se: [1, 1],
  s: [0.5, 1],
  sw: [0, 1],
  w: [0, 0.5],
};
export const CURSORS: Record<Handle, string> = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  rotate: "grab",
  move: "move",
};

/** The selection's frame and handles on screen, through the transform being dragged. */
export function selectionFrame(box: Bounds, camera: SurfaceView, m: Affine) {
  const pad = 6 / camera.zoom.value;
  const b = { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad };
  const at = (u: number, v: number) => {
    const p = apply(m, b.minX + (b.maxX - b.minX) * u, b.minY + (b.maxY - b.minY) * v);
    return camera.toScreen(p.x, p.y);
  };
  const corners = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)] as const;
  const [nw, ne, , sw] = corners;
  // Side handles on a short side would sit on top of the strokes, where a press should move them.
  const sides = Math.min(Math.hypot(ne.x - nw.x, ne.y - nw.y), Math.hypot(sw.x - nw.x, sw.y - nw.y)) >= 56;
  const handles = RESIZE_HANDLES.filter((h) => sides || h.length === 2).map((h) => ({ h, ...at(...CORNERS[h]) }));
  const top = at(0.5, 0);
  const mid = at(0.5, 0.5);
  const len = Math.hypot(top.x - mid.x, top.y - mid.y) || 1;
  const knob = { x: top.x + ((top.x - mid.x) / len) * 26, y: top.y + ((top.y - mid.y) / len) * 26 };
  return { b, corners, handles, top, knob };
}

export function frameHandle(box: Bounds, camera: SurfaceView, x: number, y: number): Handle | null {
  const f = selectionFrame(box, camera, IDENTITY);
  if (Math.hypot(f.knob.x - x, f.knob.y - y) <= HANDLE_HIT) return "rotate";
  // Leave a move target at the centre, even when the four corner hit areas overlap.
  const corners = f.corners.flatMap((p) => [p.x, p.y]);
  const inside = insidePolygon(x, y, corners);
  const midX = (f.corners[0]!.x + f.corners[2]!.x) / 2;
  const midY = (f.corners[0]!.y + f.corners[2]!.y) / 2;
  if (inside && Math.hypot(x - midX, y - midY) < 6) return "move";
  for (const h of f.handles) if (Math.hypot(h.x - x, h.y - y) <= HANDLE_HIT) return h.h;
  return inside ? "move" : null;
}
