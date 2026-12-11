import { expect, test } from "bun:test";
import { ref } from "vue";
import { createDrawing } from "../src/document/drawing";
import { defaultSettings, STRIDE, type Mode, type Stroke } from "../src/model";
import { canonicalPoint } from "../src/precision";
import type { Renderer } from "../src/renderer";
import { createEyedropper } from "../src/surface/eyedropper";
import type { createGuides } from "../src/surface/guides";
import { createPaint } from "../src/surface/paint";
import { createSurfaceInput } from "../src/surface/pointer";
import { createSelection } from "../src/surface/selection";
import type { SurfaceOptions } from "../src/surface/types";
import { createSurfaceView } from "../src/surface/view";

function pointer(type: string, x: number, y: number, fields: Partial<PointerEvent> = {}): PointerEvent {
  return {
    type,
    clientX: x,
    clientY: y,
    timeStamp: 10,
    button: 0,
    buttons: 1,
    pointerType: "pen",
    pointerId: 2,
    pressure: 0.6,
    tiltX: 4,
    tiltY: -10,
    twist: 22,
    preventDefault() {},
    getCoalescedEvents: () => [],
    ...fields,
  } as PointerEvent;
}

function editor(mode: Mode) {
  const book = createDrawing(() => {});
  book.ready.value = true;
  const captures = new Set<number>();
  const canvas = {
    setPointerCapture(id: number) {
      captures.add(id);
    },
    hasPointerCapture(id: number) {
      return captures.has(id);
    },
    releasePointerCapture(id: number) {
      captures.delete(id);
    },
  } as HTMLCanvasElement;
  let liveUpdates = 0,
    floated = false;
  const renderer = {
    setView() {},
    invalidateOverlay() {},
    setCursor() {},
    beginLive() {},
    endLive() {},
    setLayers() {},
    updateLive() {
      liveUpdates++;
    },
    setFloat() {
      floated = true;
    },
    dropFloat() {
      floated = false;
    },
  } as unknown as Renderer;
  const colors: string[] = [];
  const o: SurfaceOptions = {
    canvas: ref(canvas),
    book,
    mode: ref(mode),
    color: ref("#A05331"),
    settings: defaultSettings(),
    inkTool: ref("pen"),
    shape: ref("rect"),
    dark: ref(false),
    paper: ref("plain"),
    symmetry: ref(null),
    notify() {},
    onPick() {},
    onPaintColor(c) {
      colors.push(c);
    },
  };
  const getRenderer = () => renderer;
  const camera = createSurfaceView(getRenderer, () => book.layers.value);
  const layer = () => book.layers.value.find((l) => l.id === book.active.value)!;
  const paint = createPaint(o, camera, getRenderer, layer);
  const selection = createSelection(book, camera, getRenderer, layer, (_patch, index) => index > 0);
  const guides: ReturnType<typeof createGuides> = {
    requestPick() {},
    commitPick() {},
    dismiss() {},
    buildOverlay: () => new Uint8Array(),
  };
  const input = createSurfaceInput(o, camera, paint, selection, guides, getRenderer, () => false);
  return {
    o,
    book,
    camera,
    selection,
    input,
    h: input.handlers,
    layer,
    colors,
    captures,
    get liveUpdates() {
      return liveUpdates;
    },
    get floated() {
      return floated;
    },
  };
}

test("the pasteboard accepts navigation and a stroke that starts on the sheet can cross its edge", () => {
  const ed = editor("pen");
  ed.book.setCanvasSize({ width: 61, height: 31 });
  ed.camera.setView({ x: 200, y: 120, angle: Math.PI / 2, zoom: 2 });
  ed.h.down(pointer("pointerdown", 250, 120));
  ed.h.up(pointer("pointerup", 250, 120));
  expect(ed.book.strokeCount.value).toBe(0);
  ed.h.down(pointer("pointerdown", 200, 125));
  ed.h.move(pointer("pointermove", 250, 125));
  ed.h.up(pointer("pointerup", 250, 125));
  expect(ed.book.strokeCount.value).toBe(1);
  expect(ed.layer().strokes[0]?.points.at(-6)).toBe(-25);
  ed.o.mode.value = "hand";
  ed.h.down(pointer("pointerdown", 260, 120));
  ed.h.up(pointer("pointerup", 280, 125));
  expect(ed.camera.view.x).toBe(220);
  ed.book.setCanvasSize(null);
  ed.o.mode.value = "pen";
  ed.h.down(pointer("pointerdown", 440, 350));
  ed.h.up(pointer("pointerup", 440, 350));
  expect(ed.book.strokeCount.value).toBe(2);
});

