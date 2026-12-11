import type { Point } from "../geometry";
import { hex, type Color } from "../model";
import type { Rgba } from "../overlay";
import type { GetRenderer } from "./types";
import type { SurfaceView } from "./view";

interface Reading {
  screen: Point;
  doc: Point;
  commit: boolean;
  generation: number;
}

/** Hover reads can coalesce. A click keeps its own document position until GPU readback completes. */
export function createEyedropper(camera: SurfaceView, getRenderer: GetRenderer, onPick: (color: Color) => void) {
  let loupe: (Point & { color: Rgba | null }) | null = null;
  let pending: Reading | null = null;
  let busy = false;
  let committing = false;
  let generation = 0;

  async function drain() {
    busy = true;
    try {
      while (pending) {
        const request: Reading = pending;
        pending = null;
        const gpu = getRenderer();
        if (!gpu) break;
        try {
          const color = await gpu.pick(request.doc.x, request.doc.y);
          if (request.generation !== generation) continue;
          if (loupe && loupe.x === request.screen.x && loupe.y === request.screen.y) {
            loupe = { ...loupe, color: [...color, 255] };
            gpu.invalidateOverlay();
          }
          if (request.commit) onPick(hex(...color));
        } catch {
          // Readback can fail when the canvas closes or its device becomes unavailable.
        }
      }
    } finally {
      busy = false;
      committing = false;
    }
  }

  function queue(x: number, y: number, commit: boolean) {
    if (committing && !commit) return;
    if (commit) {
      committing = true;
      generation++;
    }
    pending = { screen: { x, y }, doc: camera.toDoc(x, y), commit, generation };
    loupe = { x, y, color: loupe?.color ?? null };
    getRenderer()?.invalidateOverlay();
    if (!busy) void drain();
  }

  return {
    get loupe() {
      return loupe;
    },
    requestPick: (x: number, y: number) => queue(x, y, false),
    commitPick: (x: number, y: number) => queue(x, y, true),
    dismiss(cancelCommit = false) {
      if ((!committing || cancelCommit) && (pending || busy)) {
        pending = null;
        generation++;
        committing = false;
      }
      if (loupe) {
        loupe = null;
        getRenderer()?.invalidateOverlay();
      }
    },
  };
}
