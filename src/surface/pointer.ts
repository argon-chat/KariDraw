import { computed, ref } from "vue";
import { insideCanvas } from "../document/canvas";
import type { Point } from "../geometry";
import { isTool, type Mode } from "../model";
import type { createGuides } from "./guides";
import type { createPaint, PaintGesture } from "./paint";
import type { SelectionGesture, SelectionTool } from "./selection";
import { CURSORS, type Handle } from "./selectionFrame";
import type { GetRenderer, SurfaceOptions } from "./types";
import type { SurfaceView } from "./view";

type Gesture =
  | PaintGesture
  | SelectionGesture
  | { kind: "pan"; id: number; x: number; y: number }
  | {
      kind: "pinch";
      first: Point;
      second: Point;
      distance: number;
      angle: number;
      zoom: number;
      viewAngle: number;
      doc: Point;
    }
  | { kind: "bucket"; id: number; point: Point }
  | { kind: "pick"; id: number };

function penSeenBefore() {
  try {
    return localStorage.getItem("draw.pen") === "1";
  } catch {
    return false;
  }
}

export function createSurfaceInput(
  o: SurfaceOptions,
  camera: SurfaceView,
  paint: ReturnType<typeof createPaint>,
  selection: SelectionTool,
  guides: ReturnType<typeof createGuides>,
  getRenderer: GetRenderer,
  playing: () => boolean,
) {
  let gesture: Gesture | null = null;
  let inputsEnabled = true;
  let onCancelDraft: (() => void) | undefined;
  let penSeen = penSeenBefore();
  let penInRange = false;
  let lastPen = -Infinity;
  const touches = new Map<number, Point>();
  const temporary = ref<Mode | null>(null);
  const space = ref(false);
  const drawing = ref(false);
  const panning = ref(false);
  const hover = ref<Handle | null>(null);
  const effective = computed<Mode>(() => (space.value ? "hand" : (temporary.value ?? o.mode.value)));
  const cursor = computed(() => {
    if (panning.value) return "grabbing";
    if (effective.value === "hand") return "grab";
    if (effective.value === "select") return hover.value ? CURSORS[hover.value] : "default";
    return "crosshair";
  });

  function ring(e: PointerEvent, on = true) {
    const tool = effective.value;
    const show = on && isTool(tool) && e.pointerType !== "touch" && !panning.value;
    const r = isTool(tool) ? Math.max(2, (o.settings[tool].size / 2) * camera.zoom.value) : 0;
    getRenderer()?.setCursor(e.clientX, e.clientY, r, show);
  }

  function startPan(id: number, x: number, y: number) {
    gesture = { kind: "pan", id, x, y };
    panning.value = true;
    getRenderer()?.setCursor(0, 0, 0, false);
  }
  function pan(g: Extract<Gesture, { kind: "pan" }>, e: PointerEvent) {
    const view = camera.view;
    camera.setView({ ...view, x: view.x + e.clientX - g.x, y: view.y + e.clientY - g.y });
    g.x = e.clientX;
    g.y = e.clientY;
  }
  function pinchState(a: Point, b: Point) {
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      angle: Math.atan2(b.y - a.y, b.x - a.x),
    };
  }

  // An interruption may not carry a position (e.g. window deactivation). Keep just the
  // confirmed ink. A deliberate mode transition such as a touch-to-pinch discards its draft.
  function finish(end: PointerEvent | null, keepInk: boolean) {
    const g = gesture;
    gesture = null;
    drawing.value = false;
    panning.value = false;
    if (temporary.value === "eraser") temporary.value = null;
    if (!g) return;
    switch (g.kind) {
      case "draw":
      case "shape":
        if (end || (keepInk && g.kind === "draw")) {
          if (!paint.finish(g, end)) onCancelDraft?.();
        } else {
          paint.cancel();
          onCancelDraft?.();
        }
        break;
      case "lasso":
      case "transform":
        if (end) selection.finish(g, end);
        else selection.cancel(g);
        break;
      case "bucket":
        if (end) paint.fillAt(g.point);
        break;
      case "pick":
        if (end) guides.commitPick(end.clientX, end.clientY);
        else guides.dismiss(true);
        break;
      case "pan":
        if (end) pan(g, end);
        break;
    }
  }

  function reset(keepInk: boolean) {
    const ids = new Set(touches.keys());
    if (gesture && "id" in gesture) ids.add(gesture.id);
    touches.clear();
    finish(null, keepInk);
    for (const id of ids) if (o.canvas.value?.hasPointerCapture(id)) o.canvas.value.releasePointerCapture(id);
    hover.value = null;
  }

  function press(e: PointerEvent) {
    const m = effective.value;
    const sheet = o.book.canvasSize.value;
    const point = camera.toDoc(e.clientX, e.clientY);
    if (sheet && m !== "hand" && m !== "select" && !insideCanvas(sheet, point.x, point.y)) return;
    if (m === "hand") startPan(e.pointerId, e.clientX, e.clientY);
    else if (m === "bucket") gesture = { kind: "bucket", id: e.pointerId, point };
    else if (m === "select") gesture = selection.press(e);
    else if (m === "shape") gesture = paint.startShape(e);
    else if (m === "eyedropper") {
      gesture = { kind: "pick", id: e.pointerId };
      guides.requestPick(e.clientX, e.clientY);
    } else gesture = paint.startDraw(e, m);
    drawing.value = gesture?.kind === "draw" || gesture?.kind === "shape";
  }

  function down(e: PointerEvent) {
    if (!inputsEnabled || playing() || o.book.documentBusy.value || !o.book.ready.value || !getRenderer()) return;
    const pen = e.pointerType === "pen";
    if (pen) {
      lastPen = performance.now();
      penInRange = true;
      if (!penSeen) {
        penSeen = true;
        try {
          localStorage.setItem("draw.pen", "1");
        } catch {}
      }
      if (touches.size) reset(false);
    }
    if (e.pointerType === "touch") {
      if (
        penInRange ||
        performance.now() - lastPen < 600 ||
        touches.has(e.pointerId) ||
        touches.size >= 2 ||
        (gesture && !touches.size)
      )
        return;
      e.preventDefault();
      const first = touches.values().next().value;
      const point = { x: e.clientX, y: e.clientY };
      touches.set(e.pointerId, point);
      o.canvas.value?.setPointerCapture(e.pointerId);
      if (first) {
        finish(null, false);
        const { x, y, distance, angle } = pinchState(first, point);
        const view = camera.view;
        gesture = {
          kind: "pinch",
          first,
          second: point,
          distance,
          angle,
          zoom: view.zoom,
          viewAngle: view.angle,
          doc: camera.toDoc(x, y),
        };
        panning.value = true;
      } else if (penSeen) startPan(e.pointerId, e.clientX, e.clientY);
      else press(e);
      return;
    }
    // A fresh tip-down can be the first event following a missing native release.
    // Seal the old stroke before accepting its new origin, even without an intervening hover.
    if (pen && e.button === 0 && e.buttons === 1 && gesture?.kind === "draw" && gesture.id === e.pointerId) {
      finish(null, true);
      if (o.book.documentBusy.value) return;
    }
    if (gesture || !(pen ? [0, 1, 2, 5].includes(e.button) : e.button === 0 || e.button === 1)) return;
    e.preventDefault();
    if (e.button === 1) startPan(e.pointerId, e.clientX, e.clientY);
    else {
      if (pen && effective.value !== "hand" && (e.button === 5 || e.button === 2 || e.buttons & (32 | 2)))
        temporary.value = "eraser";
      press(e);
      if (!gesture && temporary.value === "eraser") temporary.value = null;
    }
    if (gesture) o.canvas.value?.setPointerCapture(e.pointerId);
    ring(e);
  }

  function move(e: PointerEvent) {
    if (playing()) return;
    if (e.pointerType === "pen") {
      lastPen = performance.now();
      penInRange = true;
    }
    const g = gesture;
    if (e.pointerType === "touch") {
      const contact = touches.get(e.pointerId);
      if (!contact) return;
      contact.x = e.clientX;
      contact.y = e.clientY;
      if (g?.kind === "pinch") {
        const { x, y, distance, angle } = pinchState(g.first, g.second);
        const zoom = camera.clampZoom((g.zoom * distance) / g.distance);
        const turn = g.viewAngle + angle - g.angle;
        const snap = Math.round(turn / (Math.PI / 2)) * (Math.PI / 2);
        camera.setView(camera.placed(g.doc, { x, y }, zoom, Math.abs(turn - snap) < 0.06 ? snap : turn));
        return;
      }
    }
    if (g && (g.kind === "pinch" || g.id !== e.pointerId)) return;
    switch (g?.kind) {
      case "pan":
        return pan(g, e);
      case "draw":
      case "shape":
        if (e.pointerType === "pen" && e.buttons === 0 && e.pressure === 0) finish(null, true);
        else paint.move(g, e);
        break;
      case "lasso":
      case "transform":
        return selection.move(g, e);
      case "pick":
        return guides.requestPick(e.clientX, e.clientY);
      default:
        hover.value = effective.value === "select" ? selection.handleAt(e.clientX, e.clientY) : null;
        if (effective.value === "eyedropper" && e.pointerType !== "touch") guides.requestPick(e.clientX, e.clientY);
        else guides.dismiss();
    }
    ring(e);
  }

  function up(e: PointerEvent) {
    if (e.pointerType === "pen") lastPen = performance.now();
    if (e.pointerType === "touch") {
      if (!touches.delete(e.pointerId)) return;
      if (gesture?.kind === "pinch") {
        const remaining = touches.entries().next().value;
        if (remaining) startPan(remaining[0], remaining[1].x, remaining[1].y);
        else finish(null, false);
        return;
      }
    }
    if (!gesture || gesture.kind === "pinch" || gesture.id !== e.pointerId) return;
    const cancelled = e.type === "pointercancel" || e.type === "lostpointercapture";
    finish(cancelled ? null : e, e.pointerType !== "touch");
  }

  function leave(e: PointerEvent) {
    if (e.pointerType === "pen") penInRange = false;
    if (!gesture) {
      ring(e, false);
      guides.dismiss();
    }
  }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    if (playing() || (gesture && gesture.kind !== "pan")) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? camera.size.h : 1;
    const dx = e.deltaX * unit,
      dy = e.deltaY * unit,
      view = camera.view;
    if (e.ctrlKey || e.metaKey) camera.zoomAt(e.clientX, e.clientY, Math.exp(-dy * 0.0025));
    else if (e.shiftKey && !dx) camera.setView({ ...view, x: view.x - dy });
    else camera.setView({ ...view, x: view.x - dx, y: view.y - dy });
  }

  return {
    effective,
    space,
    temporary,
    drawing,
    panning,
    cursor,
    hover,
    reset,
    handlers: { down, move, up, lostCapture: up, leave, wheel },
    get paintGesture() {
      return gesture?.kind === "draw" || gesture?.kind === "shape" ? gesture : null;
    },
    get selectionGesture() {
      return gesture?.kind === "lasso" || gesture?.kind === "transform" ? gesture : null;
    },
    clearSelection() {
      if (gesture?.kind === "lasso" || gesture?.kind === "transform") reset(false);
      selection.clearSelection();
    },
    blur() {
      reset(!touches.size);
      penInRange = false;
      space.value = false;
      temporary.value = null;
      guides.dismiss(true);
    },
    enableInput(enabled: boolean) {
      if (!enabled) reset(false);
      inputsEnabled = enabled;
    },
    onCancelDraft(fn: () => void) {
      onCancelDraft = fn;
    },
    setSpace(held: boolean) {
      space.value = held;
      hover.value = null;
      if (held) getRenderer()?.setCursor(0, 0, 0, false);
    },
    setTemporary(m: Mode | null) {
      if (drawing.value) return;
      temporary.value = m;
      if (m !== "eyedropper") guides.dismiss();
    },
  };
}