for (const mode of ["pen", "brush", "lasso-fill"] as const) {
  test(`${mode} keeps hardware positions, pressure and timing across a fast reversal`, () => {
    const ed = editor(mode);
    ed.o.settings[mode].streamline = 0;
    ed.h.down(pointer("pointerdown", 10, 4));
    const readings = [
      pointer("pointermove", 83, 4, { pressure: 0.8, timeStamp: 12 }),
      pointer("pointermove", 20, -32, { pressure: 0.2, timeStamp: 15 }),
      pointer("pointermove", 12, 9, { pressure: 0.7, timeStamp: 18 }),
    ];
    ed.h.move(pointer("pointermove", 12, 9, { timeStamp: 20, getCoalescedEvents: () => readings }));
    ed.h.up(pointer("pointerup", 14, 11, { pressure: 0, timeStamp: 21 }));
    const expected = [
      [10, 4, 0.6, 0],
      [83, 4, 0.8, 2],
      [20, -32, 0.2, 5],
      [12, 9, 0.7, 8],
      [14, 11, 0.7, 11],
    ].flatMap(([x, y, p, t]) => canonicalPoint(x!, y!, p!, 4, -10, 22, t!));
    expect(ed.layer().strokes[0]!.points).toEqual(expected);
    expect(ed.liveUpdates).toBe(1);
    expect(ed.colors).toEqual(["#A05331"]);
  });
}

test("the stabilizer reaches the release point and a stationary pressure change is retained", () => {
  const ed = editor("brush");
  ed.o.settings.brush.streamline = 1;
  ed.h.down(pointer("pointerdown", 5, 5));
  ed.h.move(pointer("pointermove", 5, 5, { pressure: 0.9, timeStamp: 12 }));
  ed.h.move(pointer("pointermove", 105, 5, { pressure: 0.8, timeStamp: 20 }));
  ed.h.up(pointer("pointerup", 105, 5, { pressure: 0, timeStamp: 22 }));
  const points = ed.layer().strokes[0]!.points;
  expect(points.slice(STRIDE, STRIDE * 2)).toEqual(canonicalPoint(5, 5, 0.9, 4, -10, 22, 2));
  expect(points.slice(-STRIDE)).toEqual(canonicalPoint(105, 5, 0.8, 4, -10, 22, 12));
});

for (const type of ["pointercancel", "lostpointercapture"]) {
  test(`${type} seals confirmed pen readings once and allows the next stroke`, () => {
    const ed = editor("pen");
    ed.h.down(pointer("pointerdown", 2, 3));
    ed.h.move(pointer("pointermove", 50, 20, { timeStamp: 11 }));
    ed.h.down(pointer("pointerdown", 0, 0, { pointerType: "touch", pointerId: 9 }));
    ed.h.up(pointer("pointercancel", 0, 0, { pointerType: "touch", pointerId: 9 }));
    expect(ed.input.drawing.value).toBe(true);
    ed.h.up(pointer(type, 0, 0, { buttons: 0, pressure: 0 }));
    ed.h.lostCapture(pointer("lostpointercapture", 0, 0));
    expect(ed.layer().strokes[0]!.points.slice(-STRIDE, -STRIDE + 2)).toEqual([50, 20]);
    expect(ed.input.drawing.value).toBe(false);
    ed.h.down(pointer("pointerdown", 10, 15, { button: 5, buttons: 32 }));
    ed.h.up(pointer("pointerup", 10, 15));
    expect(ed.layer().strokes.map((s) => s.tool)).toEqual(["pen", "eraser"]);
    expect(ed.input.effective.value).toBe("pen");
    expect(ed.colors).toEqual(["#A05331"]);
  });
}

