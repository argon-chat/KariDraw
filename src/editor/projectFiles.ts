import { computed, ref, shallowRef, watch, type Ref } from "vue";
import { appWindow } from "skathi:app";
import { isBlankDrawing } from "../document/drawing";
import { DEFAULT_CANVAS, sameCanvasSize } from "../document/canvas";
import { encodeProject } from "../document/projectFile";
import type { Paper } from "../model";
import { existingFile, fileErrorIs } from "../platform/fileWrites";
import {
  chooseProjectFolder,
  pickProject,
  projectFilename,
  writableProject,
  writeProjectFile,
  type OpenedProject,
  type ProjectTarget,
} from "../platform/projectHandles";
import type { useRecordingSession } from "../recording/session";
import { poppyStudy } from "../sample";
import type { useSketchbook } from "../sketchbook";
import type { useSurface } from "../surface";
import type { useEditorChrome } from "./chrome";

type Switch = { kind: "new" | "sample" } | { kind: "open"; file: OpenedProject };
type Dialog = "guard" | "save-as" | "replace";

export function useProjectFiles(
  book: ReturnType<typeof useSketchbook>,
  surface: ReturnType<typeof useSurface>,
  paper: Ref<Paper>,
  session: ReturnType<typeof useRecordingSession>,
  chrome: ReturnType<typeof useEditorChrome>,
) {
  const busy = ref(false);
  const dialog = ref<Dialog | null>(null);
  const filename = ref("");
  const folder = shallowRef<FileSystemDirectoryHandle>();
  const error = ref("");
  const binding = book.projectFile;
  const startingPaper = ref(paper.value);
  watch(
    book.ready,
    (ready) => {
      if (ready) startingPaper.value = paper.value;
    },
    { once: true },
  );
  const name = computed(() => binding.value?.handle.name ?? "Untitled");
  const dirty = computed(() => {
    const saved = binding.value;
    return saved
      ? book.contentState.value !== saved.state || book.active.value !== saved.active || paper.value !== saved.paper
      : paper.value !== startingPaper.value ||
          !sameCanvasSize(book.canvasSize.value, DEFAULT_CANVAS) ||
          !isBlankDrawing(book.layers.value);
  });
  const available = computed(
    () =>
      book.ready.value &&
      session.ready.value &&
      !session.player.loaded.value &&
      !session.busy.value &&
      !book.documentBusy.value &&
      !surface.drawing.value &&
      !surface.panning.value &&
      !dialog.value,
  );
  const canOpen = computed(() => available.value && !session.active.value);
  const validName = computed(() => projectFilename(filename.value));
  let pending: Switch | undefined;
  let overwrite: ProjectTarget | undefined;

  watch(
    [name, dirty],
    ([title, changed]) => {
      appWindow.title = `${changed ? "* " : ""}${title} — KariDraw`;
    },
    { immediate: true },
  );

  async function work<T>(action: () => Promise<T>) {
    if (busy.value || book.documentBusy.value) return;
    error.value = "";
    busy.value = true;
    book.documentBusy.value = true;
    try {
      return await action();
    } catch (cause) {
      if (!fileErrorIs(cause, "AbortError")) {
        const message = cause instanceof Error ? cause.message : "The file operation failed.";
        if (dialog.value) error.value = message;
        else chrome.notify(message);
      }
    } finally {
      book.documentBusy.value = false;
      busy.value = false;
    }
  }

  function applySwitch() {
    const next = pending;
    if (!next) return;
    surface.clearSelection();
    if (next.kind === "open") {
      const { project, handle, size, modified } = next.file;
      if (!book.startDocument(project.layers, project.active, project.canvasSize ?? null)) return;
      paper.value = project.paper;
      book.bindProject({
        handle,
        size,
        modified,
        state: book.contentState.value,
        active: project.active,
        paper: project.paper,
      });
      surface.fitContent(project.layers, 0);
      chrome.notify(`Opened ${handle.name}`);
    } else {
      const layers =
        next.kind === "sample"
          ? poppyStudy(book.nextSeq)
          : [{ id: "layer-1", name: "Layer 1", visible: true, opacity: 1, strokes: [] }];
      const active = layers.at(-1);
      if (!active || !book.startDocument(layers, active.id, DEFAULT_CANVAS)) return;
      book.bindProject();
      startingPaper.value = paper.value;
      surface.fitContent(layers, 0);
    }
    pending = undefined;
    dialog.value = null;
    error.value = "";
  }

  function requestSwitch(next: Switch) {
    if (!available.value) return;
    chrome.dismiss();
    pending = next;
    error.value = "";
    if (dirty.value) dialog.value = "guard";
    else applySwitch();
  }

  async function open() {
    if (!canOpen.value) return;
    chrome.dismiss();
    const file = await work(pickProject);
    if (file) requestSwitch({ kind: "open", file });
  }

  function showSaveAs() {
    overwrite = undefined;
    filename.value = binding.value?.handle.name ?? "Untitled.kari";
    error.value = "";
    dialog.value = "save-as";
  }

  async function chooseFolder() {
    const selected = await work(() => chooseProjectFolder(folder.value ?? binding.value?.handle));
    if (selected) folder.value = selected;
  }

  async function write(target: ProjectTarget | null, directory?: FileSystemDirectoryHandle, newName?: string) {
    const active = book.active.value;
    const state = book.contentState.value;
    const background = paper.value;
    const bytes = await encodeProject({
      layers: book.layers.value,
      active,
      paper: background,
      canvasSize: book.canvasSize.value,
    });
    if (!target) {
      if (!directory || !newName) throw new Error("Choose a folder and file name.");
      // Encode first. Recheck after encoding in case another writer just created this name.
      if (await existingFile(directory, newName))
        throw new Error("A file with this name just appeared. Choose Save again to review it.");
      const handle = await directory.getFileHandle(newName, { create: true });
      const initial = await handle.getFile();
      if (initial.size) throw new Error("The new file already contains data. Choose Save again to review it.");
      target = { handle, size: initial.size, modified: initial.lastModified };
    }
    const saved = await writeProjectFile(target, bytes);
    return { ...saved, state, active, paper: background };
  }

  async function finishSave(saved: Awaited<ReturnType<typeof write>> | undefined) {
    if (!saved) return;
    book.bindProject(saved);
    chrome.notify(`Saved ${saved.handle.name}`);
    overwrite = undefined;
    if (pending?.kind === "open") {
      // Save-first can target the same file we read before displaying the unsaved-changes dialog.
      const opening = pending.file.handle;
      const same = await work(() => saved.handle.isSameEntry(opening));
      if (same === undefined) return;
      if (same) pending = undefined;
    }
    if (pending) applySwitch();
    else dialog.value = null;
  }

  async function save(as = false) {
    if (!available.value && !(dialog.value === "guard" && !busy.value)) return;
    chrome.dismiss();
    const current = binding.value;
    if (as || !current) return showSaveAs();
    const saved = await work(async () => {
      await writableProject(current.handle);
      return write(current);
    });
    await finishSave(saved);
  }

  async function submit() {
    const location = folder.value;
    const next = validName.value;
    if (dialog.value !== "save-as" || !location || !next) return;
    const saved = await work(async () => {
      const existing = await existingFile(location, next);
      if (existing) {
        const file = await existing.getFile();
        overwrite = { handle: existing, modified: file.lastModified, size: file.size };
        dialog.value = "replace";
        return;
      }
      return write(null, location, next);
    });
    await finishSave(saved);
  }

  async function replace() {
    const target = overwrite;
    if (dialog.value !== "replace" || !target) return;
    await finishSave(await work(() => write(target)));
  }

  function cancel() {
    if (busy.value) return;
    error.value = "";
    if (dialog.value === "replace") {
      overwrite = undefined;
      dialog.value = "save-as";
    } else if (dialog.value === "save-as" && pending) dialog.value = "guard";
    else {
      pending = undefined;
      dialog.value = null;
    }
  }

  return {
    name,
    dirty,
    busy,
    dialog,
    filename,
    validName,
    folder,
    error,
    available,
    canOpen,
    open,
    save,
    chooseFolder,
    submit,
    replace,
    cancel,
    discard: applySwitch,
    newDrawing: () => requestSwitch({ kind: "new" }),
    loadSample: () => requestSwitch({ kind: "sample" }),
  };
}
