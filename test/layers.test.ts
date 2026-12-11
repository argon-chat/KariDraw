import { expect, test } from "bun:test";
import { createDrawing } from "../src/document/drawing";
import type { StrokeWrite } from "../src/document/applyCommand";
import type { DrawEvent } from "../src/recording/events";
import { PlaybackTimeline } from "../src/recording/timeline";

test("undo returns to the saved document state and another project starts its own history", () => {
  const book = createDrawing(() => {});
  book.ready.value = true;
  book.addLayer();
  const saved = book.contentState.value;
  book.renameLayer("layer-2", "Ink");
  const renamed = book.contentState.value;
  book.undo();
  expect(book.contentState.value).toBe(saved);
  expect(book.revision()).toBeGreaterThan(renamed);
  book.redo();
  expect(book.contentState.value).toBe(renamed);
  book.undo();
  book.renameLayer("layer-2", "Pencil");
  expect(book.contentState.value).toBeGreaterThan(renamed);
  expect(book.canRedo.value).toBe(false);
  const next = [{ id: "imported", name: "Paper", visible: true, opacity: 1, strokes: [] }];
  expect(book.startDocument(next, "imported")).toBe(true);
  expect(book.active.value).toBe("imported");
  expect(book.canUndo.value).toBe(false);
  book.undo();
  expect(book.layers.value).toEqual(next);
  const legacy = createDrawing(() => {});
  legacy.restore({ layers: next, active: "imported", seq: 5, revision: 42 });
  expect(legacy.contentState.value).toBe(42);
});

test("adding and duplicating use the first available layer number after deletions", () => {
  const book = createDrawing(() => {});
  book.ready.value = true;
  for (let n = 2; n <= 6; n++) book.addLayer();
  for (const id of ["layer-2", "layer-3", "layer-6"]) book.deleteLayer(id);
  book.addLayer();
  expect(book.active.value).toBe("layer-6");
  book.undo();
  book.duplicateLayer("layer-4");
  expect(book.active.value).toBe("layer-6");
  expect(new Set(book.layers.value.map((layer) => layer.id)).size).toBe(4);
});

test("reordering a layer preserves its strokes and the active layer through undo, replay and restore", () => {
  const writes: (StrokeWrite | undefined)[] = [];
  const book = createDrawing((write) => writes.push(write));
  book.ready.value = true;
  book.addLayer();
  book.addLayer();
  book.addStrokes([{ seq: 1, tool: "pen", color: "ink", width: 3, points: [5, 6, 1, 0, 0, 0, 0] }]);
  book.selectLayer("layer-2");
  const initial = book.snapshot();
  writes.length = 0;
  const events: DrawEvent[] = [];
  book.onCommand((_command, direction, mutation) => {
    events.push({ ...(direction === "do" ? mutation() : { kind: direction }), at: events.length + 1 });
  });

  book.moveLayer("layer-3", 0);
  const order = () => book.layers.value.map((l) => l.id);
  expect(order()).toEqual(["layer-3", "layer-1", "layer-2"]);
  expect(book.layers.value[0]).toBe(initial.layers[2]);
  expect(book.active.value).toBe("layer-2");
  book.moveLayer("layer-3", 0);
  book.moveLayer("layer-3", -1);
  book.moveLayer("layer-3", 0.5);
  book.moveLayer("layer-3", 3);
  book.undo();
  expect(book.layers.value).toEqual(initial.layers);
  book.redo();
  expect(order()).toEqual(["layer-3", "layer-1", "layer-2"]);
  expect(events).toEqual([
    { kind: "move-layer", from: 2, to: 0, at: 1 },
    { kind: "undo", at: 2 },
    { kind: "redo", at: 3 },
  ]);
  expect(writes).toEqual([undefined, undefined, undefined]);
  const replay = new PlaybackTimeline({
    initial,
    events,
    meta: { width: 640, height: 480, paper: "plain", dark: false, seed: 1, view: { x: 0, y: 0, zoom: 1, angle: 0 } },
    duration: 3,
    created: 0,
    protected: false,
    version: "draw/1",
  });
  expect(replay.final.layers).toEqual(book.layers.value);
  expect(replay.final.active).toBe(book.active.value);
  const reopened = createDrawing(() => {});
  reopened.restore(book.snapshot());
  expect(reopened.snapshot()).toEqual(book.snapshot());
});