test("select drags a stroke on the first press under a rotated, zoomed view, with one undo step", () => {
  const ed = editor("select");
  ed.camera.setView({ x: 150, y: 120, zoom: 2, angle: Math.PI / 2 });
  const stroke: Stroke = { seq: 1, tool: "pen", color: "ink", width: 2, points: canonicalPoint(10, 20, 1, 0, 0, 0, 0) };
  ed.book.addStrokes([stroke]);
  // (10,20) on the document lies at (110,140) on screen.
  ed.h.down(pointer("pointerdown", 110, 140));
  ed.h.move(pointer("pointermove", 100, 160));
  expect(ed.floated).toBe(true);
  ed.h.up(pointer("pointerup", 90, 160));
  expect(ed.layer().strokes[0]!.points.slice(0, 2)).toEqual([20, 30]);
  expect(ed.floated).toBe(false);
  ed.book.undo();
  expect(ed.layer().strokes).toEqual([stroke]);
});

test("capture loss during a selection move restores the original layer and clears its preview", () => {
  const ed = editor("select");
  const stroke: Stroke = { seq: 1, tool: "pen", color: "ink", width: 2, points: canonicalPoint(0, 0, 1, 0, 0, 0, 0) };
  ed.book.addStrokes([stroke]);
  ed.h.down(pointer("pointerdown", 0, 0));
  ed.h.move(pointer("pointermove", 85, 30));
  ed.h.lostCapture(pointer("lostpointercapture", 0, 0));
  expect(ed.book.revision()).toBe(1);
  expect(ed.floated).toBe(false);
  expect(ed.layer().strokes).toEqual([stroke]);
});

test("a lasso made in one event packet uses every corner", () => {
  const ed = editor("select");
  const stroke: Stroke = { seq: 1, tool: "pen", color: "ink", width: 2, points: canonicalPoint(20, 25, 1, 0, 0, 0, 0) };
  ed.book.addStrokes([stroke]);
  ed.h.down(pointer("pointerdown", 0, 0));
  ed.h.move(
    pointer("pointermove", 0, 40, {
      getCoalescedEvents: () => [
        pointer("pointermove", 40, 0),
        pointer("pointermove", 40, 40),
        pointer("pointermove", 0, 40),
      ],
    }),
  );
  ed.h.up(pointer("pointerup", 0, 0));
  expect(ed.selection.selection()?.strokes).toEqual([stroke]);
});

test("hand, held Space and middle-button pan do not mark the document", () => {
  const ed = editor("pen");
  for (const kind of ["space", "middle", "hand"]) {
    const button = kind === "middle" ? 1 : 0;
    ed.input.setSpace(kind === "space");
    ed.o.mode.value = kind === "hand" ? "hand" : "pen";
    ed.h.down(pointer("pointerdown", 10, 10, { pointerType: "mouse", pointerId: 1, button }));
    ed.h.up(pointer("pointerup", 20, 15, { pointerType: "mouse", pointerId: 1, button }));
  }
  expect(ed.camera.view).toEqual({ x: 30, y: 15, zoom: 1, angle: 0 });
  expect(ed.layer().strokes).toHaveLength(0);
});

test("select-all moves raster, vector and eraser together without changing stroke identity or paint properties", () => {
  const ed = editor("select");
  const base: Stroke = { seq: 1, tool: "pen", color: "ink", width: 3, points: canonicalPoint(20, 25, 1, 0, 0, 0, 0) };
  const patch: Stroke = {
    ...base,
    seq: 2,
    tool: "smudge",
    opacity: 0.6,
    patch: { x: 10, y: 30, width: 12, height: 10, png: new Uint8Array() },
  };
  const eraser: Stroke = { ...base, seq: 3, tool: "eraser" };
  const original = [base, patch, eraser];
  ed.book.addStrokes(original);
  ed.selection.selectAll();
  const box = ed.selection.selection()!.box;
  const x = (box.minX + box.maxX) / 2,
    y = (box.minY + box.maxY) / 2;
  ed.h.down(pointer("pointerdown", x, y));
  ed.h.up(pointer("pointerup", x + 24, y - 10));
  const after = ed.layer().strokes;
  expect(after.map((s) => s.seq)).toEqual([1, 2, 3]);
  expect(after[0]!.points.slice(0, 2)).toEqual([44, 15]);
  expect(after[1]!.opacity).toBe(0.6);
  expect(after[1]!.patch?.transform).toEqual([1, 0, 0, 1, 24, -10]);
  ed.book.undo();
  expect(ed.layer().strokes).toEqual(original);
  ed.book.redo();
  expect(ed.layer().strokes).toEqual(after);
});

