import { apply, shapePath, symmetryTransforms, type Affine, type Point } from "../geometry";
import { LiveShape, LiveStroke } from "../ink";
import { rasterMerge } from "../merge";
import { STRIDE, type Layer, type Stroke, type Tool } from "../model";
import { canonicalPoint, coordinate16, fraction16 } from "../precision";
import { actualReadings, StrokeFilter } from "./strokeInput";
import type { GetRenderer, SurfaceOptions } from "./types";
import type { SurfaceView } from "./view";

const SHAPE_PRESSURE = 0.76;

interface DrawGesture {
  kind: "draw";
  id: number;
  layer: string;
  lives: LiveStroke[];
  transforms: Affine[];
  filter: StrokeFilter;
  started: number;
}
interface ShapeGesture {
  kind: "shape";
  id: number;
  layer: string;
  lives: LiveShape[];
  transforms: Affine[];
  start: Point;
}
export type PaintGesture = DrawGesture | ShapeGesture;

export function createPaint(
  o: SurfaceOptions,
  camera: SurfaceView,
  getRenderer: GetRenderer,
  activeLayer: () => Layer | null,
) {
  const { book, settings, color } = o;
  const processing = book.documentBusy;
  let holdTimer: ReturnType<typeof setInterval> | undefined;

  function newStroke(tool: Tool, layer: Layer): Stroke {
    const s = settings[tool];
    const seq = book.nextSeq();
    return {
      seq,
      tool,
      color: tool === "eraser" ? "ink" : color.value,
      width: s.size,
      points: [],
      ...(tool === "brush" && { bristle: true as const }),
      ...(s.opacity < 1 && { opacity: fraction16(s.opacity) }),
      ...(layer.alphaLocked && { alphaLocked: true }),
      ...((tool === "spray" || tool === "pencil" || tool === "airbrush") && { seed: Math.imul(seq, 2654435761) >>> 0 }),
      ...(s.scatter !== undefined && { scatter: fraction16(s.scatter) }),
      ...(s.density !== undefined && { density: fraction16(s.density) }),
      ...(s.hardness !== undefined && { hardness: fraction16(s.hardness) }),
    };
  }
  function commit(layer: string, strokes: Stroke[]) {
    const revision = book.revision();
    book.addStrokes(strokes, layer);
    const first = strokes[0];
    if (first && first.tool !== "smudge" && first.tool !== "eraser" && book.revision() !== revision)
      o.onPaintColor?.(first.color);
  }

  function addPoint(g: DrawGesture, e: PointerEvent, release = false) {
    // At lift-off hardware reports zero pressure. Finish at the actual tip using the last contact.
    const last = g.lives[0]!.stroke.points;
    const at = release ? { x: e.clientX, y: e.clientY } : g.filter.position(e.clientX, e.clientY);
    const doc = camera.toDoc(at.x, at.y);
    const sensed = e.pointerType === "pen" ? e.pressure : e.pressure || 0.5;
    const p = release ? (last.at(-5) ?? sensed) : sensed;
    const tx = release ? (last.at(-4) ?? e.tiltX) : e.tiltX;
    const ty = release ? (last.at(-3) ?? e.tiltY) : e.tiltY;
    const tw = release ? (last.at(-2) ?? e.twist) : e.twist;
    const t = Math.max(last.at(-1) ?? 0, e.timeStamp - g.started);
    for (const [i, live] of g.lives.entries()) {
      const q = apply(g.transforms[i]!, doc.x, doc.y);
      const point = canonicalPoint(q.x, q.y, p, tx, ty, tw, t);
      const pts = live.stroke.points;
      const n = pts.length - STRIDE;
      if (
        n >= 0 &&
        point[0] === pts[n] &&
        point[1] === pts[n + 1] &&
        (live.stroke.tool === "lasso-fill" ||
          (point[2] === pts[n + 2] && point[3] === pts[n + 3] && point[4] === pts[n + 4] && point[5] === pts[n + 5]))
      )
        continue;
      live.add(...point);
    }
  }

  function startDeposition(g: DrawGesture) {
    const start = performance.now();
    const origin = g.lives[0]!.stroke.points.at(-1) ?? 0;
    holdTimer = setInterval(() => {
      for (const live of g.lives) {
        const a = live.stroke.points,
          i = a.length - STRIDE;
        const t = origin + performance.now() - start;
        if (t - a[i + 6]! < 30) continue;
        live.add(...canonicalPoint(a[i]!, a[i + 1]!, a[i + 2]!, a[i + 3]!, a[i + 4]!, a[i + 5]!, t));
        live.build([]);
      }
      getRenderer()?.updateLive();
    }, 40);
  }

  function startDraw(e: PointerEvent, tool: Tool): DrawGesture | null {
    const renderer = getRenderer();
    const layer = activeLayer();
    if (!layer || !renderer) return null;
    const transforms = symmetryTransforms(o.symmetry.value);
    const lives = transforms.map(() => new LiveStroke(newStroke(tool, layer)));
    const g: DrawGesture = {
      kind: "draw",
      id: e.pointerId,
      layer: layer.id,
      transforms,
      lives,
      filter: new StrokeFilter(settings[tool].streamline),
      started: e.timeStamp,
    };
    addPoint(g, e);
    for (const live of lives) live.build([]);
    renderer.beginLive(layer.id, lives);
    if (tool === "spray" || tool === "airbrush") startDeposition(g);
    return g;
  }

  function moveDraw(g: DrawGesture, e: PointerEvent) {
    for (const point of actualReadings(e)) addPoint(g, point);
    // Present once per packet. Predictions can jump ahead when the hand reverses direction.
    for (const live of g.lives) live.build([]);
    getRenderer()?.updateLive();
  }

  async function resolvePaint(layer: Layer, run: () => Promise<Stroke[]>) {
    processing.value = true;
    try {
      const result = await run();
      processing.value = false;
      if (result.length) commit(layer.id, result);
    } catch (e) {
      o.notify(e instanceof Error ? e.message : "Could not sample this layer");
    } finally {
      processing.value = false;
    }
  }

  async function mergeDown(id: string) {
    const renderer = getRenderer();
    if (processing.value) return;
    const i = book.layers.value.findIndex((l) => l.id === id);
    const upper = book.layers.value[i],
      lower = book.layers.value[i - 1];
    if (!upper || !lower || !renderer) return;
    if (!rasterMerge(lower, upper)) {
      book.mergeDown(id);
      return;
    }
    processing.value = true;
    try {
      const merged = await renderer.mergeLayers(lower, upper, book.nextSeq());
      processing.value = false;
      book.mergeDown(id, merged);
    } catch (e) {
      o.notify(e instanceof Error ? e.message : "Could not merge these layers.");
    } finally {
      processing.value = false;
    }
  }

  function fillAt(point: Point) {
    const layer = activeLayer(),
      gpu = getRenderer();
    if (!layer || !gpu) return;
    const s = settings.bucket,
      stroke = newStroke("bucket", layer);
    void resolvePaint(layer, async () => {
      const contours = await gpu.bucket(point.x, point.y, {
        ...(s.currentLayer && { layer: layer.id }),
        tolerance: s.tolerance ?? 24,
        gap: s.gap ?? 0,
        expand: s.expand ?? 1,
      });
      if (!contours?.length) {
        o.notify("This area is open. Close its outline to fill it.");
        return [];
      }
      stroke.points = canonicalPoint(point.x, point.y, 1, 0, 0, 0, 0);
      stroke.contours = contours.map((ring) => ring.map(coordinate16));
      return [stroke];
    });
  }

  function startShape(e: PointerEvent): ShapeGesture | null {
    const renderer = getRenderer();
    const layer = activeLayer();
    if (!layer || !renderer) return null;
    const t = o.inkTool.value;
    const transforms = symmetryTransforms(o.symmetry.value);
    const lives = transforms.map(
      () =>
        new LiveShape({
          ...newStroke(t, layer),
          shape: true,
        }),
    );
    renderer.beginLive(layer.id, lives);
    return {
      kind: "shape",
      id: e.pointerId,
      layer: layer.id,
      start: { x: e.clientX, y: e.clientY },
      lives,
      transforms,
    };
  }

  function moveShape(g: ShapeGesture, e: PointerEvent) {
    const width = g.lives[0]!.stroke.width * camera.zoom.value;
    const path = shapePath(o.shape.value, g.start, { x: e.clientX, y: e.clientY }, e.shiftKey, 14 + width * 2.5);
    const doc = path.map((p) => camera.toDoc(p.x, p.y));
    for (const [i, live] of g.lives.entries()) {
      const points: number[] = [];
      for (const [k, p] of doc.entries()) {
        const q = apply(g.transforms[i]!, p.x, p.y);
        points.push(...canonicalPoint(q.x, q.y, SHAPE_PRESSURE, 0, 0, 0, k));
      }
      live.set(points);
    }
    getRenderer()?.updateLive();
  }

  function finish(g: PaintGesture, end: PointerEvent | null) {
    clearInterval(holdTimer);
    const gpu = getRenderer();
    try {
      if (g.kind === "draw" && end) addPoint(g, end, true);
      if (g.kind === "shape") {
        if (!end || Math.hypot(end.clientX - g.start.x, end.clientY - g.start.y) <= 3) return false;
        moveShape(g, end);
      }
      const strokes = g.lives
        .map((l) => l.stroke)
        .filter((s) => s.points.length >= STRIDE * (s.tool === "lasso-fill" ? 3 : g.kind === "shape" ? 2 : 1));
      const layer = book.layers.value.find((l) => l.id === g.layer && l.visible);
      if (!layer || !strokes.length || !gpu) return false;
      if (strokes[0]!.tool === "smudge") {
        void resolvePaint(layer, () => Promise.all(strokes.map((s) => gpu.smudge(s, layer.id))));
      } else commit(layer.id, strokes);
      gpu.setLayers(book.layers.value);
      return true;
    } finally {
      gpu?.endLive();
    }
  }

  return {
    startDraw,
    startShape,
    fillAt,
    mergeDown,
    finish,
    move(g: PaintGesture, e: PointerEvent) {
      if (g.kind === "draw") moveDraw(g, e);
      else moveShape(g, e);
    },
    cancel() {
      clearInterval(holdTimer);
      getRenderer()?.endLive();
    },
  };
}
