import { expect, test } from "bun:test";
import { insidePolygon, type Bounds } from "../src/geometry";
import type { Layer, Stroke } from "../src/model";
import { sampleBucket } from "../src/render/bucketSampling";

const settings = { gap: 0, expand: 0, tolerance: 0 };
const layer = (strokes: Stroke[], id = "ink"): Layer => ({ id, name: id, strokes, visible: true, opacity: 1 });
const contour = (b: Bounds) => [b.minX, b.minY, b.maxX, b.minY, b.maxX, b.maxY, b.minX, b.maxY];
const paint = (b: Bounds, seq: number): Stroke => ({
  seq,
  tool: "bucket",
  color: "ink",
  width: 1,
  points: [b.minX, b.minY, 1, 0, 0, 0, 0],
  contours: [contour(b)],
});
const covered = (rings: number[][], x: number, y: number) =>
  rings.reduce((filled, ring) => insidePolygon(x, y, ring) !== filled, false);

function source(marks: Bounds[]) {
  const reads: Bounds[] = [];
  return {
    reads,
    layers: [layer(marks.map(paint))],
    async read(b: Bounds) {
      reads.push(b);
      const w = b.maxX - b.minX,
        h = b.maxY - b.minY;
      const pixels = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const px = b.minX + x + 0.5,
            py = b.minY + y + 0.5;
          if (marks.some((r) => px >= r.minX && px < r.maxX && py >= r.minY && py < r.maxY))
            pixels[(y * w + x) * 4 + 3] = 255;
        }
      return { w, h, pixels };
    },
  };
}

test("a uniform 8192 square sheet, including a previous bucket fill, needs no GPU sample", async () => {
  const size = { width: 8192, height: 8192 };
  const bounds = { minX: -4096, minY: -4096, maxX: 4096, maxY: 4096 };
  const rect = contour(bounds);
  const read = async (): Promise<never> => {
    throw new Error("Unmarked sheets must not be sampled");
  };
  const eraser: Stroke = { seq: 10, tool: "eraser", color: "ink", width: 90, points: [0, 0, 1, 0, 0, 0, 0] };
  const offSheet = paint({ minX: 5000, minY: -5, maxX: 5010, maxY: 5 }, 11);
  const under = layer([paint({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, 1)], "under");
  expect(await sampleBucket([], size, -4096, -4096, settings, read)).toEqual([rect]);
  expect(
    await sampleBucket([layer([eraser, offSheet]), under], size, 1, 2, { ...settings, layer: "ink" }, read),
  ).toEqual([rect]);
  expect(await sampleBucket([layer([paint(bounds, 2)])], size, 2, 1, settings, read)).toEqual([rect]);
  expect(await sampleBucket([], size, 4096, 2, settings, read)).toBeNull();
  expect(await sampleBucket([], size, 0, -4096.01, settings, read)).toBeNull();
  expect(await sampleBucket([], null, 2, 1, settings, read)).toBeNull();
});

test("odd canvas edges close the flood around a divider and retain the hole", async () => {
  const inputs = source([
    { minX: -0.5, minY: -3.5, maxX: 0.5, maxY: 3.5 },
    { minX: -3.5, minY: -1.5, maxX: -2.5, maxY: 0.5 },
  ]);
  const size = { width: 9, height: 7 };
  const left = await sampleBucket(inputs.layers, size, -4.49, -3.49, settings, inputs.read);
  expect(left?.length).toBe(2);
  for (let y = -3; y <= 3; y++)
    for (let x = -4; x <= 4; x++) expect(covered(left!, x, y)).toBe(x < 0 && !(x === -3 && (y === -1 || y === 0)));
  expect(covered(left!, -4.51, 0)).toBe(false);
  expect(covered(left!, -4.49, 0)).toBe(true);
  const right = await sampleBucket(inputs.layers, size, 4.49, 3.49, settings, inputs.read);
  expect(covered(right!, 4, 3)).toBe(true);
  expect(covered(right!, -4, 3)).toBe(false);
  expect(await sampleBucket(inputs.layers, null, -2, -2, settings, inputs.read)).toBeNull();
});

test("the unmarked margins of a large odd sheet extend its outer contour, retaining interior holes", async () => {
  const data = source([{ minX: -4.5, minY: -6.5, maxX: 7.5, maxY: 8.5 }]);
  const result = await sampleBucket(data.layers, { width: 8191, height: 7001 }, 4011.75, -3000.25, settings, data.read);
  expect(data.reads.length).toBe(1);
  const sample = data.reads[0]!;
  expect((sample.maxX - sample.minX) * (sample.maxY - sample.minY)).toBeLessThan(600);
  expect(result?.length).toBe(2);
  expect(covered(result!, -4095.49, 3500.49)).toBe(true);
  expect(covered(result!, 4095.49, -3500.49)).toBe(true);
  expect(covered(result!, 4095.51, 0)).toBe(false);
  expect(covered(result!, 7, 8)).toBe(false);
  expect(covered(result!, 8, 8)).toBe(true);
});

test("a flood continues past temporary sampling edges until it reaches the actual divider", async () => {
  const data = source([
    { minX: -300.5, minY: -2.5, maxX: -297.5, maxY: 2.5 },
    { minX: 40.5, minY: -10.5, maxX: 41.5, maxY: 10.5 },
  ]);
  const result = await sampleBucket(data.layers, { width: 701, height: 21 }, -350.49, 0, settings, data.read);
  expect(data.reads.length).toBeGreaterThan(1);
  expect(covered(result!, -350, 10)).toBe(true);
  expect(covered(result!, -299, 0)).toBe(false);
  expect(covered(result!, 40, -10)).toBe(true);
  expect(covered(result!, 42, -10)).toBe(false);
});
