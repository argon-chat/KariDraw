import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { decodeProject, encodeProject, type DrawingProject } from "../src/document/projectFile";
import { type Layer, type Stroke } from "../src/model";
import { crc32, joinBytes, transform, Writer } from "../src/recording/codec/binary";
import { fixtureStrokes, pixelPng } from "./fixtureV2";

const line = (seq: number): Stroke => ({
  seq,
  tool: "pen",
  color: "ink",
  width: 3,
  points: [1, 2, 1, 0, 0, 0, 0],
});
const layer = (id: string, strokes: readonly Stroke[] = []): Layer => ({
  id,
  name: "草稿",
  visible: true,
  opacity: 1,
  strokes,
});
const drawing = (...strokes: Stroke[]): DrawingProject => ({
  layers: [layer("ink", strokes)],
  active: "ink",
  paper: "plain",
});

test("the published KARI v1 fixture opens as its independently specified drawing", async () => {
  const file = new URL("./fixtures/drawing-v1.kari", import.meta.url);
  const expected: DrawingProject = {
    paper: "lines",
    active: "ink/A",
    layers: [
      {
        id: "ink/A",
        name: "Cobalt",
        visible: true,
        opacity: 0.75,
        blendMode: "multiply",
        alphaLocked: false,
        strokes: [
          {
            seq: 27,
            tool: "brush",
            color: "#3a6be0",
            width: 9.5,
            opacity: 0.625,
            bristle: true,
            alphaLocked: true,
            points: [1.25, -2, 1, 0, 0, 0, 40, 4, -1, 1, 0, 0, 0, 45, 8, 1.5, 1, 0, 0, 0, 80],
          },
        ],
      },
    ],
  };
  expect(await decodeProject(readFileSync(file))).toEqual(expected);
});

test("KARI restores every tool, raster plane, stack setting and user layer ID across 61 layers", async () => {
  const layers = Array.from({ length: 61 }, (_, i) => layer(i === 0 ? "__proto__" : "paint / " + i));
  layers[3] = {
    ...layer("layer-64", fixtureStrokes),
    name: "構造 / ink",
    opacity: 0.737,
    visible: false,
    alphaLocked: true,
    clipping: false,
    blendMode: "color-burn",
  };
  layers[2] = {
    ...layer("layer-2", [
      {
        ...line(995),
        tool: "brush",
        bristle: true,
        scope: [],
        alphaLocked: false,
        color: "#ff941a",
        opacity: 0.37,
        hardness: 0.1234,
        shape: false,
      },
    ]),
    blendMode: "normal",
  };
  const input: DrawingProject = { layers, active: layers[59]!.id, paper: "squares" };
  const bytes = await encodeProject(input);
  expect(Array.from(bytes.subarray(0, 4))).toEqual([75, 65, 82, 73]);
  // Delimited/network views may have a nonzero byteOffset.
  const padded = new Uint8Array(bytes.length + 8);
  padded.set(bytes, 4);
  const output = await decodeProject(padded.subarray(4, -4));
  expect(output).toEqual(input);
  expect(await decodeProject(await encodeProject(output))).toEqual(input);
});

test("a single long stroke keeps timing, exact coordinates, width and sub-grid input through block boundaries", async () => {
  const points: number[] = [];
  for (let i = 0; i < 66_001; i++) {
    const raw = i >= 8192 && i < 16_384;
    points.push(
      raw ? i + 0.017323 : i / 16,
      -i / 16,
      raw ? 0.37 : (i % 4096) / 4095,
      raw ? 1.21 : 18,
      -57,
      300,
      123 + i * 4 + (raw ? 0.125 : 0),
    );
  }
  const s: Stroke = { ...line(182), tool: "brush", width: Math.PI, points };
  const result = await decodeProject(await encodeProject(drawing(s)));
  const stroke = result.layers[0]!.strokes[0]!;
  expect(stroke.bristle).toBeUndefined();
  expect(stroke.seed).toBeUndefined();
  expect(stroke.width).toBe(Math.PI);
  expect(stroke.points.length).toBe(points.length);
  expect(stroke.points.every((v, i) => v === points[i])).toBe(true);
});

test("empty new documents can be reopened and container signature, version, truncation and damage are rejected", async () => {
  const bytes = await encodeProject(drawing());
  expect(await decodeProject(bytes)).toEqual(drawing());
  for (const n of [0, 7, 18, bytes.length - 1]) await expect(decodeProject(bytes.subarray(0, n))).rejects.toThrow();
  await expect(decodeProject(joinBytes([bytes, Uint8Array.of(0)]))).rejects.toThrow("length");
  const changed = bytes.slice();
  changed[0] = 83;
  await expect(decodeProject(changed)).rejects.toThrow("signature");
  changed.set(bytes);
  changed[8] = 3;
  await expect(decodeProject(changed)).rejects.toThrow("version 3");
  changed.set(bytes);
  changed[changed.length - 1] ^= 16;
  await expect(decodeProject(changed)).rejects.toThrow("checksum");
  changed.set(bytes);
  new DataView(changed.buffer).setUint32(10, 0xffffffff, true);
  await expect(decodeProject(changed)).rejects.toThrow("length");
  new DataView(changed.buffer).setUint32(10, 1, true);
  await expect(decodeProject(changed)).rejects.toThrow("compressed");
});

