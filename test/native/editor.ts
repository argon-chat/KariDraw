import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, readPng, type SkApp } from "@skathi-native/test";
import { exportImageAs } from "./exports";
import { checkCanvasSize } from "./canvasSize";
import { checkImageImport } from "./imageImport";
import { checkLayerOrder } from "./layers";
import { checkProjectRecovery, checkProjects } from "./projects";

// Drives a real Skathi window. The disposable profile also lets a second launch verify persistence.
const profile = await mkdtemp(join(tmpdir(), "karidraw-editor-"));
const packaged = process.argv.includes("--packaged") ? { packaged: "KariDraw", exe: "dist/debug/KariDraw.exe" } : {};
const start = (window: [number, number]) =>
  launch({ app: ".", label: "editor", window, scale: 1, env: { SK_DATA_DIR: profile }, ...packaged });
let app: SkApp | undefined;

async function exercise(editor: SkApp) {
  const click = (id: string) => editor.locator("#" + id).click();
  const ready = (attrs: string) => editor.locator("#draw" + attrs).waitFor();
  const pen = (kind: string, x: number, y: number, pressure = 0.65) => editor.send("pen", { kind, x, y, pressure });
  const paper = editor.locator(".surface");
  await ready('[data-ready="true"][data-paper="plain"]');
  await checkLayerOrder(editor);
  await click("swatch-custom");
  await click("toggle-swatches");
  await click("swatch-1");
  await ready('[data-color="#3B82F6"]');
  await editor.locator('#recent-0[aria-label="#3B82F6"]').waitFor();
  await click("swatch-custom");

  await click("tool-brush");
  await pen("down", 230, 200);
  await editor.send("pen", {
    kind: "move",
    fromX: 230,
    fromY: 200,
    x: 470,
    y: 240,
    fromPressure: 0.25,
    pressure: 0.9,
    steps: 24,
    interval: 2,
  });
  await pen("up", 470, 240, 0);
  await ready('[data-strokes="1"][data-last-tool="brush"]');
  await paper.press("v");
  await pen("down", 230, 200);
  await pen("move", 270, 250);
  await pen("up", 270, 250, 0);
  await ready('[data-selected="1"]');
  await click("undo");

  await click("tool-lasso-fill");
  await pen("down", 260, 305);
  await pen("move", 470, 305);
  await pen("move", 470, 415);
  await pen("move", 260, 415);
  await pen("up", 260, 305, 0);
  await ready('[data-strokes="2"][data-last-tool="lasso-fill"]');
  const saved = readPng(await exportImageAs(editor, "transparent", join(profile, "drawing.png")));
  const painted = saved.count(
    { x: 0, y: 0, w: saved.width, h: saved.height },
    (_, [r, g, b]) => b > 180 && b > r + 60 && b > g + 40,
  );
  assert.ok(painted > 1_000, "The PNG must contain the filled blue polygon");

  await paper.press("d");
  await pen("down", 450, 350);
  await pen("move", 470, 350);
  await pen("move", 500, 350);
  await pen("up", 510, 350, 0);
  await ready('[data-strokes="3"][data-last-tool="smudge"]');
  await click("layers");
  await click("add-layer");
  await click("lower-layer");
  await ready('[data-active-layer="layer-2"][data-layers="2"]');
  assert.equal(await editor.eval('document.querySelector(".layers li")?.getAttribute("data-layer-id")'), "layer-1");
  await click("layers");
  await click("swatch-custom");
  await click("toggle-swatches");
  await click("swatch-2");
  await ready('[data-color="#FF5A52"]');
  await editor.expectNoErrors();
}

async function closeNormally(editor: SkApp) {
  // Closing through the OS flushes recent edits and the binding to the editable file.
  // Devtools pointer injection does not send the Win32 non-client caption message.
  const close = Bun.spawn([
    "powershell.exe",
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `if (!(Get-Process -Id ${editor.pid}).CloseMainWindow()) { exit 1 }`,
  ]);
  assert.equal(await close.exited, 0, "Close the test window through the OS");
  if (editor.child.exitCode === null)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Editor did not finish saving and close")), 10_000);
      editor.child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
}

try {
  app = await start([1200, 800]);
  await exercise(app);
  await closeNormally(app);
  await app.close();
  app = await start([520, 600]);
  await app
    .locator('#draw[data-ready="true"][data-active-layer="layer-2"][data-strokes="3"][data-color="#FF5A52"]')
    .waitFor();
  const svg = await readFile(await exportImageAs(app, "svg", join(profile, "drawing.svg")), "utf8");
  assert.ok(
    svg.includes("data:image/png;base64,") && svg.includes("<mask"),
    "Reloaded smudge includes its PNG and coverage mask in SVG",
  );
  await app.locator('#quick-colour-0[aria-label="Use #3B82F6"]').click();
  await app.locator("#swatch-custom").click();
  await app.locator('#recent-0[aria-label="#3B82F6"]').waitFor();
  await app.locator('#recent-1[aria-label="#FF5A52"]').waitFor();
  await app.locator("#swatch-custom").click();
  await app.locator("#paint-tools").click();
  await app.locator("#paint-karidraw-spray").click();
  await app.locator('#draw[data-tool="spray"]').waitFor();
  await checkProjects(app, profile);
  await app.expectNoErrors();
  await closeNormally(app);
  await app.close();
  app = await start([520, 600]);
  await checkProjectRecovery(app, profile);
  await checkCanvasSize(app, profile);
  await checkImageImport(app, profile);
  await app.expectNoErrors();
  console.log(
    "Native editor passed at both window sizes, including pen input, canvas sizing, image import, GPU export and project recovery.",
  );
} catch (error) {
  console.error(error);
  if (app && !app.closed)
    console.error(
      (await app.logs().catch(() => undefined))?.entries.filter(
        (entry) => entry.kind === "error" || entry.kind === "warn",
      ),
    );
  throw error;
} finally {
  const child = app?.child;
  const exited =
    child && child.exitCode === null && child.signalCode === null
      ? new Promise<void>((resolve) => child.once("exit", () => resolve()))
      : undefined;
  await app?.close();
  await exited;
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
}
