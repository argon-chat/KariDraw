import type { CanvasSize } from "../document/canvas";
import { remainingRasterPixels } from "../document/rasterLimits";
import type { Point } from "../geometry";
import type { RasterPatch, Stroke } from "../model";
import { fileErrorIs } from "../platform/fileWrites";
import { decodeImportedImage } from "../platform/importImages";
import { IMPORT_IMAGE_TYPES } from "../platform/importFormats";
import type { useSketchbook } from "../sketchbook";
import type { useSurface } from "../surface";
import type { useEditorChrome } from "./chrome";

function placeImage(patch: RasterPatch, sheet: CanvasSize | null, centre: Point): Stroke {
  const scale = sheet ? Math.min(1, sheet.width / patch.width, sheet.height / patch.height) : 1;
  const w = patch.width * scale,
    h = patch.height * scale;
  const x = (sheet ? 0 : centre.x) - w / 2,
    y = (sheet ? 0 : centre.y) - h / 2;
  const points = [x, y, 1, 0, 0, 0, 0, x + w, y, 1, 0, 0, 0, 0, x + w, y + h, 1, 0, 0, 0, 0, x, y + h, 1, 0, 0, 0, 0];
  return {
    seq: 0,
    tool: "bucket",
    color: "#FFFFFF",
    width: 1,
    points,
    patch: { ...patch, transform: [scale, 0, 0, scale, x, y] },
  };
}

export function useImageImport(
  book: ReturnType<typeof useSketchbook>,
  surface: ReturnType<typeof useSurface>,
  chrome: ReturnType<typeof useEditorChrome>,
  allowed: () => boolean,
  checkRecording?: (pixels: number, pngBytes: number) => Promise<void>,
) {
  type Source = File | FileSystemFileHandle;
  async function addSource(source: Source, pixelsLeft: number) {
    const file = "getFile" in source ? await source.getFile() : source;
    const patch = await decodeImportedImage(file, pixelsLeft);
    const pixels = patch.width * patch.height;
    await checkRecording?.(pixels, patch.png.length);
    const stroke = placeImage(patch, book.canvasSize.value, surface.centre());
    const name = file.name.replace(/\.[^.]+$/, "").trim() || "Image";
    // The document command checks the same lock. Release it and commit in one turn.
    book.documentBusy.value = false;
    try {
      if (!book.insertImageLayer(name, [stroke])) throw new Error("The new image layer could not be added.");
      surface.clearSelection();
      return pixels;
    } finally {
      book.documentBusy.value = true;
    }
  }

  async function importFiles(select: () => Promise<readonly Source[]>) {
    if (book.documentBusy.value || !allowed()) return;
    chrome.dismiss();
    book.documentBusy.value = true;
    try {
      const sources = await select();
      let pixelsLeft = remainingRasterPixels(book.layers.value);
      const imported: string[] = [],
        messages: string[] = [];
      for (const source of sources) {
        try {
          pixelsLeft -= await addSource(source, pixelsLeft);
          imported.push(source.name);
        } catch (error) {
          const reason = error instanceof Error ? error.message : "The image could not be decoded.";
          messages.push(`Could not import ${source.name || "image"}. ${reason}`);
        }
      }
      if (imported.length) {
        const label = imported.length === 1 ? imported[0] : imported.length + " images";
        messages.unshift(`Imported ${label}`);
      }
      if (messages.length) chrome.notify(messages.join(" · "));
    } catch (error) {
      if (!fileErrorIs(error, "AbortError")) {
        const reason = error instanceof Error ? error.message : "The file selection failed.";
        chrome.notify(`Could not open the image picker. ${reason}`);
      }
    } finally {
      book.documentBusy.value = false;
    }
  }

  const choose = () =>
    importFiles(() =>
      showOpenFilePicker({
        types: IMPORT_IMAGE_TYPES,
        id: "karidraw-images",
        multiple: true,
        title: "Import images",
      }),
    );
  return { choose, drop: (files: readonly File[]) => importFiles(async () => files) };
}
