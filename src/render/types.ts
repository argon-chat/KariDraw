import type { Layer } from "../model";

export const SAMPLES = 4;
export const LAYER_FORMAT: GPUTextureFormat = "rgba8unorm";
export const DEPTH_FORMAT: GPUTextureFormat = "depth24plus-stencil8";
export type CanvasFormat = ReturnType<GPU["getPreferredCanvasFormat"]>;
export { MAX_CANVAS_SIDE as MAX_EXPORT } from "../document/canvas";
export const GPU_CACHE_BYTES = 192 * 1024 * 1024;
export const LAYER_CACHE_BYTES = 64 * 1024 * 1024;
export const PAGE_VERTICES = 131070;
export class DrawingCommands {
  current: GPUCommandEncoder;
  constructor(private device: GPUDevice) {
    this.current = device.createCommandEncoder();
  }
  submit() {
    this.device.queue.submit([this.current.finish()]);
    this.current = this.device.createCommandEncoder();
  }
}

export interface View {
  zoom: number;
  /** Radians, clockwise on screen. */
  angle: number;
  x: number;
  y: number;
}

export interface Render {
  /** Paints the paper colour under the drawing; without it the image is transparent. */
  background: boolean;
  /** Paints the paper's dots or lines. */
  pattern: boolean;
  /** Show the pasteboard around a fixed sheet at this display pixel ratio (navigator or eyedropper). */
  pasteboardDpr?: number;
  layer?: string;
  rawLayer?: boolean;
  pair?: readonly [Layer, Layer];
  theme?: "light" | "dark";
}
