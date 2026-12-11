import type { Bounds } from "../geometry";
import { MAX_EXPORT } from "./types";

type DrawTile = (left: number, top: number, width: number, height: number) => Promise<Uint8ClampedArray>;

// Each tile has multisampled colour and depth, layer textures and sometimes blend buffers.
// A 1600 × 1200 sheet fits in one pass. Larger exports keep the same GPU working set.
const TILE_PIXELS = 2 * 1024 * 1024;
const TILE_SIDE = 2048;

export async function renderTiles(bounds: Bounds, scale: number, draw: DrawTile) {
  const dimension = (units: number) => {
    const value = units * scale;
    if (!Number.isFinite(value) || value <= 0) throw new Error("The requested image dimensions are invalid.");
    // Fractional viewport bounds can differ from an exact output pixel by a few floating-point ulps.
    return Math.max(1, Math.ceil(value - Number.EPSILON * value * 8));
  };
  const w = dimension(bounds.maxX - bounds.minX);
  const h = dimension(bounds.maxY - bounds.minY);
  if (w > MAX_EXPORT || h > MAX_EXPORT)
    throw new Error(
      `The requested image is ${w} × ${h} px. Choose a scale that fits within ${MAX_EXPORT} px per side.`,
    );

  const tileW = Math.min(w, TILE_SIDE);
  const tileH = Math.min(h, TILE_SIDE, Math.floor(TILE_PIXELS / tileW));
  if (tileW === w && tileH === h) return { pixels: await draw(bounds.minX, bounds.minY, w, h), w, h };
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += tileH) {
    const height = Math.min(tileH, h - y);
    for (let x = 0; x < w; x += tileW) {
      const width = Math.min(tileW, w - x);
      const tile = await draw(bounds.minX + x / scale, bounds.minY + y / scale, width, height);
      const stride = width * 4;
      for (let row = 0; row < height; row++)
        pixels.set(tile.subarray(row * stride, (row + 1) * stride), ((y + row) * w + x) * 4);
    }
  }
  return { pixels, w, h };
}
