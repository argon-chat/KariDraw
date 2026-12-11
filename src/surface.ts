import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { INK, PAPER, rgb, type Layer, type Paper } from "./model";
import type { CanvasSize } from "./document/canvas";
import type { DrawMutation } from "./recording/events";
import { Renderer } from "./renderer";
import { cachedRaster } from "./platform/rasterImages";
import { createGuides } from "./surface/guides";
import { createPaint } from "./surface/paint";
import { preparePlayback } from "./surface/playbackGeometry";
import { createSurfaceInput } from "./surface/pointer";
import { createSelection } from "./surface/selection";
import type { SurfaceOptions } from "./surface/types";
import { createSurfaceView } from "./surface/view";

function rgbUnit(h: string) {
  const [r, g, b] = rgb(h);
  return [r / 255, g / 255, b / 255] as const;
}

/** Owns the canvas and connects document, camera, tool gestures and renderer for its lifetime. */
export function useSurface(o: SurfaceOptions) {
  const { book } = o;
  const error = ref("");
  const ready = ref(false);
  let renderer: Renderer | null = null;
  let closed = false;
  let playback = false;
  let previewSize: CanvasSize | null = null;
  let previewPaper = "";
  const getRenderer = () => renderer;
  const activeLayer = () => book.layers.value.find((l) => l.id === book.active.value && l.visible) ?? null;
  const displayedSize = () => (playback ? previewSize : book.canvasSize.value);
  const camera = createSurfaceView(getRenderer, () => book.layers.value, displayedSize);
  const selection = createSelection(book, camera, getRenderer, activeLayer, (patch, index) => {
    const planes = cachedRaster(patch);
    if (!planes) return true;
    if (planes.coverage) return (planes.coverage[index]! & 0xffffff) !== 0;
    const pixels = o.dark.value ? (planes.dark ?? planes.light) : planes.light;
    return pixels[index]! >>> 24 !== 0;
  });
  const paint = createPaint(o, camera, getRenderer, activeLayer);
  const guides = createGuides(o, camera, selection, getRenderer);
  const input = createSurfaceInput(o, camera, paint, selection, guides, getRenderer, () => playback);

  function setTheme(dark: boolean, paper: Paper) {
    const m = dark ? "dark" : "light";
    renderer?.setTheme(rgbUnit(PAPER[m]), rgbUnit(INK[m]), paper, dark ? 0.16 : 0.2);
  }
  function editorTheme() {
    if (!playback) setTheme(o.dark.value, o.paper.value);
  }

  watch(book.layers, (layers) => {
    if (playback) return;
    renderer?.setLayers(layers);
    if (!selection.valid(layers)) input.clearSelection();
  });
  watch(book.active, () => {
    if (selection.selection() || input.selectionGesture) input.clearSelection();
  });
  watch(o.mode, (m) => {
    if (m !== "select" && (selection.selection() || input.selectionGesture)) input.clearSelection();
    input.hover.value = null;
  });
  watch([o.dark, o.paper], editorTheme);
  watch(book.canvasSize, (size) => {
    if (!playback) renderer?.setCanvasSize(size);
  });
  let initialView = true;
  function fitInitialSheet() {
    if (!initialView || !book.ready.value || !camera.size.w) return;
    initialView = false;
    if (!playback && book.canvasSize.value) camera.fitContent(book.layers.value, 0);
  }
  watch(book.ready, fitInitialSheet, { flush: "sync" });
  watch(o.symmetry, () => renderer?.invalidateOverlay(), { deep: true });

  onMounted(async () => {
    const el = o.canvas.value;
    if (!el) return;
    // Recording recovery may restore a view while the GPU adapter is opening.
    camera.fit();
    fitInitialSheet();
    addEventListener("resize", camera.fit);
    addEventListener("blur", input.blur);
    try {
      const gpu = await Renderer.create(el);
      if (closed) {
        gpu.destroy();
        return;
      }
      renderer = gpu;
      gpu.overlay = () => guides.buildOverlay(input.selectionGesture, playback);
      camera.fit();
      gpu.setView(camera.view);
      gpu.setCanvasSize(displayedSize());
      editorTheme();
      gpu.setLayers(book.layers.value);
      ready.value = true;
    } catch (e) {
      if (!closed) error.value = e instanceof Error ? e.message : String(e);
    }
  });

  onBeforeUnmount(() => {
    closed = true;
    removeEventListener("resize", camera.fit);
    removeEventListener("blur", input.blur);
    input.reset(false);
    guides.dismiss(true);
    renderer?.destroy();
    renderer = null;
  });

  return {
    ready,
    error,
    zoom: camera.zoom,
    angle: camera.angle,
    drawing: input.drawing,
    panning: input.panning,
    space: input.space,
    effective: input.effective,
    temporary: input.temporary,
    cursor: input.cursor,
    handlers: input.handlers,
    selected: selection.selected,
    getView: () => ({ ...camera.view }),
    setView: camera.setView,
    toScreen: camera.toScreen,
    beginPlayback() {
      input.reset(false);
      input.clearSelection();
      guides.dismiss(true);
      playback = true;
      previewSize = null;
      previewPaper = "";
      renderer?.setCursor(0, 0, 0, false);
    },
    present(layers: readonly Layer[], dark: boolean, paper: Paper, canvasSize: CanvasSize | null = null) {
      previewSize = canvasSize;
      renderer?.setCanvasSize(canvasSize);
      const key = paper + dark;
      if (key !== previewPaper) {
        setTheme(dark, paper);
        previewPaper = key;
      }
      renderer?.setLayers(layers);
    },
    endPlayback() {
      playback = false;
      previewSize = null;
      renderer?.setCanvasSize(book.canvasSize.value);
      renderer?.setLayers(book.layers.value);
      editorTheme();
    },
    async mergeDown(id: string) {
      if (!playback && !input.drawing.value) await paint.mergeDown(id);
    },
    painting: () => input.drawing.value || book.documentBusy.value,
    enableInput: input.enableInput,
    onCancelDraft: input.onCancelDraft,
    async checkpoint(): Promise<Extract<DrawMutation, { kind: "stroke" }> | null> {
      const g = input.paintGesture;
      const gpu = renderer;
      if (!g || !gpu) return null;
      let strokes = g.lives.map((l) => l.stroke).filter((s) => s.points.length);
      if (strokes.some((s) => s.tool === "smudge"))
        strokes = await Promise.all(strokes.map((s) => gpu.smudge(s, g.layer, true)));
      return g === input.paintGesture && strokes.length ? { kind: "stroke", layer: g.layer, strokes } : null;
    },
    async rastersReady() {
      await renderer?.rastersReady();
    },
    preparePlayback,
    zoomBy: camera.zoomBy,
    zoomTo: camera.zoomTo,
    rotateBy: camera.rotateBy,
    resetRotation: camera.resetRotation,
    home: camera.home,
    fitContent: camera.fitContent,
    centreOn: camera.centreOn,
    setSpace: input.setSpace,
    setTemporary: input.setTemporary,
    exportPng: camera.exportPng,
    thumbnail: camera.thumbnail,
    viewport: camera.viewport,
    onView: camera.onView,
    centre: () => camera.toDoc(camera.size.w / 2, camera.size.h / 2),
    hasContent: () => camera.contentBounds() !== null,
    bounds: camera.contentBounds,
    exportBounds: camera.exportBounds,
    selection: selection.selection,
    clearSelection: input.clearSelection,
    selectAll: selection.selectAll,
    deleteSelection: selection.deleteSelection,
    copySelection: selection.copySelection,
    cutSelection: selection.cutSelection,
    paste: selection.paste,
    duplicateSelection: selection.duplicateSelection,
    nudge: selection.nudge,
    canPaste: selection.canPaste,
  };
}
