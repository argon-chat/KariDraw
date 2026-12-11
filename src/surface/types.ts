import type { Ref } from "vue";
import type { Color, Ink, Mode, Paper, Shape, Symmetry, Tool, ToolSettings } from "../model";
import type { Renderer } from "../renderer";
import type { createDrawing } from "../document/drawing";

export type SurfaceDocument = Pick<
  ReturnType<typeof createDrawing>,
  | "layers"
  | "active"
  | "canvasSize"
  | "ready"
  | "documentBusy"
  | "edit"
  | "nextSeq"
  | "addStrokes"
  | "revision"
  | "mergeDown"
>;
export type GetRenderer = () => Renderer | null;

export interface SurfaceOptions {
  canvas: Ref<HTMLCanvasElement | null>;
  book: SurfaceDocument;
  mode: Ref<Mode>;
  color: Ref<Color>;
  settings: Record<Tool, ToolSettings>;
  inkTool: Ref<Ink>;
  shape: Ref<Shape>;
  dark: Ref<boolean>;
  paper: Ref<Paper>;
  symmetry: Ref<Symmetry | null>;
  notify: (message: string) => void;
  onPick: (color: Color) => void;
  onPaintColor?: (color: Color) => void;
}
