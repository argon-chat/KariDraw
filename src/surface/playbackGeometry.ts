import type { DrawAtomic, DrawRecording } from "../recording/events";
import { VERTEX_BYTES } from "../ink";
import { meshOf } from "../meshes";
import { STRIDE, type Stroke } from "../model";

export async function preparePlayback(file: DrawRecording, isCurrent: () => boolean) {
  function* members(m: DrawAtomic) {
    if (m.kind === "stroke") yield* m.strokes;
    else if (m.kind === "edit") yield* m.added;
    else if (m.kind === "add-layer") yield* m.layer.strokes;
    else if (m.kind === "replace") for (const l of m.layers) yield* l.strokes;
  }
  function* geometry() {
    for (const l of file.initial?.layers ?? []) yield* l.strokes;
    for (const e of file.events) {
      const m = e.kind === "undo" || e.kind === "redo" ? e.fallback : e;
      if (m?.kind === "group") for (const change of m.changes) yield* members(change);
      else if (m && m.kind !== "ui" && m.kind !== "view") yield* members(m);
    }
  }
  let since = performance.now();
  // Warm small recordings for scrubbing. Larger recordings build meshes on demand.
  let remaining = 168 * 1024 * 1024;
  const visited = new WeakSet<Stroke>();
  for (const stroke of geometry()) {
    if (visited.has(stroke) || stroke.patch) continue;
    visited.add(stroke);
    if (remaining <= 0 || stroke.points.length > STRIDE * 4096) break;
    remaining -= meshOf(stroke).vertices * VERTEX_BYTES;
    if (performance.now() - since > 8) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (!isCurrent()) return;
      since = performance.now();
    }
  }
}
