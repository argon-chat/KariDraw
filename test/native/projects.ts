import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { skExpect, type SkApp } from "@skathi-native/test";
import { exportImageAs } from "./exports";
import { decodeProject, encodeProject } from "../../src/document/projectFile";

const original = "Ink study.kari";
const copy = "Ink study copy.kari";

async function drawStroke(app: SkApp) {
  await skExpect(app.locator(".popover, .project-dialog")).toHaveCount(0);
  await app.locator(".surface").press("p");
  await app.send("pen", { kind: "down", x: 230, y: 240, pressure: 0.6 });
  await app.send("pen", { kind: "move", x: 270, y: 256, pressure: 0.8 });
  await app.send("pen", { kind: "up", x: 285, y: 258, pressure: 0 });
}

/** Continues with the two-layer drawing and its smudge reopened from the recovery profile. */
export async function checkProjects(app: SkApp, profile: string) {
  const path = (name: string) => join(profile, name);
  const paper = app.locator(".surface");
  const click = (id: string) => app.locator("#" + id).click({ real: true });
  const write = () => app.locator("#project-write:not(:disabled)").click({ real: true });

  async function menu(id: string) {
    await click("menu");
    await click(id);
  }

  function expectDocument(name: string, dirty: boolean, strokes: number, layers: number) {
    return app
      .locator(
        `#draw[data-project-name="${name}"][data-project-dirty="${dirty}"][data-strokes="${strokes}"][data-layers="${layers}"]`,
      )
      .waitFor();
  }

  async function filename(name: string) {
    const field = app.locator("#project-filename");
    await field.focus();
    await field.press("Ctrl+A");
    await field.type(name);
    await skExpect(field).toHaveText(name);
  }

  async function pickOpen(file?: string, fromMenu = false) {
    if (fromMenu) await menu("open-project");
    else await paper.press("Ctrl+O");
    const dialog = await app.waitForDialog();
    assert.equal(dialog.kind, "open");
    await skExpect(app.locator("#project-guard")).toHaveCount(0);
    if (file) await app.answerDialog(dialog.id, path(file));
    else await app.cancelDialog(dialog.id);
  }

  await menu("save-project");
  await filename("Ink study");
  await click("project-choose-folder");
  const folder = await app.waitForDialog();
  assert.equal(folder.kind, "folder");
  await app.answerDialog(folder.id, profile);
  await write();
  await expectDocument(original, false, 3, 2);
  const originalBytes = await readFile(path(original));
  assert.ok(originalBytes.length > 0);

  await paper.press("Ctrl+Shift+S");
  await filename(copy);
  await write();
  await expectDocument(copy, false, 3, 2);
  const firstCopy = await readFile(path(copy));
  await drawStroke(app);
  await expectDocument(copy, true, 4, 2);
  await paper.press("Ctrl+S");
  await expectDocument(copy, false, 4, 2);
  assert.equal((await app.dialogs()).length, 0, "Save writes to the current file");
  assert.ok(!(await readFile(path(copy))).equals(firstCopy), "Ctrl+S must write the new stroke");
  assert.ok((await readFile(path(original))).equals(originalBytes), "Save As keeps the original drawing");

  await menu("save-project-as");
  await filename(original);
  await write();
  await app.locator("#project-replace").waitFor();
  assert.ok(
    (await readFile(path(original))).equals(originalBytes),
    "A pending overwrite cannot change the destination",
  );
  await click("project-cancel-replace");
  await click("project-cancel-as");
  await skExpect(app.locator("#project-save-as")).toHaveCount(0);
  assert.ok((await readFile(path(original))).equals(originalBytes), "Cancelling replacement keeps every original byte");
  await expectDocument(copy, false, 4, 2);

  await pickOpen(original, true);
  await expectDocument(original, false, 3, 2);
  await app.locator('#draw[data-active-layer="layer-2"]').waitFor();
  const svg = await readFile(await exportImageAs(app, "svg", path("reopened-project.svg")), "utf8");
  const rasterSources = (markup: string) => markup.match(/data:image\/png;base64,[A-Za-z0-9+/=]+/g) ?? [];
  const before = rasterSources(await readFile(path("drawing.svg"), "utf8"));
  assert.ok(before.length > 0 && svg.includes("<mask"), "The reopened smudge has a raster coverage mask");
  assert.deepEqual(rasterSources(svg), before, "Opening .kari restores the smudge pixels and coverage");

  await paper.press("Ctrl+Shift+N");
  await expectDocument(original, true, 3, 3);
  await pickOpen();
  await expectDocument(original, true, 3, 3);
  await writeFile(path("broken.kari"), "This is not a KariDraw project.");
  await pickOpen("broken.kari");
  await skExpect(app.locator(".notice")).toHaveText(/^Could not open .*broken\.kari/);
  await skExpect(app.locator("#project-guard")).toHaveCount(0);
  await expectDocument(original, true, 3, 3);

  await paper.press("Ctrl+N");
  await click("project-cancel");
  await expectDocument(original, true, 3, 3);
  await pickOpen(copy);
  await click("project-discard");
  await expectDocument(copy, false, 4, 2);
  assert.ok((await readFile(path(original))).equals(originalBytes), "Discard leaves the saved project intact");

  await drawStroke(app);
  await expectDocument(copy, true, 5, 2);
  await menu("new-drawing");
  await click("project-save-first");
  await expectDocument("Untitled", false, 0, 1);
  await drawStroke(app);
  await expectDocument("Untitled", true, 1, 1);
  await pickOpen(copy);
  await click("project-save-first");
  await click("project-cancel-as");
  await skExpect(app.locator("#project-save-as")).toHaveCount(0);
  await click("project-cancel");
  await expectDocument("Untitled", true, 1, 1);
  await pickOpen(copy);
  await click("project-discard");
  await expectDocument(copy, false, 5, 2);

  await menu("save-project-as");
  await filename(original);
  await write();
  await click("project-replace");
  await expectDocument(original, false, 5, 2);
  await paper.press("Ctrl+N");
  await expectDocument("Untitled", false, 0, 1);
  await pickOpen(original);
  await expectDocument(original, false, 5, 2);

  await drawStroke(app);
  await expectDocument(original, true, 6, 2);
  const external = await decodeProject(originalBytes);
  const paintLayer = external.layers.find((layer) => layer.strokes.length);
  assert.ok(paintLayer);
  paintLayer.opacity = 0.7654321;
  paintLayer.strokes[0]!.points[0]! += 0.013;
  const externalBytes = Buffer.from(await encodeProject(external));
  await writeFile(path(original), externalBytes);
  await paper.press("Ctrl+S");
  await skExpect(app.locator(".notice")).toHaveText(/has changed on disk/);
  await expectDocument(original, true, 6, 2);
  assert.ok((await readFile(path(original))).equals(externalBytes), "Save preserves an external edit");
  await pickOpen(original);
  await click("project-discard");
  await expectDocument(original, false, 3, 2);
}

