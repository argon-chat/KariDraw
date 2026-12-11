import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { SkApp } from "@skathi-native/test";

type Format = "png" | "transparent" | "svg";

async function downloadDialog(editor: SkApp, format: Format) {
  await editor.locator("#export").click();
  await editor.locator("#format-" + format).click();
  await editor.locator("#export-save").click();
  const dialog = await editor.waitForDialog();
  assert.equal(dialog.what, "download");
  assert.equal(dialog.kind, "save");
  return dialog;
}

async function savedBytes(path: string, timeout: number) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try {
      const bytes = await readFile(path);
      if (bytes.length) return bytes;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await Bun.sleep(25);
  }
  throw new Error("The native download did not write " + path);
}

export async function exportImageAs(editor: SkApp, format: Format, path: string) {
  const dialog = await downloadDialog(editor, format);
  await editor.answerDialog(dialog.id, path);
  const saved = await savedBytes(path, editor.timeout);
  const next = await downloadDialog(editor, format);
  await editor.cancelDialog(next.id);
  assert.ok((await readFile(path)).equals(saved), "Cancelling export preserves the previously saved image");
  return path;
}
