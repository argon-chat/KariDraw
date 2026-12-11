import { ref } from "vue";
import { INK, PAPER } from "../model";
import type { useSurface } from "../surface";
import type { useSketchbook } from "../sketchbook";
import { toSvg } from "../export/svg";
import type { usePreferences } from "./preferences";
import type { useEditorChrome } from "./chrome";
import { downloadBlob } from "../platform/fileWrites";

export function useImageExport(
  book: ReturnType<typeof useSketchbook>,
  surface: ReturnType<typeof useSurface>,
  prefs: ReturnType<typeof usePreferences>,
  chrome: ReturnType<typeof useEditorChrome>,
) {
  const { layers } = book;
  const { paper, exportFormat, effectiveExportScale, exportPattern } = prefs;
  const { dark, notify, open } = chrome;
  const busy = ref(false);
  async function exportImage(action: "save" | "copy", format = exportFormat.value) {
    if (busy.value) return;
    const bounds = surface.exportBounds();
    if (!bounds) {
      notify("Nothing to export yet");
      return;
    }
    if (action === "copy" && format === "svg") format = "png";
    busy.value = true;
    try {
      const svg = format === "svg";
      const background = format !== "transparent";
      const pattern = background && exportPattern.value && paper.value !== "plain";
      let blob: Blob | null;
      if (svg) {
        const mode = dark.value ? "dark" : "light";
        const text = await toSvg(layers.value, {
          bounds,
          ink: INK[mode],
          paper: PAPER[mode],
          background,
          pattern: pattern ? paper.value : null,
          patternOpacity: dark.value ? 0.16 : 0.2,
          clipToCanvas: !!book.canvasSize.value,
        });
        blob = new Blob([text], { type: "image/svg+xml" });
      } else blob = await surface.exportPng(effectiveExportScale.value, background, pattern, bounds);
      if (!blob) return;
      if (action === "save") {
        const title = book.projectFile.value?.handle.name.replace(/\.kari$/i, "") || "Drawing";
        downloadBlob(blob, title + (svg ? ".svg" : ".png"));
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
