import { computed, inject, onBeforeUnmount, provide, ref, shallowRef, type InjectionKey } from "vue";
import { appWindow } from "skathi:app";
import type { CanvasSize } from "../document/canvas";
import {
  defaultSettings,
  isColor,
  isTool,
  SHAPES,
  TOOL_INFO,
  type Mode,
  type Symmetry,
  type Tool,
  type ToolSettings,
} from "../model";
import type { DrawUi } from "../recording/events";
import { useRecordingSession } from "../recording/session";
import { useSketchbook } from "../sketchbook";
import { useSurface } from "../surface";
import { useEditorChrome } from "./chrome";
import { createExtensionRegistry, type BrushPreset } from "./extensions";
import { useImageExport } from "./imageExport";
import { useImageImport } from "./imageImport";
import { canonicalColor } from "./palette";
import { applyToolSettings, usePreferences } from "./preferences";
import { useShortcuts } from "./shortcuts";
import { useProjectFiles } from "./projectFiles";

function createEditor() {
  const book = useSketchbook();
  const prefs = usePreferences(book);
  const chrome = useEditorChrome();
  const extensions = createExtensionRegistry();
  const canvas = shallowRef<HTMLCanvasElement | null>(null);
  const { mode, inkTool, color, shape, paper, symmetry, lastSymmetry, settings } = prefs;
  const { dark, open, notify } = chrome;
  const surface = useSurface({
    canvas,
    book,
    mode,
    color,
    settings,
    inkTool,
    shape,
    dark,
    paper,
    symmetry,
    notify,
    onPick(value) {
      prefs.chooseColor(value);
      notify(`Picked ${value}`);
    },
    onPaintColor: prefs.remember,
  });
  const brushTool = computed<Tool>(() => {
    const active = surface.effective.value;
    return isTool(active) ? active : mode.value === "shape" ? inkTool.value : prefs.lastTool.value;
  });
  const session = useRecordingSession({
    book,
    surface,
    notify,
    dismiss: chrome.dismiss,
    ui: computed<DrawUi>(() => ({
      mode: mode.value,
      shape: shape.value,
      color: color.value,
      size: settings[brushTool.value].size,
      active: book.active.value,
      paper: paper.value,
      dark: dark.value,
      symmetry: symmetry.value && { ...symmetry.value },
    })),
    restore({ ui }) {
      if (ui.mode) prefs.selectMode(ui.mode);
      if (ui.shape) shape.value = ui.shape;
      if (isColor(ui.color)) color.value = canonicalColor(ui.color);
      if (ui.size && isTool(mode.value)) settings[mode.value].size = ui.size;
      if (ui.paper) paper.value = ui.paper;
      if (ui.dark !== undefined) appWindow.theme = ui.dark ? "dark" : "light";
      symmetry.value = ui.symmetry ?? null;
    },
  });
  const { player } = session;
  const showcase = computed(() => player.loaded.value && player.chrome.value === "editor");
  const controls = computed(() => {
    const replay = showcase.value ? player.editor.value : null;
    const ui = replay?.ui;
    const tool = replay?.tool ?? brushTool.value;
    return {
      mode: ui ? (ui.mode ?? tool) : surface.effective.value,
      shape: ui?.shape ?? shape.value,
      color: ui ? (isColor(ui.color) ? ui.color : "ink") : color.value,
      tool,
      size: ui?.size ?? settings[tool].size,
      opacity: ui ? 1 : settings[tool].opacity,
      symmetry: ui ? !!ui.symmetry : symmetry.value !== null,
    };
  });
  const images = useImageExport(book, surface, prefs, chrome);
  const projects = useProjectFiles(book, surface, paper, session, chrome);
  const sizingCanvas = ref(false);
  const canEditCanvas = () => projects.available.value && !sizingCanvas.value && !chrome.sheet.value;
  const imageImport = useImageImport(book, surface, chrome, canEditCanvas, session.checkImageCapacity);

  function openCanvasSize() {
    if (!canEditCanvas()) return;
    chrome.dismiss();
    sizingCanvas.value = true;
  }
  function applyCanvasSize(size: CanvasSize | null) {
    if (sizingCanvas.value && book.setCanvasSize(size)) surface.fitContent();
    sizingCanvas.value = false;
  }
  function dragOverFiles(event: DragEvent) {
    const data = event.dataTransfer;
    if (
      !data?.types.includes("Files") ||
      projects.dialog.value ||
      book.documentBusy.value ||
      sizingCanvas.value ||
      chrome.sheet.value
    )
      return;
    event.preventDefault();
    data.dropEffect = "copy";
  }
  function dropFile(event: DragEvent) {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (!files.length || projects.dialog.value || book.documentBusy.value || sizingCanvas.value || chrome.sheet.value)
      return;
    event.preventDefault();
    if (files.some((file) => file.name.toLowerCase().endsWith(".skev"))) {
      if (files.length === 1) session.drop(event);
      else notify("Open recordings one at a time, separately from images.");
    } else if (canEditCanvas()) void imageImport.drop(files);
  }

  function setMode(next: Mode) {
    if (next === "shape" && mode.value === "shape") {
      shape.value = SHAPES[(SHAPES.indexOf(shape.value) + 1) % SHAPES.length] ?? "rect";
    } else prefs.selectMode(next);
    if (open.value === "shape" || open.value === "brush") open.value = null;
  }
  function setSymmetry(next: Symmetry | null) {
    if (next && !symmetry.value) next = { ...next, ...surface.centre() };
    symmetry.value = next;
    if (next) lastSymmetry.value = next;
  }
  function centreSymmetry() {
    if (symmetry.value) setSymmetry({ ...symmetry.value, ...surface.centre() });
  }
  function selectionAction(action: "duplicate" | "copy" | "cut" | "delete" | "clear") {
    switch (action) {
      case "duplicate":
        return surface.duplicateSelection();
      case "copy":
        if (surface.copySelection()) notify("Copied the selection");
        return;
      case "cut":
        return surface.cutSelection();
      case "delete":
        return surface.deleteSelection();
      case "clear":
        return surface.clearSelection();
    }
  }
  function activateBrush(preset: BrushPreset) {
    setMode(preset.tool);
    if (preset.settings) applyToolSettings(preset.tool, settings[preset.tool], preset.settings);
    open.value = null;
  }
  const paintTools = ["bucket", "lasso-fill", "airbrush", "smudge", "spray"] as const;
  const mod = navigator.platform === "MacIntel" ? "⌘" : "Ctrl+";
  const dispose = extensions.register({
    id: "karidraw",
    brushes: paintTools.map((tool) => ({ id: tool, title: TOOL_INFO[tool].name, tool })),
    commands: [
      {
        id: "new-drawing",
        title: "New drawing",
        shortcut: mod + "N",
        enabled: () => projects.available.value,
        run: projects.newDrawing,
      },
      {
        id: "open-project",
        title: "Open drawing…",
        shortcut: mod + "O",
        enabled: () => projects.canOpen.value,
        run: projects.open,
      },
      {
        id: "import-image",
        title: "Import image…",
        shortcut: mod + "Shift+I",
        enabled: canEditCanvas,
        run: imageImport.choose,
      },
      {
        id: "canvas-size",
        title: "Canvas size…",
        shortcut: mod + "Alt+C",
        enabled: canEditCanvas,
        run: openCanvasSize,
      },
      {
        id: "save-project",
        title: "Save",
        shortcut: mod + "S",
        enabled: () => projects.available.value,
        run: () => projects.save(),
      },
      {
        id: "save-project-as",
        title: "Save as…",
        shortcut: mod + "Shift+S",
        enabled: () => projects.available.value,
        run: () => projects.save(true),
      },
      { id: "load-sample", title: "Load sample", enabled: () => projects.available.value, run: projects.loadSample },
    ],
  });
  onBeforeUnmount(dispose);
  Object.assign(window, { __draw: { open: session.open, play: player.play, seek: player.seek, pause: player.pause } });
  return {
    book,
    surface,
    canvas,
    prefs,
    chrome,
    extensions,
    session,
    showcase,
    controls,
    images,
    imageImport,
    sizingCanvas,
    openCanvasSize,
    applyCanvasSize,
    dragOverFiles,
    dropFile,
    projects,
    brushTool,
    setMode,
    setSymmetry,
    centreSymmetry,
    selectionAction,
    activateBrush,
    changeSettings: (partial: Partial<ToolSettings>) =>
      applyToolSettings(brushTool.value, settings[brushTool.value], partial),
    resetSettings: () => Object.assign(settings[brushTool.value], defaultSettings()[brushTool.value]),
  };
}

export type Editor = ReturnType<typeof createEditor>;
const editorKey: InjectionKey<Editor> = Symbol("KariDraw editor");
export function provideEditor() {
  const editor = createEditor();
  provide(editorKey, editor);
  useShortcuts(editor);
  return editor;
}
export function useEditor(): Editor {
  const editor = inject(editorKey);
  if (!editor) throw new Error("An editor component must be mounted inside KariDraw.");
  return editor;
}
