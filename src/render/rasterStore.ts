import { cachedRaster, loadRaster } from "../platform/rasterImages";
import type { RasterPatch } from "../model";
import type { PixelRect, RasterPlanes } from "../smudge";
import type { DrawingPipelines } from "./pipelines";
import type { LayerGpu, Run } from "./layerState";

export interface RasterBinding {
  buffer: GPUBuffer;
  group: GPUBindGroup;
  refs: number;
  release(): void;
}

export class RasterStore {
  private readonly rasters = new WeakMap<Uint8Array, RasterBinding>();
  private readonly loads = new Set<Promise<void>>();

  constructor(
    private device: GPUDevice,
    private shaders: DrawingPipelines,
    private request: () => void,
  ) {}

  get pending() {
    return this.loads.size > 0;
  }

  async rastersReady() {
    await Promise.all(this.loads);
  }
  rasterBuffer(rect: PixelRect, flags: number) {
    const planes = 1 + Number(!!(flags & 1)) + Number(!!(flags & 2));
    const buffer = this.device.createBuffer({
      size: 12 + 4 * rect.width * rect.height * planes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, new Uint32Array([rect.width, rect.height, flags]));
    return buffer;
  }
  uploadRaster(buffer: GPUBuffer, flags: number, domain: PixelRect, area: RasterPlanes) {
    let base = 3;
    for (const plane of [
      area.light,
      ...(flags & 1 ? [area.dark ?? area.light] : []),
      ...(flags & 2 && area.coverage ? [area.coverage] : []),
    ]) {
      const x = area.x - domain.x,
        y = area.y - domain.y;
      if (domain.width === area.width) this.device.queue.writeBuffer(buffer, (base + y * domain.width) * 4, plane);
      else
        for (let row = 0; row < area.height; row++) {
          const dest = base + (y + row) * domain.width + x;
          this.device.queue.writeBuffer(buffer, dest * 4, plane.subarray(row * area.width, (row + 1) * area.width));
        }
      base += domain.width * domain.height;
    }
  }
  private bindRaster(patch: RasterPatch, planes: RasterPlanes) {
    let item = this.rasters.get(patch.png);
    if (!item) {
      const flags = Number(!!planes.dark) + 2 * Number(!!planes.coverage);
      const buffer = this.rasterBuffer(planes, flags);
      this.uploadRaster(buffer, flags, planes, planes);
      const key = patch.png;
      const resource: RasterBinding = {
        buffer,
        group: this.shaders.rasterGroup(buffer),
        refs: 0,
        release: () => {
          resource.refs--;
          if (!resource.refs)
            queueMicrotask(() => {
              if (!resource.refs && this.rasters.get(key) === resource) {
                this.rasters.delete(key);
                resource.buffer.destroy();
              }
            });
        },
      };
      this.rasters.set(key, resource);
      item = resource;
    }
    item.refs++;
    return item;
  }
  attachRaster(run: Run, gpu: LayerGpu, patch: RasterPatch) {
    const planes = cachedRaster(patch);
    if (planes) {
      run.image = this.bindRaster(patch, planes);
      return;
    }
    const pending = loadRaster(patch).then((data) => {
      if (gpu.runs.includes(run)) {
        run.image = this.bindRaster(patch, data);
        gpu.paintVersion++;
        gpu.dirty = true;
        this.request();
      }
    });
    this.loads.add(pending);
    void pending.finally(() => this.loads.delete(pending)).catch(() => {});
  }
}