test("direct picking inverse-maps a raster patch and lets transparent pixels through", () => {
  const ed = editor("select");
  const patch: Stroke = {
    seq: 1,
    tool: "smudge",
    color: "ink",
    width: 2,
    points: canonicalPoint(0, 0, 1, 0, 0, 0, 0),
    patch: { x: 0, y: 0, width: 4, height: 4, png: new Uint8Array(), transform: [0, 1, -1, 0, 15, 20] },
  };
  ed.book.addStrokes([patch]);
  const blank = pointer("pointerdown", 14.5, 20.5);
  const painted = pointer("pointerdown", 14.5, 22.5);
  expect(ed.selection.press(blank).kind).toBe("lasso");
  expect(ed.selection.press(painted).kind).toBe("transform");
});

test("a second finger starts a pinch and an ignored third finger cannot end it", () => {
  const ed = editor("pen");
  const touch = (type: string, id: number, x: number) => pointer(type, x, 100, { pointerType: "touch", pointerId: id });
  ed.h.down(touch("pointerdown", 10, 0));
  ed.h.down(touch("pointerdown", 11, 100));
  ed.h.down(touch("pointerdown", 12, 120));
  ed.h.up(touch("pointerup", 12, 120));
  ed.h.move(touch("pointermove", 11, 200));
  expect(ed.camera.zoom.value).toBe(2);
  ed.h.up(touch("pointerup", 11, 200));
  ed.h.move(touch("pointermove", 10, 20));
  expect(ed.camera.view.x).toBe(20);
  ed.h.down(pointer("pointerdown", 77, 77));
  ed.h.up(pointer("pointerup", 77, 77));
  expect(ed.input.panning.value).toBe(false);
  expect(ed.layer().strokes).toHaveLength(1);
});

test("successive pen presses without a release do not bridge two strokes", () => {
  const ed = editor("pen");
  ed.h.down(pointer("pointerdown", 10, 5));
  ed.h.move(pointer("pointermove", 40, 30));
  ed.h.down(pointer("pointerdown", 90, 60));
  ed.h.up(pointer("pointerup", 100, 65));
  expect(ed.layer().strokes.map((s) => [s.points[0], s.points[1], ...s.points.slice(-STRIDE, -STRIDE + 2)])).toEqual([
    [10, 5, 40, 30],
    [90, 60, 100, 65],
  ]);
});

test("symmetry commits all reflected readings on the originating layer in one action", () => {
  const ed = editor("pen");
  ed.o.symmetry.value = { mirror: true, segments: 1, x: 0, y: 0 };
  ed.h.down(pointer("pointerdown", 3, 5));
  ed.h.move(pointer("pointermove", 12, 8));
  ed.book.addLayer();
  ed.h.up(pointer("pointerup", 13, 9));
  const strokes = ed.book.layers.value[0]!.strokes;
  expect(strokes.map((s) => s.points.slice(-STRIDE, -STRIDE + 2))).toEqual([
    [13, 9],
    [-13, 9],
  ]);
  expect(ed.layer().strokes).toHaveLength(0);
  expect(ed.colors).toEqual(["#A05331"]);
  ed.book.undo();
  expect(ed.book.layers.value[0]!.strokes).toHaveLength(0);
});

test("the eyedropper keeps the clicked color while the pen leaves and a previous hover read is in flight", async () => {
  const positions: number[][] = [],
    picked: string[] = [];
  let resolve!: (rgb: [number, number, number]) => void;
  const gpu = {
    invalidateOverlay() {},
    pick(x: number, y: number) {
      positions.push([x, y]);
      return new Promise<[number, number, number]>((done) => {
        resolve = done;
      });
    },
  } as unknown as Renderer;
  const camera = createSurfaceView(
    () => gpu,
    () => [],
  );
  const picker = createEyedropper(
    camera,
    () => gpu,
    (c) => picked.push(c),
  );
  picker.requestPick(5, 5);
  picker.commitPick(12, 8);
  picker.requestPick(200, 300);
  picker.dismiss();
  resolve([0, 0, 0]);
  await Promise.resolve();
  expect(positions).toEqual([
    [5, 5],
    [12, 8],
  ]);
  resolve([45, 98, 251]);
  await Promise.resolve();
  expect(picked).toEqual(["#2D62FB"]);
  expect(picker.loupe).toBeNull();
});
