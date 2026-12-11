import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DEFAULT_CANVAS } from "../src/document/canvas";
import { createDrawing } from "../src/document/drawing";
import type { StrokeWrite } from "../src/document/applyCommand";
import type { Stroke } from "../src/model";
import {
  decodeRecording,
  endChunk,
  eventsChunk,
  joinBytes,
  LayerTable,
  metaChunk,
  recordingHeader,
  snapshotChunk,
  type DrawEvent,
} from "../src/recording/events";
import { PlaybackTimeline } from "../src/recording/timeline";
import { reconcileDrawing } from "../src/recording/changes";
import { fixture, pixelPng } from "./fixtureV2";

const outside: Stroke = { seq: 27, tool: "pen", width: 4, color: "ink", points: [5000, 0, 1, 0, 0, 0, 0] };

test("resizing is one metadata edit; undo reveals the original drawing and autosave preserves the dimensions", () => {
  const writes: (StrokeWrite | undefined)[] = [];
  const book = createDrawing((write) => writes.push(write));
  expect(book.canvasSize.value).toEqual({ width: 1600, height: 1200 });
  book.ready.value = true;
  book.addStrokes([outside]);
  const layers = book.layers.value;
  const previous = book.contentState.value;
  writes.length = 0;
  const resize = { width: 241, height: 173 };
  expect(book.setCanvasSize(resize)).toBe(true);
  resize.width = 12;
  expect(book.canvasSize.value).toEqual({ width: 241, height: 173 });
  expect(book.layers.value).toBe(layers);
  expect(book.setCanvasSize({ ...book.canvasSize.value! })).toBe(false);
  for (const width of [0, -1, 1.5, 8193, NaN, Infinity]) expect(book.setCanvasSize({ width, height: 100 })).toBe(false);
  const resized = book.contentState.value;
  expect(resized).toBeGreaterThan(previous);
  book.undo();
  expect(book.contentState.value).toBe(previous);
  expect(book.canvasSize.value).toEqual(DEFAULT_CANVAS);
  book.redo();
  expect(book.contentState.value).toBe(resized);
  expect(book.layers.value[0]?.strokes[0]).toBe(outside);
  expect(writes).toEqual([undefined, undefined, undefined]);
  const saved = book.snapshot();
  const reopened = createDrawing(() => {});
  reopened.restore(saved);
  expect(reopened.snapshot()).toEqual(saved);
  const { canvasSize: _, ...legacy } = saved;
  reopened.restore(legacy);
  expect(reopened.canvasSize.value).toBeNull();
  expect(reopened.layers.value).toBe(layers);
});

test("keeping or recovering a recording frame adopts its layer selection and canvas together", () => {
  const book = createDrawing(() => {});
  book.ready.value = true;
  book.addLayer();
  const previous = book.snapshot();
  const imported = [{ ...previous.layers[0]!, id: "ink", strokes: [outside] }];
  book.replace(imported, "ink", null);
  expect(book.active.value).toBe("ink");
  expect(book.canvasSize.value).toBeNull();
  book.undo();
  expect(book.layers.value).toEqual(previous.layers);
  expect(book.active.value).toBe(previous.active);
  expect(book.canvasSize.value).toEqual(previous.canvasSize);
  book.redo();
  expect(book.layers.value).toEqual(imported);
  const size = { width: 552, height: 900 };
  book.recoverDocument(imported, "ink", 65, size);
  expect(book.canvasSize.value).toEqual(size);
  expect(book.canUndo.value).toBe(false);
  expect(book.revision()).toBe(65);
  expect(book.startDocument(previous.layers, previous.active, DEFAULT_CANVAS)).toBe(true);
  expect(book.canvasSize.value).toEqual(DEFAULT_CANVAS);
  expect(book.canUndo.value).toBe(false);
});

test("a reader that skips the new resize event still undoes the correct paint stroke", () => {
  const book = createDrawing(() => {});
  book.ready.value = true;
  const events: DrawEvent[] = [];
  book.onCommand((_cmd, direction, mutation) => {
    events.push({ ...(direction === "do" ? mutation() : { kind: direction }), at: events.length + 1 });
  });
  book.addStrokes([outside]);
  book.setCanvasSize({ width: 720, height: 480 });
  book.undo();
  book.undo();
  book.redo();
  const understood = events.flatMap((e): DrawEvent[] => {
    if (e.kind === "canvas-size") return [];
    if (e.kind === "group") return [{ ...e, changes: e.changes.filter((m) => m.kind !== "canvas-size") }];
    return [e];
  });
  const legacy = new PlaybackTimeline({ ...fixture, initial: null, events: understood, duration: 5 });
  expect(legacy.frame(3, true).layers[0]?.strokes).toEqual([outside]);
  expect(legacy.frame(4, true).layers[0]?.strokes).toEqual([]);
  expect(legacy.final.layers[0]?.strokes).toEqual([outside]);
});

