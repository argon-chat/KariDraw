import assert from "node:assert/strict";
import type { SkApp } from "@skathi-native/test";

/** Exercise native hit testing and pointer capture before the first stroke. */
export async function checkLayerOrder(app: SkApp) {
  const stack = ".layers .row";
  const center = async (id: string, part: string) => {
    const node = await app.locator(`${stack}[data-layer-id="${id}"] ${part}`).waitFor();
    const { x, y, w, h } = node.bounds!;
    return { x: Math.round(x + w / 2), y: Math.round(y + h / 2) };
  };
  const order = () =>
    app.eval(
      `Array.from(document.querySelectorAll("${stack}")).map(row => row.getAttribute("data-layer-id")).join(",")`,
    );
  const active = () => app.eval('document.querySelector(".layers .active")?.getAttribute("data-layer-id")');

  await app.locator("#layers").click();
  await app.locator("#add-layer").click({ real: true });
  await app.locator(`${stack}[data-layer-id="layer-2"]`).waitFor();
  assert.equal(await order(), "layer-2,layer-1");

  let start = await center("layer-1", ".layer-name");
  let end = await center("layer-2", ".layer-name");
  await app.send("pen", { kind: "down", ...start, pressure: 0.6 });
  await app.send("pen", { kind: "move", ...end, pressure: 0.7 });
  await app.send("pen", { kind: "up", ...end, pressure: 0 });
  assert.equal(await order(), "layer-1,layer-2", "dragging an inactive layer by name reorders it");
  assert.equal(await active(), "layer-2", "the drawing stays on the active layer");

  start = await center("layer-1", ".grip");
  end = await center("layer-2", ".grip");
  await app.send("touch", { kind: "start", ...start, id: 22 });
  await app.send("touch", { kind: "move", ...end, id: 22 });
  await app.locator(".layers .insertion").waitFor();
  await app.send("touch", { kind: "cancel", ...end, id: 22 });
  assert.equal(await order(), "layer-1,layer-2", "cancel discards the preview");
  await app.send("mouse", { kind: "down", ...start, button: 0 });
  await app.send("mouse", { kind: "up", ...end, button: 0 });
  assert.equal(await order(), "layer-2,layer-1", "a fast drop uses the release position");

  await app.locator("#delete-layer").click({ real: true });
  assert.equal(await order(), "layer-1");
  assert.equal(await active(), "layer-1");
  await app.locator("#layers").click();
}
