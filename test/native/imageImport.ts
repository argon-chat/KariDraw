import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readPng, skExpect, type SkApp } from "@skathi-native/test";
import { decodeProject } from "../../src/document/projectFile";
import { decodeRecording } from "../../src/recording/events";
import { PlaybackTimeline } from "../../src/recording/timeline";
import { exportImageAs } from "./exports";

const fixture = (name: string) => fileURLToPath(new URL("../fixtures/" + name, import.meta.url));

export async function checkImageImport(app: SkApp, profile: string) {
  const paper = app.locator(".surface");
  const click = (id: string) => app.locator("#" + id).click({ real: true });
  const state = (attributes: string) => app.locator("#draw" + attributes).waitFor({ timeout: 30_000 });
  const counts = (layers: number, strokes: number) =>
    state(`[data-layers="${layers}"][data-strokes="${strokes}"][aria-busy="false"]`);
  const path = (name: string) => join(profile, name);

  async function pick(file?: string | string[], menu = false) {
    if (menu) {
      await click("menu");
      await click("import-image");
    } else await paper.press("Ctrl+Shift+I");
    const dialog = await app.waitForDialog();
    assert.equal(dialog.kind, "open");
    assert.ok(dialog.multiple, "The image picker can select several files");
    if (file) await app.answerDialog(dialog.id, file);
    else await app.cancelDialog(dialog.id);
  }
  async function newDocument() {
    const dirty = await app.eval('document.querySelector("#draw").dataset.projectDirty === "true"');
    await paper.press("Ctrl+N");
    if (dirty) await click("project-discard");
    await counts(1, 0);
    await state('[data-project-name="Untitled"][data-canvas-size="1600x1200"]');
  }

  await newDocument();
  await pick(undefined, true);
  await counts(1, 0);
  const broken = path("bad-image.png");
  await writeFile(broken, "This file is not a PNG image.");
  const mismatched = path("wrong-codec.webp");
  await writeFile(mismatched, await readFile(fixture("import-alpha.png")));
  for (const [file, error] of [
    [broken, /contents do not match/],
    [mismatched, /contents do not match/],
    [fixture("import-animated.png"), /still image/],
    [fixture("import-animated.webp"), /still image/],
    [fixture("import-animated.gif"), /still image/],
    [fixture("import-multi.jpg"), /multi-picture/],
    [fixture("import-too-wide.png"), /8,192/],
  ] as const) {
    await pick(file);
    await skExpect(app.locator(".notice")).toHaveText(error);
    await counts(1, 0);
  }
  const selected = ["import-sample.bmp", "import-sample.gif", "import-sample.tga", "import-one-frame.apng"].map(
    fixture,
  );
  await pick(selected);
  await counts(selected.length + 1, selected.length);
  for (let strokes = selected.length - 1; strokes >= 0; strokes--) {
    await click("undo");
    await counts(strokes + 1, strokes);
  }

  const sources = [path("First swatch.png"), path("Texture.qoi")];
  const original = await Promise.all(["import-alpha.png", "import-sample.qoi"].map((file) => readFile(fixture(file))));
  for (const [index, file] of sources.entries()) await writeFile(file, original[index]!);
  const dropped = await app.send("drag-files", { paths: [sources[0], broken, sources[1]], x: 128, y: 160, allowed: 3 });
  assert.equal(dropped.dropEffect, "copy", "Desktop sources are copied into the drawing");
  await counts(3, 2);
  await skExpect(app.locator(".notice")).toHaveText(/Imported 2 images.*Could not import bad-image\.png/);
  await click("layers");
  const stack = await app.eval(
    'Array.from(document.querySelectorAll(".layers .layer-name"), el => el.textContent.trim())',
  );
  assert.deepEqual(stack, ["Texture", "First swatch", "Layer 1"], "Each valid drop is inserted above its predecessor");
  await click("layers");
  await click("undo");
  await counts(2, 1);
  await click("undo");
  await counts(1, 0);
  for (const [index, file] of sources.entries())
    assert.deepEqual(await readFile(file), original[index], "Dropping and undoing preserve the original file bytes");

  await click("recording");
  if (await app.locator("#record-new").isVisible()) await click("record-new");
  await click("record-start");
  await state('[data-recording="recording"]');
  await pick(fixture("import-alpha.webp"));
  await counts(2, 1);
  await click("layers");
  await app.locator('.layers .row.active .layer-name[aria-label="Select import-alpha"]').waitFor();
  await click("layers");
  await click("undo");
  await counts(1, 0);
  await click("redo");
  await counts(2, 1);
  await skExpect(app.locator(".popover")).toHaveCount(0);
  const screen = readPng(await app.screenshot(path("imported-window.png")));
  const teal = screen.count(
    { x: 0, y: 0, w: screen.width, h: screen.height },
    (_, [r, g, b]) => Math.abs(r - 16) < 12 && Math.abs(g - 174) < 12 && Math.abs(b - 128) < 12,
  );
  assert.ok(teal > 10, "The imported opaque green pixels appear on the canvas");

  await click("recording");
  await click("record-stop");
  await state('[data-recording="stopped"]');
  await click("record-save");
  const download = await app.waitForDialog();
  assert.equal(download.what, "download");
  const skev = path("imported.skev");
  await app.answerDialog(download.id, skev);
  const deadline = Date.now() + app.timeout;
  while (!(await Bun.file(skev).exists()) && Date.now() < deadline) await Bun.sleep(25);
  const saved = await decodeRecording(await readFile(skev), undefined, { requireComplete: true });
  const replay = new PlaybackTimeline(saved).final;
  assert.equal(replay.layers.at(-1)?.name, "import-alpha");
  assert.equal(replay.layers.at(-1)?.strokes[0]?.patch?.width, 72);
  await click("recording");

  const transparent = readPng(await exportImageAs(app, "transparent", path("imported-alpha-export.png")));
  let translucent = 0,
    empty = 0;
  for (let i = 0; i < transparent.data.length; i += 4) {
    const a = transparent.data[i + 3]!;
    if (!a) empty++;
    if (
      Math.abs(a - 128) <= 1 &&
      Math.abs(transparent.data[i]! - 234) <= 3 &&
      Math.abs(transparent.data[i + 1]! - 65) <= 3
    )
      translucent++;
  }
  assert.ok(translucent > 50 && empty > 50, "Transparent export preserves the imported straight alpha and colour");

  await pick(fixture("import-orientation-6.jpg"));
  await counts(3, 2);
  await paper.press("Ctrl+Shift+S");
  const field = app.locator("#project-filename");
  await field.focus();
  await field.press("Ctrl+A");
  await field.type("Imported images");
  await click("project-choose-folder");
  const folder = await app.waitForDialog();
  assert.equal(folder.kind, "folder");
  await app.answerDialog(folder.id, profile);
  await app.locator("#project-write:not(:disabled)").click({ real: true });
  await state('[data-project-name="Imported images.kari"][data-project-dirty="false"]');
  const kari = path("Imported images.kari");
  const project = await decodeProject(await readFile(kari));
  const photo = project.layers.at(-1);
  assert.equal(photo?.name, "import-orientation-6");
  assert.equal(photo?.strokes.length, 1, "The 12 MP source remains a single movable picture");
  const patch = photo?.strokes[0]?.patch;
  assert.ok(patch);
  assert.deepEqual([patch.width, patch.height], [3000, 4000], "EXIF orientation 6 rotates the source dimensions");
  assert.deepEqual(patch.transform, [0.3, 0, 0, 0.3, -450, -600], "The sheet fits the whole image without resampling");
  const normalized = path("imported-source.png");
  await writeFile(normalized, patch.png);
  const pixels = readPng(normalized);
  assert.ok(pixels.at(250, 250)[2] > 170 && pixels.at(2750, 250)[0] > 170, "The oriented top corners are blue and red");
  assert.ok(pixels.at(2750, 3750)[1] > 135, "The green quadrant rotates to the bottom right");

  await newDocument();
  await paper.press("Ctrl+O");
  const reopen = await app.waitForDialog();
  await app.answerDialog(reopen.id, kari);
  await state('[data-project-name="Imported images.kari"][data-project-dirty="false"]');
  await counts(3, 2);
  // Export waits for the reopened GPU raster to become available for both painting and alpha hit testing.
  await exportImageAs(app, "transparent", path("imported-after-reopen.png"));
  const [x, y] = (await app.eval("[Math.round(innerWidth / 2), Math.round(innerHeight * 0.44)]")) as [number, number];
  await paper.press("v");
  await app.send("pen", { kind: "down", x, y, pressure: 0.6 });
  await app.send("pen", { kind: "move", x: x + 24, y: y + 15, pressure: 0.6 });
  await app.send("pen", { kind: "up", x: x + 24, y: y + 15, pressure: 0 });
  await state('[data-selected="1"][data-project-dirty="true"][data-strokes="2"]');
  await paper.press("Ctrl+S");
  await state('[data-project-name="Imported images.kari"][data-project-dirty="false"]');
  const moved = (await decodeProject(await readFile(kari))).layers.at(-1)?.strokes[0]?.patch;
  assert.ok(moved?.transform);
  assert.ok(moved.transform[4] > patch.transform[4] && moved.transform[5] > patch.transform[5]);
  assert.deepEqual(moved.png, patch.png, "Moving the reopened photo preserves the full source and its alpha");
}
