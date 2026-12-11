import { ref } from "vue";
import { canvasBounds, type CanvasSize } from "../document/canvas";
import { union, type Bounds, type Point } from "../geometry";
import { meshOf } from "../meshes";
import type { Layer } from "../model";
import type { View } from "../renderer";
import type { GetRenderer } from "./types";

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 16;
const FIT_TOP = 56;
const FIT_BOTTOM = 112;
const FIT_SIDES = 96;

export function createSurfaceView(
  getRenderer: GetRenderer,
  layersOfBook: () => readonly Layer[],
  displayedSize: () => CanvasSize | null = () => null,
) {
  const zoom = ref(1);
  const angle = ref(0);
  let view: View = { zoom: 1, angle: 0, x: 0, y: 0 };
  let size = { w: 0, h: 0 };
  const viewListeners = new Set<() => void>();

  function toDoc(x: number, y: number): Point {
    const c = Math.cos(view.angle);
    const s = Math.sin(view.angle);
    const dx = x - view.x;
    const dy = y - view.y;
    return { x: (c * dx + s * dy) / view.zoom, y: (c * dy - s * dx) / view.zoom };
  }

  function toScreen(x: number, y: number): Point {
    const c = Math.cos(view.angle) * view.zoom;
    const s = Math.sin(view.angle) * view.zoom;
    return { x: c * x - s * y + view.x, y: s * x + c * y + view.y };
  }

  /** The view that shows document point `doc` at screen point `at`. */
  function placed(doc: Point, at: Point, z: number, a: number): View {
    const c = Math.cos(a) * z;
    const s = Math.sin(a) * z;
    return { zoom: z, angle: a, x: at.x - (c * doc.x - s * doc.y), y: at.y - (s * doc.x + c * doc.y) };
  }

  function setView(next: View) {
    if (view.x === next.x && view.y === next.y && view.zoom === next.zoom && view.angle === next.angle) return;
    view = next;
    getRenderer()?.setView(view);
    if (next.zoom !== zoom.value) zoom.value = next.zoom;
    const deg = Math.round(((((next.angle * 180) / Math.PI + 180) % 360) + 360) % 360) - 180;
    if (deg !== angle.value) angle.value = deg;
    for (const fn of viewListeners) fn();
  }

  function clampZoom(value: number) {
    const sheet = displayedSize();
    const side = Math.max(1, Math.min(size.w - FIT_SIDES, size.h - FIT_TOP - FIT_BOTTOM));
    const minimum = sheet ? Math.min(MIN_ZOOM, side / Math.hypot(sheet.width, sheet.height)) : MIN_ZOOM;
    return Math.min(MAX_ZOOM, Math.max(minimum, value));
  }

  function zoomAt(x: number, y: number, factor: number) {
    setView(placed(toDoc(x, y), { x, y }, clampZoom(view.zoom * factor), view.angle));
  }

  function rotateAt(x: number, y: number, a: number) {
    setView(placed(toDoc(x, y), { x, y }, view.zoom, a));
  }

  const centre = () => ({ x: size.w / 2, y: size.h / 2 });
  const zoomBy = (factor: number) => zoomAt(size.w / 2, size.h / 2, factor);
  const zoomTo = (z: number) => zoomAt(size.w / 2, size.h / 2, z / view.zoom);
  const rotateBy = (deg: number) => rotateAt(size.w / 2, size.h / 2, view.angle + (deg * Math.PI) / 180);
  const resetRotation = () => rotateAt(size.w / 2, size.h / 2, 0);
  const home = () => setView({ zoom: 1, angle: 0, x: size.w / 2, y: size.h / 2 });

  /** Fits the drawing between the title strip and the toolbar, at 100% at most, keeping the rotation. */
  function fitContent(layers: readonly Layer[] = layersOfBook(), rotation = view.angle, sheet = displayedSize()) {
    const b = sheet ? canvasBounds(sheet) : contentBounds(layers);
    if (!b) return home();
    const c = Math.cos(rotation);
    const s = Math.sin(rotation);
    const xs: number[] = [];
    const ys: number[] = [];
    for (const [x, y] of [
      [b.minX, b.minY],
      [b.maxX, b.minY],
      [b.minX, b.maxY],
      [b.maxX, b.maxY],
    ] as const) {
      xs.push(c * x - s * y);
      ys.push(s * x + c * y);
    }
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const fit = Math.min(1, Math.max(1, size.w - FIT_SIDES) / w, Math.max(1, size.h - FIT_TOP - FIT_BOTTOM) / h);
    const z = sheet ? fit : Math.max(MIN_ZOOM, fit);
    const mid = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    setView(placed(mid, { x: size.w / 2, y: (size.h + FIT_TOP - FIT_BOTTOM) / 2 }, z, rotation));
  }

  function centreOn(x: number, y: number) {
    setView(placed({ x, y }, centre(), view.zoom, view.angle));
  }

  function fit() {
    const w = innerWidth;
    const h = innerHeight;
    if (size.w) setView({ ...view, x: view.x + (w - size.w) / 2, y: view.y + (h - size.h) / 2 });
    else setView({ zoom: 1, angle: 0, x: w / 2, y: h / 2 });
    size = { w, h };
    getRenderer()?.resize(w, h, devicePixelRatio || 1);
  }

  /** The drawn area of the visible layers, in document units. */
  function contentBounds(layers: readonly Layer[] = layersOfBook()): Bounds | null {
    let b: Bounds | null = null;
    for (const layer of layers) {
      if (!layer.visible) continue;
      for (const stroke of layer.strokes) if (stroke.tool !== "eraser") b = union(b, meshOf(stroke).bounds);
    }
    return b;
  }

  function exportBounds(): Bounds | null {
    const sheet = displayedSize();
    if (sheet) return canvasBounds(sheet);
    const b = contentBounds();
    if (!b) return null;
    const pad = 32;
    return { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
  }

  async function exportPng(
    scaleBy: number,
    background: boolean,
    pattern: boolean,
    bounds = exportBounds(),
  ): Promise<Blob | null> {
    if (!bounds) return null;
    return getRenderer()?.exportPng(bounds, scaleBy, { background, pattern }) ?? null;
  }

  /** The document corners of the window, clockwise from the top left. */
  const viewport = () => [toDoc(0, 0), toDoc(size.w, 0), toDoc(size.w, size.h), toDoc(0, size.h)];

  /** A small picture of the drawing for the navigator, with the document area it covers. */
  async function thumbnail(maxW: number, maxH: number) {
    const renderer = getRenderer();
    if (!renderer) return null;
    const sheet = displayedSize();
    let b = sheet ? canvasBounds(sheet) : contentBounds();
    if (!b) for (const p of viewport()) b = union(b, { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y });
    if (!b) return null;
    const span = Math.max(b.maxX - b.minX, b.maxY - b.minY);
    const pad = sheet ? span * 0.055 : span * 0.08 + 16;
    let bounds = { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
    const s = Math.min(maxW / (bounds.maxX - bounds.minX), maxH / (bounds.maxY - bounds.minY));
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    bounds = { minX: cx - maxW / s / 2, maxX: cx + maxW / s / 2, minY: cy - maxH / s / 2, maxY: cy + maxH / s / 2 };
    const image = await renderer.render(bounds, s, {
      background: true,
      pattern: false,
      ...(sheet && { pasteboardDpr: devicePixelRatio || 1 }),
    });
    return { ...image, bounds, scale: s };
  }

  return {
    zoom,
    angle,
    toDoc,
    toScreen,
    placed,
    setView,
    zoomAt,
    clampZoom,
    zoomBy,
    zoomTo,
    rotateBy,
    resetRotation,
    home,
    fitContent,
    centreOn,
    fit,
    exportPng,
    exportBounds,
    thumbnail,
    viewport,
    contentBounds,
    get view() {
      return view;
    },
    get size() {
      return size;
    },
    onView(fn: () => void) {
      viewListeners.add(fn);
      return () => viewListeners.delete(fn);
    },
  };
}

export type SurfaceView = ReturnType<typeof createSurfaceView>;
