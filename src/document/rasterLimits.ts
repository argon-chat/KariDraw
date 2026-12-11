import type { Layer } from "../model";

/** A placed image occupies one straight RGBA8 plane in a GPU storage buffer. */
export const MAX_IMAGE_SIDE = 8192;
export const MAX_IMAGE_PIXELS = 4096 * 4096;
export const MAX_IMAGE_BYTES = 68 * 1024 * 1024;
export const MAX_PAINT_SIDE = 4096;
export const MAX_PAINT_PIXELS = 2_500_000;
export const MAX_PAINT_BYTES = 24 * 1024 * 1024;
export const MAX_PROJECT_RASTER_PIXELS = 32_000_000;

export function remainingRasterPixels(layers: readonly Layer[]) {
  let remaining = MAX_PROJECT_RASTER_PIXELS;
  for (const layer of layers)
    for (const { patch } of layer.strokes)
      if (patch) remaining -= patch.width * patch.height * (1 + Number(!!patch.darkPng) + Number(!!patch.coveragePng));
  return remaining;
}
