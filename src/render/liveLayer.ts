import { Mesh, tessellate, VERTEX_BYTES, type LiveSource } from "../ink";
import type { RasterPatch } from "../model";
import type { PixelRect } from "../smudge";
import type { CanvasSampling } from "./sampling";
import type { RasterStore } from "./rasterStore";
import type { DrawingPipelines } from "./pipelines";

interface PreviewImage extends PixelRect {
  buffer: GPUBuffer;
  group: GPUBindGroup;
  flags: number;
}

export interface LiveItem {
  source: LiveSource;
  buffer: GPUBuffer | null;
  capacity: number;
  uploaded: number;
  previewCount: number;
  previewAt: number;
  reading: boolean;
  preview?: PreviewImage;
}

export class LiveLayer {
  current: { layer: string; items: LiveItem[] } | null = null;
  constructor(
    private device: GPUDevice,
    private shaders: DrawingPipelines,
    private rasters: RasterStore,
    private sampling: CanvasSampling,
    private dirty: (id: string) => void,
  ) {}

  /** Strokes in progress on `layer`: one, or one per mirrored copy. */
  begin(layer: string, sources: readonly LiveSource[]) {
    this.end();
    this.current = {
      layer,
      items: sources.map((source) => ({
        source,
        buffer: null,
        capacity: 0,
        uploaded: 0,
        previewCount: 0,
        previewAt: 0,
        reading: false,
      })),
    };
    this.update();
  }

  update() {
    const live = this.current;
    if (!live) return;
    for (const item of live.items) {
      if (item.source.stroke.tool === "smudge") {
        if (
          !item.reading &&
          item.source.stroke.points.length >= 14 &&
          item.source.stroke.points.length !== item.previewAt
        ) {
          item.reading = true;
          const stroke = item.source.stroke;
          item.previewAt = stroke.points.length;
          void this.sampling
            .advanceSmudge(stroke, live.layer, (session) => session)
            .then((session) => {
              if (this.current !== live) return;
              const domain = session.workspace;
              if (!domain) return;
              const prev = item.preview;
              let target =
                prev &&
                prev.x === domain.x &&
                prev.y === domain.y &&
                prev.width === domain.width &&
                prev.height === domain.height
                  ? prev
                  : undefined;
              const pixels = session.result(!!target, true);
              if (!pixels) return;
              if (!target) {
                const flags = 3;
                const buf = this.rasters.rasterBuffer(domain, flags);
                target = { ...domain, buffer: buf, flags, group: this.shaders.rasterGroup(buf) };
                prev?.buffer.destroy();
                item.preview = target;
              }
              this.rasters.uploadRaster(target.buffer, target.flags, target, pixels);
              const mesh = new Mesh(6);
              const stub: RasterPatch = { ...domain, png: new Uint8Array(0) };
              tessellate({ ...stroke, patch: stub }, mesh);
              item.buffer ??= this.device.createBuffer({
                size: 6 * VERTEX_BYTES,
                usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
              });
              this.device.queue.writeBuffer(item.buffer, 0, mesh.view());
              item.previewCount = 6;
              this.dirty(live.layer);
            })
            .catch(() => {})
            .finally(() => {
              item.reading = false;
              if (this.current === live && item.source.stroke.points.length !== item.previewAt) this.update();
            });
        }
        continue;
      }
      const { settled, tail } = item.source;
      const needed = (settled.count + tail.count) * VERTEX_BYTES;
      if (needed > item.capacity || !item.buffer) {
        item.buffer?.destroy();
        item.capacity = Math.max(needed * 2, 1 << 18);
        item.buffer = this.device.createBuffer({
          size: item.capacity,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
        item.uploaded = 0;
      }
      if (settled.count > item.uploaded)
        this.device.queue.writeBuffer(item.buffer, item.uploaded * VERTEX_BYTES, settled.view(item.uploaded));
      item.uploaded = settled.count;
      if (tail.count) this.device.queue.writeBuffer(item.buffer, settled.count * VERTEX_BYTES, tail.view());
    }
    this.dirty(live.layer);
  }

  end() {
    if (!this.current) return;
    const { layer } = this.current;
    for (const item of this.current.items) {
      item.buffer?.destroy();
      item.preview?.buffer.destroy();
    }
    this.current = null;
    this.dirty(layer);
  }
}
