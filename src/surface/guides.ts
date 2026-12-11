import { Marks, type Rgba } from "../overlay";
import { createEyedropper } from "./eyedropper";
import type { SelectionGesture, SelectionTool } from "./selection";
import type { GetRenderer, SurfaceOptions } from "./types";
import type { SurfaceView } from "./view";

const ACCENT: Rgba = [59, 130, 246, 255];
const WHITE: Rgba = [255, 255, 255, 255];
const CLEAR: Rgba = [0, 0, 0, 0];
const GUIDE: Rgba = [59, 130, 246, 150];

export function createGuides(o: SurfaceOptions, view: SurfaceView, selection: SelectionTool, getRenderer: GetRenderer) {
  const marks = new Marks();
  const picker = createEyedropper(view, getRenderer, o.onPick);

  function buildOverlay(gesture: SelectionGesture | null, playback: boolean): Uint8Array {
    marks.reset();
    if (playback) return marks.view();
    const sym = o.symmetry.value;
    if (sym) {
      const c = view.toScreen(sym.x, sym.y);
      const n = Math.max(1, Math.round(sym.segments));
      const reach = Math.hypot(view.size.w, view.size.h) * 2;
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + view.view.angle + (sym.mirror ? (i * Math.PI) / n : (i * 2 * Math.PI) / n);
        const ex = c.x + Math.cos(a) * reach;
        const ey = c.y + Math.sin(a) * reach;
        const sx = sym.mirror ? c.x - Math.cos(a) * reach : c.x;
        const sy = sym.mirror ? c.y - Math.sin(a) * reach : c.y;
        marks.line(sx, sy, ex, ey, 1.25, GUIDE, 10);
      }
      marks.disc(c.x, c.y, 5, 1.5, ACCENT, WHITE);
    }
    selection.drawOverlay(marks, gesture);
    const loupe = picker.loupe;
    if (loupe?.color) {
      const outline: Rgba = o.dark.value ? [242, 242, 244, 200] : [28, 28, 30, 170];
      marks.disc(loupe.x, loupe.y, 26, 10, loupe.color, CLEAR);
      marks.disc(loupe.x, loupe.y, 27, 1.25, outline, CLEAR);
      marks.disc(loupe.x, loupe.y, 16, 1.25, outline, CLEAR);
      marks.disc(loupe.x, loupe.y, 1.5, 1.5, outline, CLEAR);
    }
    return marks.view();
  }

  return { requestPick: picker.requestPick, commitPick: picker.commitPick, dismiss: picker.dismiss, buildOverlay };
}
