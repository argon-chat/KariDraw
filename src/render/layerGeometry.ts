import type { Stroke } from "../model";
import { VERTEX_BYTES } from "../ink";
import { meshOf } from "../meshes";
import { keyOf, sameScope, type LayerGpu, type Run } from "./layerState";
import { PAGE_VERTICES } from "./types";
import type { RasterStore } from "./rasterStore";

export class LayerGeometry {
  private pageBuffer: GPUBuffer | null = null;
  private pageBytes: Uint8Array<ArrayBuffer> | null = null;

  constructor(
    private device: GPUDevice,
    private rasters: RasterStore,
  ) {}

  destroy() {
    this.pageBuffer?.destroy();
  }

  private get stagingBytes() {
    return (this.pageBytes ??= new Uint8Array(PAGE_VERTICES * VERTEX_BYTES));
  }

  uploadPage(vertices: number): GPUBuffer {
    const buffer = (this.pageBuffer ??= this.device.createBuffer({
      size: PAGE_VERTICES * VERTEX_BYTES,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    }));
    this.device.queue.writeBuffer(buffer, 0, this.stagingBytes.subarray(0, vertices * VERTEX_BYTES));
    return buffer;
  }

  /** Uploads what changed: strokes appended at the end are added, anything else re-copies from where it differs. */
  sync(gpu: LayerGpu, strokes: readonly Stroke[]) {
    if (gpu.source === strokes) return;
    gpu.source = strokes;
    let same = 0;
    while (same < Math.min(strokes.length, gpu.strokes.length) && strokes[same] === gpu.strokes[same]) same++;
    const unchanged = same === gpu.strokes.length && same === strokes.length;
    gpu.strokes.length = same;
    gpu.ends.length = same;
    const prefix = gpu.ends.at(-1) ?? 0;
    let tail = gpu.runs.at(-1);
    while (tail && tail.first >= prefix) {
      gpu.runs.pop();
      tail.image?.release();
      tail = gpu.runs.at(-1);
    }
    if (tail) tail.count = prefix - tail.first;
    let first = prefix;
    for (let i = same; i < strokes.length; i++) {
      const stroke = strokes[i]!,
        count = meshOf(stroke).vertices;
      const key = keyOf(stroke),
        locked = stroke.alphaLocked ?? false,
        scope = stroke.scope;
      const last = gpu.runs.at(-1);
      if (stroke.patch) {
        const run: Run = { key, locked, first, count, patch: stroke.patch, ...(scope && { scope }) };
        gpu.runs.push(run);
        this.rasters.attachRaster(run, gpu, stroke.patch);
      } else if (
        key !== "lasso" &&
        last &&
        !last.patch &&
        last.key === key &&
        last.locked === locked &&
        sameScope(last.scope, scope)
      )
        last.count += count;
      else if (count) gpu.runs.push({ key, locked, first, count, ...(scope && { scope }) });
      first += count;
      gpu.strokes.push(stroke);
      gpu.ends.push(first);
    }
    const streamed = first * VERTEX_BYTES > gpu.limit;
    if (unchanged && gpu.streamed === streamed && gpu.capacity <= gpu.limit) return;
    const uploadFrom = gpu.streamed || gpu.capacity > gpu.limit ? 0 : prefix;
    gpu.streamed = streamed;
    if (streamed || gpu.capacity > gpu.limit) {
      gpu.buffer?.destroy();
      gpu.buffer = null;
      gpu.capacity = 0;
    }
    gpu.vertices = first;
    if (!streamed && first) {
      const buffer = this.reserve(gpu, first * VERTEX_BYTES, uploadFrom);
      let start = uploadFrom;
      while (start < first) {
        const end = Math.min(first, start + PAGE_VERTICES);
        const page = this.copyPage(gpu, start, end, 0);
        this.device.queue.writeBuffer(buffer, start * VERTEX_BYTES, page.subarray(0, (end - start) * VERTEX_BYTES));
        start = end;
      }
    }
    gpu.scoped = gpu.runs.some((r) => r.scope?.length);
    gpu.paintVersion++;
    gpu.dirty = true;
  }

  copyPage(gpu: LayerGpu, start: number, end: number, offset: number) {
    const page = this.stagingBytes;
    let lo = 0,
      hi = gpu.ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (gpu.ends[mid]! <= start) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; start < end; i++) {
      const first = i ? gpu.ends[i - 1]! : 0,
        last = Math.min(end, gpu.ends[i]!);
      if (last <= start) continue;
      const mesh = meshOf(gpu.strokes[i]!);
      mesh.copyTo(page, start - first, last - first, offset);
      offset += last - start;
      start = last;
    }
    return page;
  }

  private reserve(gpu: LayerGpu, bytes: number, prefix: number) {
    if (gpu.buffer && bytes <= gpu.capacity) return gpu.buffer;
    const capacity = Math.min(gpu.limit, Math.max(bytes, gpu.capacity * 1.5, 1 << 16));
    const next = this.device.createBuffer({
      size: capacity,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    if (gpu.buffer && prefix) {
      const encoder = this.device.createCommandEncoder();
      encoder.copyBufferToBuffer(gpu.buffer, 0, next, 0, prefix * VERTEX_BYTES);
      this.device.queue.submit([encoder.finish()]);
    }
    gpu.buffer?.destroy();
    gpu.buffer = next;
    gpu.capacity = capacity;
    return next;
  }
}
