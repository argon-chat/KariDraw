import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { decodeProject, encodeProject } from "../src/document/projectFile";
import { MAX_PROJECT_RASTER_PIXELS, remainingRasterPixels } from "../src/document/rasterLimits";
import type { Layer, Stroke } from "../src/model";
import { hasJpegPictureIndex, importImageType } from "../src/platform/importFormats";
import {
  decodeRecording,
  eventsChunk,
  joinBytes,
  metaChunk,
  recordingHeader,
  snapshotChunk,
} from "../src/recording/events";
import { solidPng } from "./rasterFixture";

const fixture = (name: string) => readFileSync(new URL("./fixtures/" + name, import.meta.url));

test("the picker and desktop drop recognize still-image formats and refuse layered/vector sources", () => {
  for (const [name, type] of [
    ["import-alpha.png", "image/png"],
    ["import-orientation-6.jpg", "image/jpeg"],
    ["import-alpha.webp", "image/webp"],
    ["import-sample.bmp", "image/bmp"],
    ["import-sample.gif", "image/gif"],
    ["import-sample.tga", "image/x-tga"],
    ["import-sample.qoi", "image/qoi"],
  ] as const) {
    expect(importImageType({ name: name.toUpperCase(), type: "" })).toBe(type);
  }
  expect(importImageType({ name: "clipboard", type: "image/png" })).toBe("image/png");
  for (const name of ["layered.psd", "vector.svg", "multipage.tiff", "drawing.kari"])
    expect(importImageType({ name, type: "image/png" })).toBeUndefined();
});

test("the JPEG detector recognizes the APP2 multi-picture index and skips unrelated metadata", () => {
  const jpeg = fixture("import-orientation-6.jpg");
  const mpo = fixture("import-multi.jpg");
  expect(hasJpegPictureIndex(jpeg)).toBe(false);
  expect(hasJpegPictureIndex(mpo)).toBe(true);
  expect(hasJpegPictureIndex(mpo.subarray(0, 7))).toBe(false);
});

test("one photo-sized RGBA plane round-trips through projects, recording snapshots and layer insertions", async () => {
  const width = 4000,
    height = 3000;
  const png = solidPng(width, height);
  const stroke: Stroke = {
    seq: 1,
    tool: "bucket",
    color: "#FFFFFF",
    width: 1,
    points: [0, 0, 1, 0, 0, 0, 0],
    patch: { x: 0, y: 0, width, height, png, transform: [0.4, 0, 0, 0.4, -800, -600] },
  };
  const layer: Layer = { id: "layer-1", name: "Studio photograph", opacity: 1, visible: true, strokes: [stroke] };
  const drawing = { layers: [layer], active: layer.id, paper: "plain" as const };
  expect((await decodeProject(await encodeProject(drawing))).layers[0]?.strokes[0]).toEqual(stroke);
  const meta = metaChunk({
    width: 800,
    height: 600,
    paper: "plain",
    dark: false,
    seed: 1,
    view: { zoom: 1, angle: 0, x: 400, y: 300 },
  });
  const recording = await decodeRecording(
    joinBytes([
      recordingHeader(false),
      meta,
      await snapshotChunk(drawing),
      await eventsChunk([{ kind: "add-layer", at: 1, index: 1, layer: { ...layer, id: "layer-2" } }], 0),
    ]),
  );
  expect(recording.initial?.layers[0]?.strokes[0]?.patch).toEqual(stroke.patch);
  const added = recording.events[0];
  expect(added?.kind === "add-layer" && added.layer.strokes[0]?.patch).toEqual(stroke.patch);
  expect(remainingRasterPixels([layer, layer])).toBe(MAX_PROJECT_RASTER_PIXELS - width * height * 2);
  const smudge = { ...layer, strokes: [{ ...stroke, tool: "smudge" as const }] };
  await expect(encodeProject({ ...drawing, layers: [smudge] })).rejects.toThrow("raster dimensions");
  const multi = { ...layer, strokes: [{ ...stroke, patch: { ...stroke.patch!, darkPng: png } }] };
  await expect(encodeProject({ ...drawing, layers: [multi] })).rejects.toThrow("raster dimensions");
});