// Keep the envelope valid while modifying an inner field, as another encoder could do.
async function replaceBytes(file: Uint8Array, from: Uint8Array, to: Uint8Array) {
  const header = file.slice(0, 22);
  const before = Buffer.from(await transform(file.subarray(header.length), true));
  const at = before.indexOf(from);
  expect(at).toBeGreaterThanOrEqual(0);
  const changed = joinBytes([before.subarray(0, at), to, before.subarray(at + from.length)]);
  const packed = await transform(changed, false);
  const fields = new DataView(header.buffer);
  fields.setUint32(10, changed.length, true);
  fields.setUint32(14, packed.length, true);
  fields.setUint32(18, crc32(packed), true);
  return joinBytes([header, packed]);
}
function integer(n: number) {
  const w = new Writer();
  w.uint(n);
  return w.result();
}

test("active layer, layer IDs and stroke IDs are checked on both save and open", async () => {
  const first = 913_421,
    second = 891_255;
  const project = {
    layers: [layer("x-1", [line(first)]), layer("x-2", [line(second)])],
    active: "x-1",
    paper: "lines",
  } as const;
  await expect(encodeProject({ ...project, active: "lost" })).rejects.toThrow("active layer");
  await expect(encodeProject({ ...project, layers: [layer("x-1"), layer("x-1")] })).rejects.toThrow("duplicate layer");
  await expect(encodeProject(drawing(line(first), line(first)))).rejects.toThrow("duplicate stroke");
  await expect(encodeProject(drawing(line(first), line(second)))).rejects.toThrow("increase within a layer");
  const file = await encodeProject(project);
  await expect(decodeProject(await replaceBytes(file, integer(second), integer(first)))).rejects.toThrow(
    "duplicate stroke",
  );
  await expect(decodeProject(await replaceBytes(file, Buffer.from("x-2"), Buffer.from("x-1")))).rejects.toThrow(
    "duplicate layer",
  );
  await expect(decodeProject(await replaceBytes(file, Buffer.from("x-1"), Buffer.from("x-3")))).rejects.toThrow(
    "active layer",
  );
  const ordered = await encodeProject(drawing(line(second), line(first)));
  await expect(decodeProject(await replaceBytes(ordered, integer(second), integer(first + 1)))).rejects.toThrow(
    "increase within a layer",
  );
});

test("KARI v2 stores bounded and unbounded canvases and validates dimensions independently of the payload checksum", async () => {
  const project = drawing(line(3));
  for (const canvasSize of [null, { width: 1, height: 8192 }, { width: 6123, height: 4567 }]) {
    const bytes = await encodeProject({ ...project, canvasSize });
    expect(new DataView(bytes.buffer).getUint16(8, true)).toBe(2);
    expect(await decodeProject(bytes)).toEqual({ ...project, canvasSize });
  }
  const legacy = await decodeProject(readFileSync(new URL("./fixtures/drawing-v1.kari", import.meta.url)));
  expect(legacy.canvasSize ?? null).toBeNull();
  const fixed = await encodeProject({ ...project, canvasSize: { width: 6123, height: 4567 } });
  await expect(decodeProject(await replaceBytes(fixed, integer(4567), integer(0)))).rejects.toThrow("canvas height");
  await expect(decodeProject(await replaceBytes(fixed, integer(6123), integer(8193)))).rejects.toThrow("limit");
  for (const height of [0, -1, 0.5, 8193, NaN, Infinity])
    await expect(encodeProject({ ...project, canvasSize: { width: 200, height } })).rejects.toThrow("canvas size");
});

test("PNG data is verified independently of the project checksum, and expanded point counts are bounded", async () => {
  const image = fixtureStrokes.find((stroke) => stroke.patch)!;
  const file = await encodeProject(drawing(image));
  const broken = pixelPng.slice();
  broken[46] ^= 4;
  await expect(decodeProject(await replaceBytes(file, pixelPng, broken))).rejects.toThrow("PNG");
  await expect(encodeProject(drawing({ ...image, patch: { ...image.patch!, png: broken } }))).rejects.toThrow("PNG");
  const pointCount = 127;
  const values = Array.from({ length: pointCount }, (_, i) => [1, 2, 1, 0, 0, 0, i]).flat();
  const dense = await encodeProject(drawing({ ...line(3), points: values }));
  await expect(decodeProject(await replaceBytes(dense, integer(pointCount), integer(3_000_001)))).rejects.toThrow(
    /limit|point/,
  );
});