test("an image inserts immediately above the active layer and its raster rows undo and replay in one step", async () => {
  const writes: (StrokeWrite | undefined)[] = [];
  const book = createDrawing((write) => writes.push(write));
  book.ready.value = true;
  book.addStrokes([outside]);
  book.addLayer();
  book.selectLayer("layer-1");
  const before = book.snapshot();
  writes.length = 0;
  const events: DrawEvent[] = [];
  book.onCommand((_cmd, direction, mutation) => {
    events.push({ ...(direction === "do" ? mutation() : { kind: direction }), at: events.length + 1 });
  });
  const tile: Stroke = {
    ...outside,
    seq: 0,
    tool: "bucket",
    patch: { x: 0, y: 0, width: 1, height: 1, png: pixelPng },
  };
  expect(book.insertImageLayer("", [tile])).toBe(false);
  expect(book.insertImageLayer("Reference", [])).toBe(false);
  book.documentBusy.value = true;
  expect(book.insertImageLayer("Reference", [tile])).toBe(false);
  book.documentBusy.value = false;
  expect(book.insertImageLayer(" Reference ", [tile, tile])).toBe(true);
  const layer = book.layers.value[1]!;
  expect(layer.name).toBe("Reference");
  expect(layer.strokes.map((s) => s.seq)).toEqual([28, 29]);
  expect(book.layers.value.map((l) => l.id)).toEqual(["layer-1", layer.id, "layer-2"]);
  expect(book.active.value).toBe(layer.id);
  expect(events).toHaveLength(1);
  expect(writes.map((w) => w?.kind)).toEqual(["put", "put", undefined]);
  book.undo();
  expect(book.layers.value).toEqual(before.layers);
  expect(book.active.value).toBe(before.active);
  book.redo();
  expect(book.layers.value[1]).toBe(layer);
  const timeline = new PlaybackTimeline({ ...fixture, initial: before, events, duration: 3 });
  expect(timeline.frame(2, true).layers).toEqual(before.layers);
  expect(timeline.final.layers).toEqual(book.layers.value);
});

test("SKEV records the initial canvas, keeps crop edits across seeks, and treats version 2.0 as unbounded", async () => {
  const book = createDrawing(() => {});
  const initial = book.snapshot();
  const size = { width: 357, height: 801 };
  const events: DrawEvent[] = [
    { kind: "canvas-size", size, at: 5 },
    { kind: "undo", at: 7 },
    { kind: "redo", at: 10 },
    { kind: "canvas-size", size: null, at: 12 },
  ];
  const table = new LayerTable();
  const bytes = joinBytes([
    recordingHeader(false),
    metaChunk(fixture.meta),
    await snapshotChunk(initial, table),
    await eventsChunk(events, 0, table),
    endChunk(20, events.length),
  ]);
  expect(bytes[6]).toBe(1);
  const decoded = await decodeRecording(bytes, undefined, { requireComplete: true });
  expect(decoded.initial?.canvasSize).toEqual(DEFAULT_CANVAS);
  expect(decoded.events).toEqual(events);
  const timeline = new PlaybackTimeline(decoded);
  expect(timeline.final.canvasSize).toBeNull();
  expect(timeline.frame(5, true).canvasSize).toEqual(size);
  expect(timeline.frame(7, true).canvasSize).toEqual(DEFAULT_CANVAS);
  expect(timeline.frame(10, true).canvasSize).toEqual(size);
  expect(timeline.frame(5, false).canvasSize).toEqual(DEFAULT_CANVAS);
  expect(timeline.frame(5, true).layers).toBe(timeline.frame(0, true).layers);
  const delta = reconcileDrawing(initial, { ...initial, canvasSize: null });
  expect(delta).toEqual({ kind: "group", changes: [{ kind: "canvas-size", size: null }], active: initial.active });
  const external = new PlaybackTimeline({
    ...decoded,
    events: [
      { kind: "undo", fallback: delta, at: 1 },
      { kind: "redo", at: 5 },
    ],
  });
  expect(external.frame(1, true).canvasSize).toBeNull();
  expect(external.final.canvasSize).toEqual(DEFAULT_CANVAS);
  const old = await decodeRecording(readFileSync(new URL("./fixtures/all-events-v2.0.skev", import.meta.url)));
  expect(new PlaybackTimeline(old).final.canvasSize).toBeNull();
  expect(new PlaybackTimeline({ ...old, initial: null, events: [] }).frame(0, true).canvasSize).toBeNull();
});
