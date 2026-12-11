import { BLEND_MODES, isColor, isTool, STRIDE, type Layer, type Stroke } from "../model";
import { canonicalStroke, fraction16 } from "../precision";
import { upgradeRaster } from "../platform/rasterImages";
import type { StrokeWrite } from "./applyCommand";
import type { DocumentSnapshot } from "./drawing";
import { isProjectBinding, type ProjectBinding } from "./fileBinding";
import { validCanvasSize, type CanvasSize } from "./canvas";

interface StrokeRecord extends Stroke {
  layer: string;
}

interface DocumentRecord {
  version: 1 | 2;
  revision?: number;
  state?: number;
  file?: ProjectBinding;
  canvasSize?: CanvasSize | null;
  layers: (Omit<Layer, "strokes" | "opacity"> & { opacity?: number })[];
  active: string;
  seq: number;
}

export function record(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object";
}

const unit = (v: unknown) => v === undefined || (typeof v === "number" && v >= 0 && v <= 1);

function strokeRecord(v: unknown): v is StrokeRecord {
  return (
    record(v) &&
    typeof v.layer === "string" &&
    Number.isInteger(v.seq) &&
    isTool(v.tool) &&
    isColor(v.color) &&
    typeof v.width === "number" &&
    v.width > 0 &&
    unit(v.opacity) &&
    (v.shape === undefined || typeof v.shape === "boolean") &&
    Array.isArray(v.points) &&
    v.points.length > 0 &&
    v.points.length % STRIDE === 0 &&
    v.points.every(Number.isFinite)
  );
}

function documentRecord(v: unknown): v is DocumentRecord {
  return (
    record(v) &&
    (v.version === 1 || v.version === 2) &&
    typeof v.active === "string" &&
    Number.isInteger(v.seq) &&
    Array.isArray(v.layers) &&
    (v.revision === undefined ||
      (typeof v.revision === "number" && Number.isSafeInteger(v.revision) && v.revision >= 0)) &&
    v.layers.length > 0 &&
    v.layers.every(
      (l: unknown) =>
        record(l) &&
        typeof l.id === "string" &&
        typeof l.name === "string" &&
        typeof l.visible === "boolean" &&
        unit(l.opacity) &&
        (l.blendMode === undefined || BLEND_MODES.some((m) => m === l.blendMode)) &&
        (l.clipping === undefined || typeof l.clipping === "boolean") &&
        (l.alphaLocked === undefined || typeof l.alphaLocked === "boolean"),
    )
  );
}

export const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

export function openBook(): Promise<IDBDatabase> {
  const open = indexedDB.open("skathi-draw-ink", 3);
  open.onupgradeneeded = (e) => {
    const db = open.result;
    if (e.oldVersion < 1) {
      db.createObjectStore("strokes");
      db.createObjectStore("document");
    }
    if (e.oldVersion < 2) db.createObjectStore("prefs");
    if (e.oldVersion < 3) db.createObjectStore("recordingOutbox");
  };
  return request(open);
}

export function documentHeader(snapshot: DocumentSnapshot): DocumentRecord {
  return {
    version: 2,
    revision: snapshot.revision,
    state: snapshot.state,
    ...(snapshot.file && { file: snapshot.file }),
    ...(snapshot.canvasSize !== undefined && { canvasSize: snapshot.canvasSize }),
    layers: snapshot.layers.map(({ strokes: _strokes, ...properties }) => properties),
    active: snapshot.active,
    seq: snapshot.seq,
  };
}

export async function readDocument(database: IDBDatabase) {
  const tx = database.transaction(["strokes", "document", "prefs"]);
  const [doc, rows, prefs] = await Promise.all([
    request(tx.objectStore("document").get("current")),
    request(tx.objectStore("strokes").getAll()),
    request(tx.objectStore("prefs").get("current")),
  ]);
  const upgrades: StrokeWrite[] = [];
  if (!documentRecord(doc)) return { prefs, upgrades };
  const byLayer = new Map<string, Stroke[]>();
  const layers = doc.layers.map((layer) => {
    const strokes = byLayer.get(layer.id) ?? [];
    byLayer.set(layer.id, strokes);
    const opacity = layer.opacity ?? 1;
    return { ...layer, opacity: doc.version === 1 ? fraction16(opacity) : opacity, strokes };
  });
  let top = doc.seq;
  for (const row of rows) {
    if (!strokeRecord(row)) continue;
    const { layer, ...stroke } = row;
    top = Math.max(top, stroke.seq + 1);
    const strokes = byLayer.get(layer);
    if (!strokes) continue;
    const upgraded = await upgradeRaster(stroke);
    const restored = doc.version === 1 ? canonicalStroke(upgraded) : upgraded;
    strokes.push(restored);
    if (restored !== stroke) upgrades.push({ kind: "put", layer, stroke: restored });
  }
  for (const strokes of byLayer.values()) strokes.sort((a, b) => a.seq - b.seq);
  const active = byLayer.has(doc.active) ? doc.active : layers[0]!.id;
  const revision = doc.revision ?? 0;
  const state =
    typeof doc.state === "number" && Number.isSafeInteger(doc.state) && doc.state >= 0 && doc.state <= revision
      ? doc.state
      : revision;
  const file = isProjectBinding(doc.file) ? doc.file : undefined;
  return {
    prefs,
    upgrades,
    migrateHeader: doc.version === 1,
    snapshot: {
      layers,
      active,
      seq: top,
      revision,
      state,
      file,
      canvasSize: validCanvasSize(doc.canvasSize) ? doc.canvasSize : null,
    },
  };
}
