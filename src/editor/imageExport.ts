import { ref } from "vue";
import { INK, PAPER } from "../model";
import type { useSurface } from "../surface";
import type { useSketchbook } from "../sketchbook";
import { toSvg } from "../export/svg";
import type { usePreferences } from "./preferences";
import type { useEditorChrome } from "./chrome";

async function writeFile(handle: FileSystemFileHandle, blob: Blob) {
  const writer = await handle.createWritable();
  try {
    await writer.write(blob);
    await writer.close();
  } catch (e) {
    await writer.abort().catch(() => {});
    throw e;
  }
}

export function useImageExport(
  book: ReturnType<typeof useSketchbook>,
  surface: ReturnType<typeof useSurface>,
  prefs: ReturnType<typeof usePreferences>,
  chrome: ReturnType<typeof useEditorChrome>,
) {
  const { layers } = book;
  const { paper, exportFormat, exportScale, exportPattern } = prefs;
  const { dark, notify, open } = chrome;
  const busy = ref(false);
  async function exportImage(action: "save" | "copy", format = exportFormat.value) {
    if (busy.value) return;
    if (!surface.hasContent()) {
      notify("Nothing to export yet");
      return;
    }
    if (action === "copy" && format === "svg") format = "png";
    busy.value = true;
    try {
      const svg = format === "svg";
      const target =
        action === "save"
          ? await showSaveFilePicker({
              id: "skathi-draw",
              suggestedName: svg ? "Drawing.svg" : "Drawing.png",
              types: [
                svg
                  ? { description: "SVG image", accept: { "image/svg+xml": [".svg"] } }
                  : { description: "PNG image", accept: { "image/png": [".png"] } },
              ],
            })
          : null;
      const background = format !== "transparent";
      const pattern = background && exportPattern.value && paper.value !== "plain";
      let blob: Blob | null;
      if (svg) {
        const b = surface.bounds();
        if (!b) return;
        const mode = dark.value ? "dark" : "light";
        const text = await toSvg(layers.value, {
          bounds: { minX: b.minX - 32, minY: b.minY - 32, maxX: b.maxX + 32, maxY: b.maxY + 32 },
          ink: INK[mode],
          paper: PAPER[mode],
          background,
          pattern: pattern ? paper.value : null,
          patternOpacity: dark.value ? 0.16 : 0.2,
        });
        blob = new Blob([text], { type: "image/svg+xml" });
      } else blob = await surface.exportPng(exportScale.value, background, pattern);
      if (!blob) return;
      if (target) {
        await writeFile(target, blob);
        notify(`Saved ${target.name}`);
      } else {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        notify("Copied to the clipboard");
      }
      open.value = null;
    } catch (e) {
      if (!(e && typeof e === "object" && "name" in e && e.name === "AbortError"))
        notify(e instanceof Error ? e.message : "The image could not be made");
    } finally {
      busy.value = false;
    }
  }
  return { busy, exportImage };
}
