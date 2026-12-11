import { expect, test } from "bun:test";
import { canvasBounds, type CanvasSize } from "../src/document/canvas";
import type { Layer } from "../src/model";
import { renderTiles } from "../src/render/tiles";
import { createSurfaceView } from "../src/surface/view";

test("a fixed sheet exports its exact bounds even when blank or when ink falls beyond its edge", () => {
  let sheet: CanvasSize | null = { width: 321, height: 213 };
  let layers: Layer[] = [];
  const camera = createSurfaceView(
    () => null,
    () => layers,
    () => sheet,
  );
  const bounds = canvasBounds(sheet);
  expect(camera.exportBounds()).toEqual(bounds);
  layers = [
    {
      id: "ink",
      name: "Ink",
      visible: true,
      opacity: 1,
      strokes: [{ seq: 1, tool: "pen", color: "ink", width: 8, points: [400, 200, 1, 0, 0, 0, 0] }],
    },
  ];
  expect(camera.exportBounds()).toEqual(bounds);
  sheet = null;
  const drawn = camera.contentBounds()!;
  expect(camera.exportBounds()).toEqual({
    minX: drawn.minX - 32,
    minY: drawn.minY - 32,
    maxX: drawn.maxX + 32,
    maxY: drawn.maxY + 32,
  });
  layers = [];
  expect(camera.exportBounds()).toBeNull();
});

test("large RGBA exports use bounded tiles with continuous document coordinates and row placement", async () => {
  const bounds = { minX: -500.5, minY: -10.25, maxX: 524.5, maxY: 502.75 };
  const calls: number[][] = [];
  const image = await renderTiles(bounds, 2, async (left, top, w, h) => {
    calls.push([left, top, w, h]);
    return new Uint8ClampedArray(w * h * 4).fill(calls.length);
  });
  expect([image.w, image.h]).toEqual([2050, 1026]);
  expect(calls).toEqual([
    [-500.5, -10.25, 2048, 1024],
    [523.5, -10.25, 2, 1024],
    [-500.5, 501.75, 2048, 2],
    [523.5, 501.75, 2, 2],
  ]);
  const pixel = (x: number, y: number) => image.pixels[(image.w * y + x) * 4 + 3];
  expect([
    pixel(0, 0),
    pixel(2047, 1023),
    pixel(2048, 1023),
    pixel(2047, 1024),
    pixel(2048, 1024),
    pixel(2049, 1025),
  ]).toEqual([1, 1, 2, 3, 4, 4]);
});

test("a scale exceeding PNG limits is reported before rendering any pixels", async () => {
  let draws = 0;
  const draw = async () => {
    draws++;
    return new Uint8ClampedArray();
  };
  await expect(renderTiles(canvasBounds({ width: 8192, height: 8 }), 2, draw)).rejects.toThrow("16384 × 16 px");
  expect(draws).toBe(0);
});
