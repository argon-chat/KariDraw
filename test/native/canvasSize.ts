import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readPng, skExpect, type SkApp } from "@skathi-native/test";
import { exportImageAs } from "./exports";

export async function checkCanvasSize(app: SkApp, profile: string) {
  const paper = app.locator(".surface");
  const click = (id: string) => app.locator("#" + id).click({ real: true });
  const expectSize = (dimensions: string) => app.locator(`#draw[data-canvas-size="${dimensions}"]`).waitFor();
  async function setField(id: string, value: string) {
    const field = app.locator("#" + id);
    await field.focus();
    await field.press("Ctrl+A");
    await field.type(value);
  }
  await paper.press("Ctrl+N");
  await app.locator('#draw[data-project-name="Untitled"][data-project-dirty="false"][data-strokes="0"]').waitFor();
  await expectSize("1600x1200");
  await click("canvas-dimensions");
  await click("canvas-preset-a4");
  await click("canvas-swap");
  await skExpect(app.locator("#canvas-width")).toHaveText("3508");
  await click("canvas-cancel");
  await expectSize("1600x1200");
  await paper.press("Ctrl+Alt+C");
  await setField("canvas-width", "8193");
  await app.locator("#canvas-apply:disabled").waitFor();
  await setField("canvas-width", "321");
  await setField("canvas-height", "199");
  await click("canvas-apply");
  await expectSize("321x199");
  await click("undo");
  await expectSize("1600x1200");
  await click("redo");
  await expectSize("321x199");

  await click("export");
  await click("format-transparent");
  await click("scale-2");
  await skExpect(app.locator("#export-dimensions")).toHaveText("642 × 398 px");
  await click("export");
  const clear = readPng(await exportImageAs(app, "transparent", join(profile, "empty-transparent.png")));
  assert.deepEqual([clear.width, clear.height], [642, 398]);
  assert.ok(
    clear.data.every((byte, i) => i % 4 !== 3 || byte === 0),
    "Empty sheet has transparent pixels throughout",
  );
  const opaque = readPng(await exportImageAs(app, "png", join(profile, "empty-paper.png")));
  assert.deepEqual([opaque.width, opaque.height], [642, 398]);
  assert.ok(opaque.data.every((byte, i) => i % 4 !== 3 || byte === 255));
  const svg = await readFile(await exportImageAs(app, "svg", join(profile, "empty-paper.svg")), "utf8");
  assert.match(svg, /viewBox="-160\.5 -99\.5 321 199"/);
  assert.match(svg, /width="321" height="199"/);

  await paper.press("k");
  await app.send("pen", { kind: "down", x: 140, y: 205, pressure: 0.7 });
  await app.send("pen", { kind: "up", x: 140, y: 205, pressure: 0 });
  await app.locator('#draw[data-strokes="1"][data-last-tool="bucket"]').waitFor();
  const fill = readPng(await exportImageAs(app, "transparent", join(profile, "filled-sheet.png")));
  assert.ok(
    fill.data.every((byte, i) => i % 4 !== 3 || byte === 255),
    "Bucket fill covers every sheet pixel",
  );
  await click("undo");
  await app.locator('#draw[data-strokes="0"]').waitFor();

  await click("menu");
  await click("canvas-size");
  await setField("canvas-width", "8192");
  await click("canvas-apply");
  await click("export");
  await click("format-png");
  await app.locator("#scale-2:disabled").waitFor();
  await app.locator("#scale-4:disabled").waitFor();
  await skExpect(app.locator("#export-dimensions")).toHaveText("8192 × 199 px");
  await click("export");
  await click("canvas-dimensions");
  await click("canvas-infinite");
  await click("canvas-apply");
  await expectSize("infinite");
  await skExpect(app.locator("#canvas-dimensions")).toHaveText(/Infinite canvas/);
  await paper.press("Ctrl+Z");
  await expectSize("8192x199");
  await app.expectNoErrors();
}
