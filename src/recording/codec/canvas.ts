import { MAX_CANVAS_SIDE, validCanvasSize, type CanvasSize } from "../../document/canvas";
import { bad, Reader, Writer } from "./binary";

/** A zero width denotes the original, unbounded canvas. Fixed dimensions are document pixels. */
export function writeCanvasSize(w: Writer, size: CanvasSize | null) {
  if (size === null) {
    w.uint(0);
    return;
  }
  if (!validCanvasSize(size)) bad("invalid canvas size");
  w.uint(size.width);
  w.uint(size.height);
}

export function readCanvasSize(r: Reader): CanvasSize | null {
  const width = r.uint(MAX_CANVAS_SIDE);
  if (!width) return null;
  const height = r.uint(MAX_CANVAS_SIDE);
  if (!height) return bad("invalid canvas height");
  return { width, height };
}
