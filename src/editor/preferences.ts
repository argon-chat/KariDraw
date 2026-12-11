import { computed, reactive, ref, watch } from "vue";
import { canvasExportScale } from "../document/canvas";
import {
  defaultSettings,
  isColor,
  isInk,
  isMode,
  isTool,
  PAPERS,
  SHAPES,
  TOOL_INFO,
  TOOLS,
  type Color,
  type Ink,
  type Mode,
  type Paper,
  type Shape,
  type Symmetry,
  type Tool,
  type ToolSettings,
} from "../model";
import type { useSketchbook } from "../sketchbook";
import { canonicalColor, recentColors } from "./palette";

export type ExportFormat = "png" | "transparent" | "svg";
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object";
const between = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && v >= lo && v <= hi;

function symmetryOf(v: unknown): Symmetry | null {
  if (!record(v) || typeof v.mirror !== "boolean" || !between(v.segments, 1, 12)) return null;
  if (typeof v.x !== "number" || typeof v.y !== "number" || !Number.isFinite(v.x + v.y)) return null;
  return { mirror: v.mirror, segments: Math.round(v.segments), x: v.x, y: v.y };
}

function initialPaper(): Paper {
  try {
    const grid = localStorage.getItem("draw.grid");
    return grid && grid !== "0" ? "dots" : "plain";
  } catch {
    return "plain";
  }
}

export function applyToolSettings(tool: Tool, target: ToolSettings, values: unknown) {
  if (!record(values)) return;
  const info = TOOL_INFO[tool];
  if (between(values.size, info.min, info.max)) target.size = values.size;
  if (between(values.opacity, 0.05, 1)) target.opacity = values.opacity;
  if (between(values.streamline, 0, 1)) target.streamline = values.streamline;
  for (const key of ["hardness", "density", "scatter"] as const) {
    if (between(values[key], 0, 1)) target[key] = values[key];
  }
  if (tool === "bucket") {
    if (between(values.tolerance, 0, 255)) target.tolerance = values.tolerance;
    if (between(values.gap, 0, 12)) target.gap = values.gap;
    if (between(values.expand, 0, 2)) target.expand = values.expand;
    if (typeof values.currentLayer === "boolean") target.currentLayer = values.currentLayer;
  }
}

export function usePreferences(
  book: Pick<ReturnType<typeof useSketchbook>, "ready" | "prefs" | "savePrefs" | "canvasSize">,
) {
  const mode = ref<Mode>("pen");
  const lastTool = ref<Tool>("pen");
  const inkTool = ref<Ink>("pen");
  const color = ref<Color>("ink");
  const recents = ref<Color[]>([]);
  const settings = reactive(defaultSettings());
  const shape = ref<Shape>("rect");
  const paper = ref<Paper>(initialPaper());
  const symmetry = ref<Symmetry | null>(null);
  const lastSymmetry = ref<Symmetry>({ mirror: true, segments: 1, x: 0, y: 0 });
  const exportFormat = ref<ExportFormat>("png");
  const exportScale = ref(1);
  const effectiveExportScale = computed(() => canvasExportScale(book.canvasSize.value, exportScale.value));
  const exportPattern = ref(false);
  const navigatorOn = ref(false);

  function selectMode(next: Mode) {
    mode.value = next;
    if (isTool(next)) lastTool.value = next;
    if (isInk(next)) inkTool.value = next;
  }

  function remember(value: Color) {
    const next = canonicalColor(value);
    if (recents.value[0] !== next) recents.value = recentColors([next, ...recents.value]);
  }

  function chooseColor(value: Color) {
    color.value = canonicalColor(value);
    remember(value);
    if (mode.value === "eraser" || mode.value === "eyedropper") selectMode(inkTool.value);
  }

  function restore(p: unknown) {
    if (!record(p) || p.version !== 1) return;
    if (record(p.settings)) for (const t of TOOLS) applyToolSettings(t, settings[t], p.settings[t]);
    if (isColor(p.color)) color.value = canonicalColor(p.color);
    if (Array.isArray(p.recents)) recents.value = recentColors(p.recents);
    const savedShape = SHAPES.find((s) => s === p.shape);
    const savedPaper = PAPERS.find((s) => s === p.paper);
    if (savedShape) shape.value = savedShape;
    if (savedPaper) paper.value = savedPaper;
    symmetry.value = symmetryOf(p.symmetry);
    lastSymmetry.value = symmetryOf(p.lastSymmetry) ?? lastSymmetry.value;
    if (p.format === "png" || p.format === "transparent" || p.format === "svg") exportFormat.value = p.format;
    if (p.scale === 1 || p.scale === 2 || p.scale === 4) exportScale.value = p.scale;
    if (typeof p.pattern === "boolean") exportPattern.value = p.pattern;
    if (typeof p.navigator === "boolean") navigatorOn.value = p.navigator;
    if (isTool(p.lastTool)) lastTool.value = p.lastTool;
    if (isInk(p.inkTool)) inkTool.value = p.inkTool;
    if (isMode(p.mode)) selectMode(p.mode);
  }

  const snapshot = computed(() => ({
    version: 1,
    settings: Object.fromEntries(TOOLS.map((t) => [t, { ...settings[t] }])),
    mode: mode.value,
    lastTool: lastTool.value,
    inkTool: inkTool.value,
    color: color.value,
    recents: [...recents.value],
    shape: shape.value,
    paper: paper.value,
    symmetry: symmetry.value && { ...symmetry.value },
    lastSymmetry: { ...lastSymmetry.value },
    format: exportFormat.value,
    scale: exportScale.value,
    pattern: exportPattern.value,
    navigator: navigatorOn.value,
  }));
  let loaded = false;
  watch(
    book.ready,
    (ready) => {
      if (!ready || loaded) return;
      restore(book.prefs());
      loaded = true;
    },
    { immediate: true },
  );
  watch(snapshot, (value) => {
    if (loaded) book.savePrefs(value);
  });

  return {
    mode,
    lastTool,
    inkTool,
    color,
    recents,
    settings,
    shape,
    paper,
    symmetry,
    lastSymmetry,
    exportFormat,
    exportScale,
    effectiveExportScale,
    exportPattern,
    navigatorOn,
    selectMode,
    chooseColor,
    remember,
  };
}
