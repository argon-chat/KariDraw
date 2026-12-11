import { loadShader } from "skathi:gpu";
import shaderSet from "../shaders/readback.slang";
import type { DrawingCommands } from "./types";

/** Reuse one storage strip for large documents, within the default device storage-binding limit. */
const STRIP_BYTES = 4 * 1024 * 1024;

export class PixelReadback {
  private readonly shader;
  private readonly pipeline;

  constructor(private device: GPUDevice) {
    this.shader = loadShader(device, shaderSet);
    this.pipeline = device.createComputePipeline({ layout: this.shader.pipelineLayout, compute: this.shader.compute });
  }

  async read(commands: DrawingCommands, target: GPUTexture, width: number, height: number, straightAlpha: boolean) {
    const rowBytes = width * 4;
    const stripRows = Math.min(height, Math.max(1, Math.floor(STRIP_BYTES / rowBytes)));
    const resources: GPUBuffer[] = [];
    try {
      const readback = this.device.createBuffer({
        size: rowBytes * height,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      resources.push(readback);
      const pixels = this.device.createBuffer({
        size: stripRows * rowBytes,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      resources.push(pixels);
      const image = target.createView();
      for (let firstRow = 0; firstRow < height; firstRow += stripRows) {
        const rows = Math.min(stripRows, height - firstRow);
        const region = shaderSet.structs.PixelRegion.writer().setAll({
          size: [width, rows],
          firstRow,
          straightAlpha: Number(straightAlpha),
        });
        resources.push(region.gpuBuffer(this.device));
        const pass = commands.current.beginComputePass();
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, this.shader.bindGroup("readback", { image, pixels, region }));
        pass.dispatchWorkgroups(...this.shader.dispatchSize(width, rows));
        pass.end();
        commands.current.copyBufferToBuffer(pixels, 0, readback, firstRow * rowBytes, rows * rowBytes);
      }
      commands.submit();
      await readback.mapAsync(GPUMapMode.READ);
      const result = new Uint8ClampedArray(readback.getMappedRange()).slice();
      readback.unmap();
      return result;
    } finally {
      for (const resource of resources) resource.destroy();
    }
  }
}