/** The recovered working copy retains its file binding across a native restart. */
export async function checkProjectRecovery(app: SkApp, profile: string) {
  const clean = app.locator(
    `#draw[data-ready="true"][data-project-name="${original}"][data-project-dirty="false"][data-layers="2"]`,
  );
  await clean.waitFor();
  await app.locator('#draw[data-strokes="3"][data-active-layer="layer-2"]').waitFor();
  const file = join(profile, original);
  const previous = await readFile(file);
  await drawStroke(app);
  await app.locator('#draw[data-project-dirty="true"][data-strokes="4"]').waitFor();
  await app.locator(".surface").press("Ctrl+S");
  await clean.waitFor();
  const updated = await readFile(file);
  assert.ok(!updated.equals(previous), "Save after relaunch writes to the recovered file handle");
  const before = await decodeProject(previous);
  const after = await decodeProject(updated);
  for (const layer of before.layers) {
    const restored = after.layers.find((l) => l.id === layer.id);
    assert.ok(restored);
    assert.equal(restored.opacity, layer.opacity, "Autosave retains unquantized project opacity");
    assert.deepEqual(
      restored.strokes.slice(0, layer.strokes.length),
      layer.strokes,
      "Autosave keeps the exact project geometry and masks",
    );
  }
  await skExpect(app.locator("#project-save-as")).toHaveCount(0);
  assert.equal((await app.dialogs()).length, 0);
}
