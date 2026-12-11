import { LayerTable, Reader, Writer } from "../recording/codec/binary";
import { budget, type Context } from "../recording/codec/drawing";
import { MAX_PROJECT_RASTER_PIXELS } from "./rasterLimits";

export const MAX_BODY_BYTES = 128 * 1024 * 1024;
export const PROJECT_LAYERS = 65_536;

export function projectContext(): Context {
  const limits = budget();
  // This is a document, so the budgets apply once to the complete drawing.
  limits.points = 3_000_000;
  limits.strokes = 200_000;
  limits.pixels = MAX_PROJECT_RASTER_PIXELS;
  limits.paintPixels = MAX_PROJECT_RASTER_PIXELS;
  limits.dabs = 4_000_000;
  return { table: new LayerTable(), budget: limits };
}

export function invalid(reason: string): never {
  throw new Error("Invalid KariDraw project (" + reason + ").");
}

export function readBoolean(r: Reader): boolean | undefined {
  const value = r.byte();
  if (value > 2) return invalid("invalid boolean");
  return value === 0 ? undefined : value === 2;
}

export function writeBoolean(w: Writer, value: boolean | undefined) {
  w.byte(value === undefined ? 0 : value ? 2 : 1);
}

/** Pack small records together so retained memory tracks file bytes, even for thousands of one-point strokes. */
export class ProjectBody {
  private readonly pages: Uint8Array[] = [];
  private size = 0;
  private readonly pageSize = 64 * 1024;

  append(w: Writer) {
    const bytes = w.result();
    if (this.size + bytes.length > MAX_BODY_BYTES) invalid("document exceeds the expanded size limit");
    for (let at = 0; at < bytes.length;) {
      const offset = this.size % this.pageSize;
      if (!offset) this.pages.push(new Uint8Array(this.pageSize));
      const n = Math.min(this.pageSize - offset, bytes.length - at);
      this.pages[this.pages.length - 1]!.set(bytes.subarray(at, at + n), offset);
      this.size += n;
      at += n;
    }
  }

  finish(): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(this.size);
    for (let i = 0; i < this.pages.length; i++) {
      const offset = i * this.pageSize;
      bytes.set(this.pages[i]!.subarray(0, this.size - offset), offset);
    }
    this.pages.length = 0;
    this.size = 0;
    return bytes;
  }
}
