import { BLEND_MODES, PAPERS, type Layer, type Paper, type Stroke } from "../model";
import { crc32, joinBytes, Reader, transform, Writer } from "../recording/codec/binary";
import { enumerate, readPaper } from "../recording/codec/drawing";
import { WIRE } from "../recording/codec/ids";
import { readCanvasSize, writeCanvasSize } from "../recording/codec/canvas";
import type { CanvasSize } from "./canvas";
import {
  invalid,
  MAX_BODY_BYTES,
  PROJECT_LAYERS,
  ProjectBody,
  projectContext,
  readBoolean,
  writeBoolean,
} from "./projectBinary";
import { readProjectStroke, writeProjectStroke } from "./projectStroke";

export interface DrawingProject {
  layers: readonly Layer[];
  active: string;
  paper: Paper;
  canvasSize?: CanvasSize | null;
}

// KARI, CR/LF, Ctrl-Z, LF. All fixed-width fields are little endian.
const MAGIC = Uint8Array.of(0x4b, 0x41, 0x52, 0x49, 13, 10, 26, 10);
const VERSION = 2;
const HEADER_BYTES = MAGIC.length + 2 + 3 * 4;
export const MAX_PROJECT_BYTES = MAX_BODY_BYTES + 128 * 1024;
const blendModes = new Set<string>(BLEND_MODES);

function layerHeader(layer: Layer) {
  if (!layer.id || typeof layer.visible !== "boolean" || !(layer.opacity >= 0 && layer.opacity <= 1))
    invalid("invalid layer");
  if (layer.blendMode !== undefined && !blendModes.has(layer.blendMode)) invalid("unknown blend mode");
  const w = new Writer();
  w.text(layer.id);
  w.text(layer.name);
  w.byte(Number(layer.visible));
  w.float(layer.opacity);
  w.byte(layer.blendMode === undefined ? 255 : WIRE.blend[layer.blendMode]);
  writeBoolean(w, layer.alphaLocked);
  writeBoolean(w, layer.clipping);
  w.uint(layer.strokes.length);
  return w;
}

function readLayerHeader(r: Reader): Omit<Layer, "strokes"> {
  const id = r.text(),
    name = r.text(),
    visibility = r.byte(),
    opacity = r.float();
  if (!id || visibility > 1 || opacity < 0 || opacity > 1) return invalid("invalid layer");
  const blend = r.byte(),
    alphaLocked = readBoolean(r),
    clipping = readBoolean(r);
  return {
    id,
    name,
    visible: visibility === 1,
    opacity,
    ...(blend !== 255 && { blendMode: enumerate(WIRE.blend, blend) }),
    ...(alphaLocked !== undefined && { alphaLocked }),
    ...(clipping !== undefined && { clipping }),
  };
}

function addUnique<T>(set: Set<T>, item: T, field: string) {
  if (set.has(item)) invalid("duplicate " + field);
  set.add(item);
}

function addSequence(seen: Set<number>, seq: number, previous: number) {
  addUnique(seen, seq, "stroke ID");
  if (seq <= previous) invalid("stroke IDs must increase within a layer");
  return seq;
}

function projectError(e: unknown): never {
  // The shared field readers also serve SKEV. Keep project failures in the editor's vocabulary.
  if (e instanceof Error && e.message.startsWith("Invalid SKEV recording"))
    throw new Error(e.message.replace("Invalid SKEV recording", "Invalid KariDraw project"));
  throw e;
}

/** Version 2 adds document dimensions to the version 1 layer and stroke payload. */
export async function encodeProject(project: DrawingProject): Promise<Uint8Array<ArrayBuffer>> {
  try {
    if (!project.layers.length || project.layers.length > PROJECT_LAYERS) invalid("invalid layer count");
    if (!PAPERS.includes(project.paper)) invalid("unknown paper");
    const body = new ProjectBody(),
      ctx = projectContext(),
      ids = new Set<string>(),
      sequences = new Set<number>();
    const meta = new Writer();
    meta.byte(WIRE.paper[project.paper]);
    if (project.canvasSize !== undefined) writeCanvasSize(meta, project.canvasSize);
    meta.text(project.active);
    meta.uint(project.layers.length);
    body.append(meta);
    for (const layer of project.layers) {
      addUnique(ids, layer.id, "layer ID");
      if (layer.strokes.length > ctx.budget.strokes) invalid("too many strokes");
      body.append(layerHeader(layer));
      let previous = -1;
      for (const stroke of layer.strokes) {
        previous = addSequence(sequences, stroke.seq, previous);
        writeProjectStroke(body, stroke, ctx);
      }
    }
    if (!ids.has(project.active)) invalid("active layer is missing");
    const bytes = body.finish();
    const packed = await transform(bytes, false, MAX_PROJECT_BYTES - HEADER_BYTES);
    const header = new Writer();
    header.raw(MAGIC);
    header.u16(project.canvasSize === undefined ? 1 : VERSION);
    header.u32(bytes.length);
    header.u32(packed.length);
    header.u32(crc32(packed));
    return joinBytes([header.result(), packed]);
  } catch (e) {
    return projectError(e);
  }
}

export async function decodeProject(bytes: Uint8Array): Promise<DrawingProject> {
  try {
    if (bytes.length > MAX_PROJECT_BYTES) invalid("file exceeds the project size limit");
    if (bytes.length < HEADER_BYTES || !MAGIC.every((value, i) => bytes[i] === value))
      invalid("missing KARI signature");
    const file = new Reader(bytes);
    file.raw(MAGIC.length);
    const version = file.u16();
    if (version !== 1 && version !== VERSION) throw new Error("Unsupported KariDraw project version " + version + ".");
    const expanded = file.u32(),
      stored = file.u32(),
      checksum = file.u32();
    if (!expanded || expanded > MAX_BODY_BYTES || !stored || stored !== file.left) invalid("incorrect project length");
    const payload = file.raw(stored);
    if (crc32(payload) !== checksum) invalid("project checksum mismatch");
    const data = await transform(payload, true, expanded).catch(() => invalid("damaged compressed document"));
    if (data.length !== expanded) invalid("incorrect expanded length");

    const r = new Reader(data),
      ctx = projectContext();
    const paper = readPaper(r),
      canvasSize = version >= 2 ? readCanvasSize(r) : undefined,
      active = r.text(),
      n = r.uint(PROJECT_LAYERS);
    if (!n || n > r.left) invalid("invalid layer count");
    const layers: Layer[] = [],
      ids = new Set<string>(),
      sequences = new Set<number>();
    for (let i = 0; i < n; i++) {
      const layer = readLayerHeader(r);
      addUnique(ids, layer.id, "layer ID");
      const count = r.uint(ctx.budget.strokes);
      if (count > r.left) invalid("invalid stroke count");
      const strokes: Stroke[] = [];
      let previous = -1;
      for (let j = 0; j < count; j++) {
        const stroke = readProjectStroke(r, ctx);
        previous = addSequence(sequences, stroke.seq, previous);
        strokes.push(stroke);
      }
      layers.push({ ...layer, strokes });
    }
    if (r.left) invalid("unexpected data at end of project");
    if (!ids.has(active)) invalid("active layer is missing");
    return { layers, active, paper, ...(canvasSize !== undefined && { canvasSize }) };
  } catch (e) {
    return projectError(e);
  }
}
