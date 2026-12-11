import { TaskQueue } from "skathi:time";
import type { JournalEdit } from "../recording/changes";
import { documentHeader, openBook, readDocument, record, request } from "./database";
import type { DocumentSnapshot } from "./drawing";
import type { StrokeWrite } from "./applyCommand";

function commit(db: IDBDatabase, stores: string[], write: (tx: IDBTransaction) => void) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    try {
      write(tx);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

/** Artwork and its recording outbox commit atomically. Preferences have their own store and retry. */
export function createDocumentStorage(snapshot: () => DocumentSnapshot) {
  const queue = new TaskQueue({ concurrency: 1 });
  const unsaved = new Map<number, JournalEdit>();
  const acknowledged = new Map<number, number>();
  const pruned = new Map<number, number>();
  let db: IDBDatabase | undefined;
  let closed = false;
  let writes: StrokeWrite[] = [];
  let documentChanged = false;
  let pendingPrefs: unknown;
  let loadedPrefs: unknown;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function schedule() {
    if (timer === undefined) timer = setTimeout(() => void flush(), 400);
  }

  function persist(write?: StrokeWrite) {
    if (write?.kind === "wipe") writes = [];
    if (write) writes.push(write);
    documentChanged = true;
    schedule();
  }

  const dirtyDocument = () => documentChanged || unsaved.size > 0 || acknowledged.size > 0;
  const dirty = () => dirtyDocument() || pendingPrefs !== undefined;

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    return queue.run(async () => {
      const [documentSaved, prefsSaved] = await Promise.all([writeDocument(), writePrefs()]);
      return documentSaved && prefsSaved;
    });
  }

  async function writePrefs() {
    if (pendingPrefs === undefined) return true;
    if (!db) return false;
    const value = pendingPrefs;
    pendingPrefs = undefined;
    try {
      await commit(db, ["prefs"], (tx) => tx.objectStore("prefs").put(value, "current"));
      return true;
    } catch {
      if (pendingPrefs === undefined) pendingPrefs = value;
      return false;
    }
  }

  async function writeDocument(): Promise<boolean> {
    if (!dirtyDocument()) return true;
    if (!db) return false;
    const batch = writes;
    const doc = documentChanged ? documentHeader(snapshot()) : undefined;
    const additions = [...unsaved.values()];
    const confirmations = [...acknowledged];
    writes = [];
    unsaved.clear();
    acknowledged.clear();
    documentChanged = false;
    try {
      await commit(db, ["strokes", "document", "recordingOutbox"], (tx) => {
        const strokes = tx.objectStore("strokes");
        for (const w of batch) {
          if (w.kind === "wipe") strokes.clear();
          else if (w.kind === "put") strokes.put({ ...w.stroke, layer: w.layer }, [w.layer, w.stroke.seq]);
          else if (w.kind === "delete") strokes.delete([w.layer, w.seq]);
          else strokes.delete(IDBKeyRange.bound([w.layer, -Infinity], [w.layer, Infinity]));
        }
        if (doc) tx.objectStore("document").put(doc, "current");
        const journal = tx.objectStore("recordingOutbox");
        for (const edit of additions) journal.put(edit, [edit.generation, edit.revision]);
        for (const [generation, last] of confirmations)
          journal.delete(IDBKeyRange.bound([generation, 0], [generation, last]));
      });
      return true;
    } catch {
      writes = [...batch, ...writes];
      documentChanged ||= doc !== undefined;
      for (const edit of additions) {
        if (edit.revision > (pruned.get(edit.generation) ?? -1)) unsaved.set(edit.revision, edit);
      }
      for (const [generation, last] of confirmations)
        acknowledged.set(generation, Math.max(last, acknowledged.get(generation) ?? 0));
      return false;
    }
  }

  async function open() {
    try {
      const database = await openBook();
      if (closed) {
        database.close();
        return;
      }
      db = database;
      const { prefs, snapshot, upgrades, migrateHeader } = await readDocument(db);
      if (closed) return;
      loadedPrefs = prefs;
      for (const upgrade of upgrades) persist(upgrade);
      if (migrateHeader) persist();
      return snapshot;
    } catch {
      db?.close();
      db = undefined;
    }
  }

  async function close() {
    closed = true;
    try {
      await flush();
    } finally {
      db?.close();
      db = undefined;
    }
  }

  return {
    open,
    close,
    available: () => db !== undefined,
    dirty,
    persist,
    flush,
    prefs: () => loadedPrefs,
    savePrefs(value: unknown) {
      pendingPrefs = value;
      schedule();
    },
    enqueue(edit: JournalEdit) {
      unsaved.set(edit.revision, edit);
      schedule();
    },
    async journalEdits(generation: number, after: number): Promise<JournalEdit[]> {
      if (!db) return [...unsaved.values()].filter((e) => e.generation === generation && e.revision > after);
      if (!(await queue.run(writeDocument)))
        throw new Error("Draw could not save the document changes. Free some storage and retry.");
      const rows = await request(
        db
          .transaction("recordingOutbox")
          .objectStore("recordingOutbox")
          .getAll(IDBKeyRange.bound([generation, after + 1], [generation, Infinity])),
      );
      return rows.filter(
        (e): e is JournalEdit =>
          record(e) &&
          e.generation === generation &&
          Number.isSafeInteger(e.revision) &&
          typeof e.at === "number" &&
          Number.isFinite(e.at) &&
          record(e.action) &&
          typeof e.action.kind === "string",
      );
    },
    acknowledge(generation: number, last: number) {
      if ((pruned.get(generation) ?? -1) >= last) return;
      pruned.set(generation, last);
      for (const [n, edit] of unsaved) if (edit.generation === generation && n <= last) unsaved.delete(n);
      acknowledged.set(generation, Math.max(last, acknowledged.get(generation) ?? 0));
      schedule();
    },
  };
}
