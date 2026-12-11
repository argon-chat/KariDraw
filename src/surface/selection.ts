import { ref } from "vue";
import {
  about,
  distanceToStroke,
  IDENTITY,
  insidePolygon,
  isIdentity,
  rotate,
  scale,
  transformStroke,
  translate,
  union,
  type Affine,
  type Bounds,
  type Point,
} from "../geometry";
import { meshOf } from "../meshes";
import { STRIDE, type Layer, type RasterPatch, type Stroke } from "../model";
import type { Marks, Rgba } from "../overlay";
import { CORNERS, frameHandle, selectionFrame, type Handle } from "./selectionFrame";
import { actualReadings } from "./strokeInput";
import type { GetRenderer, SurfaceDocument } from "./types";
import type { SurfaceView } from "./view";

const ACCENT: Rgba = [59, 130, 246, 255];
const HALO: Rgba = [255, 255, 255, 220];
const WHITE: Rgba = [255, 255, 255, 255];

export type SelectionGesture =
  | { kind: "lasso"; id: number; points: number[] }
  | { kind: "transform"; id: number; handle: Handle; start: Point; m: Affine; moved: boolean };

interface Selection {
  layer: string;
  strokes: readonly Stroke[];
  box: Bounds;
}

export function createSelection(
  book: SurfaceDocument,
  camera: SurfaceView,
  getRenderer: GetRenderer,
  activeLayer: () => Layer | null,
  rasterHit: (patch: RasterPatch, index: number) => boolean,
) {
  let selection: Selection | null = null;
  const selected = ref(0);
  let clipboard: readonly Stroke[] = [];
  let pasted = 0;

  function strokesBounds(strokes: readonly Stroke[]): Bounds {
    let b: Bounds | null = null;
    for (const s of strokes) b = union(b, meshOf(s).bounds);
    return b ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  function select(layer: string, strokes: readonly Stroke[]) {
    selection = strokes.length ? { layer, strokes, box: strokesBounds(strokes) } : null;
    selected.value = strokes.length;
    getRenderer()?.invalidateOverlay();
  }

  function handleAt(x: number, y: number) {
    return selection && selection.layer === book.active.value ? frameHandle(selection.box, camera, x, y) : null;
  }

  function hitAt(layer: Layer, x: number, y: number): Stroke | null {
    if (!layer.opacity) return null;
    const d = camera.toDoc(x, y);
    const tolerance = 6 / camera.zoom.value;
    for (let i = layer.strokes.length - 1; i >= 0; i--) {
      const stroke = layer.strokes[i]!;
      if (stroke.tool === "eraser" || stroke.opacity === 0) continue;
      if (stroke.patch) {
        const { x, y, width, height, transform = IDENTITY } = stroke.patch;
        const [a, b, c, v, tx, ty] = transform;
        const det = a * v - b * c;
        if (!det) continue;
        const px = Math.floor((v * (d.x - tx) - c * (d.y - ty)) / det - x);
        const py = Math.floor((a * (d.y - ty) - b * (d.x - tx)) / det - y);
        if (px >= 0 && py >= 0 && px < width && py < height && rasterHit(stroke.patch, py * width + px)) return stroke;
      } else if (distanceToStroke(stroke, d.x, d.y) <= (stroke.width / 2 + tolerance) ** 2) return stroke;
    }
    return null;
  }

  function finishLasso(points: number[]) {
    const layer = activeLayer();
    if (!layer) return select("", []);
    let length = 0;
    for (let i = 2; i < points.length; i += 2)
      length += Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!);
    if (length < 8) {
      const hit = hitAt(layer, points[0]!, points[1]!);
      return select(layer.id, hit ? [hit] : []);
    }
    const poly: number[] = [];
    for (let i = 0; i < points.length; i += 2) {
      const d = camera.toDoc(points[i]!, points[i + 1]!);
      poly.push(d.x, d.y);
    }
    const inside = layer.strokes.filter((s) => {
      let n = 0;
      for (let i = 0; i < s.points.length; i += STRIDE) if (insidePolygon(s.points[i]!, s.points[i + 1]!, poly)) n++;
      return n * 2 * STRIDE >= s.points.length;
    });
    select(layer.id, inside);
  }

  function press(e: PointerEvent): SelectionGesture {
    let handle = handleAt(e.clientX, e.clientY);
    if (!handle) {
      const layer = activeLayer();
      const hit = layer && hitAt(layer, e.clientX, e.clientY);
      if (layer && hit) {
        select(layer.id, [hit]);
        handle = "move";
      }
    }
    if (handle)
      return {
        kind: "transform",
        id: e.pointerId,
        handle,
        start: camera.toDoc(e.clientX, e.clientY),
        m: IDENTITY,
        moved: false,
      };
    select("", []);
    return { kind: "lasso", id: e.pointerId, points: [e.clientX, e.clientY] };
  }
  function moveTransform(e: PointerEvent, g: Extract<SelectionGesture, { kind: "transform" }>) {
    const s = selection;
    const renderer = getRenderer();
    if (!s || !renderer) return;
    const p = camera.toDoc(e.clientX, e.clientY);
    const { b } = selectionFrame(s.box, camera, IDENTITY);
    const mid = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    let m: Affine = IDENTITY;
    if (g.handle === "move") {
      let dx = p.x - g.start.x;
      let dy = p.y - g.start.y;
      if (e.shiftKey && Math.abs(dx) > Math.abs(dy)) dy = 0;
      else if (e.shiftKey) dx = 0;
      m = translate(dx, dy);
    } else if (g.handle === "rotate") {
      let a = Math.atan2(p.y - mid.y, p.x - mid.x) - Math.atan2(g.start.y - mid.y, g.start.x - mid.x);
      if (e.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
      m = about(mid.x, mid.y, rotate(a));
    } else {
      const [u, v] = CORNERS[g.handle];
      const a = { x: b.minX + (b.maxX - b.minX) * (1 - u), y: b.minY + (b.maxY - b.minY) * (1 - v) };
      const c = { x: b.minX + (b.maxX - b.minX) * u, y: b.minY + (b.maxY - b.minY) * v };
      const ratio = (q: number, from: number, to: number) =>
        Math.abs(to - from) > 1e-3 ? (q - from) / (to - from) : 1;
      let sx = u === 0.5 ? 1 : ratio(p.x, a.x, c.x);
      let sy = v === 0.5 ? 1 : ratio(p.y, a.y, c.y);
      if (u !== 0.5 && v !== 0.5 && !e.shiftKey) {
        const dx = c.x - a.x;
        const dy = c.y - a.y;
        sx = sy = ((p.x - a.x) * dx + (p.y - a.y) * dy) / Math.max(dx * dx + dy * dy, 1e-6);
      }
      m = about(a.x, a.y, scale(Math.max(0.02, sx), Math.max(0.02, sy)));
    }
    if (!g.moved && Math.hypot(p.x - g.start.x, p.y - g.start.y) * camera.zoom.value < 2) return;
    if (g.moved && m.every((v, i) => v === g.m[i])) return;
    g.moved = true;
    g.m = m;
    renderer.setFloat(s.layer, s.strokes, m);
    renderer.invalidateOverlay();
  }

  function commitTransform(m: Affine, moved: boolean) {
    const s = selection;
    getRenderer()?.dropFloat();
    if (!s || !moved || isIdentity(m)) {
      getRenderer()?.setLayers(book.layers.value);
      getRenderer()?.invalidateOverlay();
      return;
    }
    const next = s.strokes.map((stroke) => transformStroke(stroke, m));
    book.edit(s.layer, s.strokes, next);
    getRenderer()?.setLayers(book.layers.value);
    select(s.layer, next);
  }

  function nudge(dx: number, dy: number) {
    if (!selection) return false;
    const c = Math.cos(-camera.view.angle);
    const s = Math.sin(-camera.view.angle);
    commitTransform(translate((c * dx - s * dy) / camera.zoom.value, (s * dx + c * dy) / camera.zoom.value), true);
    return true;
  }

  function selectAll() {
    const layer = activeLayer();
    if (layer) select(layer.id, layer.strokes);
  }

  function deleteSelection() {
    const s = selection;
    if (!s) return false;
    book.edit(s.layer, s.strokes, []);
    select("", []);
    return true;
  }

  function copySelection() {
    if (!selection) return false;
    clipboard = selection.strokes;
    pasted = 0;
    return true;
  }

  function cutSelection() {
    return copySelection() && deleteSelection();
  }

  function place(strokes: readonly Stroke[], offset: number) {
    const layer = activeLayer();
    if (!layer || !strokes.length) return false;
    const d = offset / camera.zoom.value;
    const copies = [...strokes]
      .sort((a, b) => a.seq - b.seq)
      .map((s) => transformStroke(s, translate(d, d), book.nextSeq()));
    book.edit(layer.id, [], copies);
    select(layer.id, copies);
    return true;
  }

  const paste = () => place(clipboard, 16 * ++pasted);
  const duplicateSelection = () => (selection ? place(selection.strokes, 16) : false);

  function appendLasso(g: Extract<SelectionGesture, { kind: "lasso" }>, e: PointerEvent) {
    let changed = false;
    for (const point of actualReadings(e)) {
      const previous = g.points.length - 2;
      if (
        previous >= 0 &&
        Math.hypot(point.clientX - g.points[previous]!, point.clientY - g.points[previous + 1]!) < 0.6
      )
        continue;
      g.points.push(point.clientX, point.clientY);
      changed = true;
    }
    if (changed) getRenderer()?.invalidateOverlay();
  }

  function drawOverlay(marks: Marks, gesture: SelectionGesture | null) {
    if (gesture?.kind === "lasso" && gesture.points.length >= 4) {
      marks.path(gesture.points, 3, HALO, 0, true);
      marks.path(gesture.points, 1.5, ACCENT, 7, true);
    }
    if (selection && selection.layer === book.active.value) {
      const m = gesture?.kind === "transform" ? gesture.m : IDENTITY;
      const f = selectionFrame(selection.box, camera, m);
      const ring = f.corners.flatMap((p) => [p.x, p.y]);
      marks.path(ring, 3, HALO, 0, true);
      marks.path(ring, 1.25, ACCENT, 0, true);
      marks.line(f.top.x, f.top.y, f.knob.x, f.knob.y, 1.25, ACCENT);
      for (const h of f.handles) marks.square(h.x, h.y, h.h.length === 2 ? 5 : 4, 1.5, ACCENT, WHITE);
      marks.disc(f.knob.x, f.knob.y, 5.5, 1.5, ACCENT, WHITE);
    }
  }

  function valid(layers: readonly Layer[]) {
    const s = selection;
    if (!s) return true;
    const layer = layers.find((l) => l.id === s.layer);
    const present = new Set(layer?.strokes);
    return !!layer?.visible && s.strokes.every((x) => present.has(x));
  }

  return {
    selected,
    press,
    handleAt,
    drawOverlay,
    valid,
    selection: () => selection,
    clearSelection: () => select("", []),
    selectAll,
    nudge,
    copySelection,
    deleteSelection,
    duplicateSelection,
    cutSelection,
    paste,
    canPaste: () => clipboard.length > 0,
    move(g: SelectionGesture, e: PointerEvent) {
      if (g.kind === "lasso") appendLasso(g, e);
      else moveTransform(e, g);
    },
    finish(g: SelectionGesture, e: PointerEvent) {
      if (g.kind === "lasso") {
        appendLasso(g, e);
        finishLasso(g.points);
        getRenderer()?.invalidateOverlay();
      } else {
        moveTransform(e, g);
        commitTransform(g.m, g.moved);
      }
    },
    cancel(g: SelectionGesture) {
      if (g.kind === "transform") {
        getRenderer()?.dropFloat();
        getRenderer()?.setLayers(book.layers.value);
      }
      getRenderer()?.invalidateOverlay();
    },
  };
}

export type SelectionTool = ReturnType<typeof createSelection>;
