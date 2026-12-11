import { onBeforeUnmount, onMounted, shallowRef } from "vue";
import { appWindow } from "skathi:app";
import { sleep } from "skathi:time";
import { createDrawing } from "./document/drawing";
import { createDocumentStorage } from "./document/storage";
import type { ProjectBinding } from "./document/fileBinding";

export function useSketchbook() {
  const drawing = createDrawing((write) => storage.persist(write));
  const { snapshot, restore, ...book } = drawing;
  const projectFile = shallowRef<ProjectBinding>();
  const storage = createDocumentStorage(() => ({ ...snapshot(), file: projectFile.value }));
  let disposed = false;
  let closing = false;
  let approved = false;
  let warnedRevision: number | undefined;
  let flushExtra: (() => Promise<void>) | undefined;
  let closeWarning: ((message: string) => void) | undefined;

  onMounted(async () => {
    const saved = await storage.open();
    if (disposed) return;
    if (saved) {
      restore(saved);
      projectFile.value = saved.file;
    }
    book.ready.value = true;
  });

  async function closeRequested(event: Event) {
    if (approved || warnedRevision === book.revision()) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      warnedRevision = book.revision();
      closeWarning?.("Draw is still saving. Close again to leave before it finishes.");
    }, 3000);
    try {
      while (!timedOut) {
        if (book.documentBusy.value) {
          await sleep(16);
          continue;
        }
        const at = book.revision();
        await flushExtra?.();
        const saved = await storage.flush();
        if (!saved && storage.available()) {
          if (!timedOut) {
            warnedRevision = book.revision();
            closeWarning?.("Draw could not finish saving. Close again to leave.");
          }
          return;
        }
        if (!storage.available() || (!book.documentBusy.value && !storage.dirty() && at === book.revision())) {
          approved = true;
          appWindow.close();
          return;
        }
      }
    } catch {
      warnedRevision = book.revision();
      closeWarning?.("Draw could not finish saving. Close again to leave.");
    } finally {
      clearTimeout(timeout);
      closing = false;
    }
  }

  appWindow.addEventListener("close-requested", closeRequested);
  onBeforeUnmount(() => {
    disposed = true;
    appWindow.removeEventListener("close-requested", closeRequested);
    void storage.close();
  });

  return {
    ...book,
    projectFile,
    bindProject(binding?: ProjectBinding) {
      projectFile.value = binding;
      storage.persist();
    },
    flush: storage.flush,
    prefs: storage.prefs,
    savePrefs: storage.savePrefs,
    enqueue: storage.enqueue,
    journalEdits: storage.journalEdits,
    acknowledge: storage.acknowledge,
    onFlush(fn: () => Promise<void>, warning?: (message: string) => void) {
      flushExtra = fn;
      closeWarning = warning;
    },
  };
}
