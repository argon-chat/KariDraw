import type { Layer } from "../model";
import compositeSet from "../shaders/composite.slang";
import { BlendPass } from "./blendPass";
import type { LayerPass } from "./layerPass";
import type { LayerGpu } from "./layerState";
import type { DrawingPipelines, ViewWriter } from "./pipelines";
import { PixelReadback } from "./pixelReadback";
import { DrawingCommands, LAYER_FORMAT, type Render } from "./types";

export interface OffscreenScene {
  layers: readonly Layer[];
  resources: ReadonlyMap<string, LayerGpu>;
  floating: { layer: string; gpu: LayerGpu } | null;
  paper: readonly [number, number, number];
  dark: boolean;
  blend: boolean;
  pattern: boolean;
  bounded: boolean;
}

/** Composite a document rectangle without allocating textures for the rest of the sheet. */
export class OffscreenPass {
  private readonly pixels: PixelReadback;
  constructor(
    private device: GPUDevice,
    private shaders: DrawingPipelines,
    private pass: LayerPass,
  ) {
    this.pixels = new PixelReadback(device);
  }

  async draw(scene: OffscreenScene, options: Render, viewData: ViewWriter, w: number, h: number) {
    const device = this.device;
    const ubo = viewData.gpuBuffer(device);
    const group = this.shaders.overlayShader.bindGroup("view", { view: ubo });
    const [msaa, depth] = this.shaders.attachments(w, h);
    const layer = device.createTexture({
      size: [w, h],
      format: LAYER_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    const layerView = layer.createView();
    const out = device.createTexture({
      size: [w, h],
      format: LAYER_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    const composite = this.shaders.rgba;
    const blend = options.pair || (!options.layer && scene.blend) ? new BlendPass(device, w, h) : null;
    const lowerParams = options.pair
      ? compositeSet.structs.Blending.writer().set("opacity", options.pair[0].opacity).gpuBuffer(device)
      : null;
    const commands = new DrawingCommands(device);
    const transient: GPUTexture[] = [];
    try {
      const [r, g, b] = scene.paper;
      const clear = options.background ? { r, g, b, a: 1 } : { r: 0, g: 0, b: 0, a: 0 };
      const base = commands.current.beginRenderPass({
        colorAttachments: [
          {
            view: blend?.begin(commands.current) ?? out.createView(),
            clearValue: clear,
            loadOp: "clear",
            storeOp: "store",
          },
        ],
      });
      if (options.pattern && scene.pattern) {
        base.setBindGroup(0, group);
        base.setPipeline(composite.grid);
        base.draw(3);
      }
      base.end();
      const glow = (options.background || !!options.pair || !!options.layer) && scene.dark;
      for (const l of options.pair ?? scene.layers) {
        const gpu = scene.resources.get(l.id);
        if (!gpu) continue;
        if ((!l.visible && !options.pair) || !gpu.vertices) {
          blend?.layer(commands.current, null, gpu.blending.gpuBuffer(this.device));
          continue;
        }
        if (options.layer && l.id !== options.layer) continue;
        this.pass.draw(
          commands,
          gpu,
          scene.floating?.layer === l.id ? scene.floating.gpu : null,
          layerView,
          msaa.view,
          depth.view,
          group,
          null,
          glow,
          w,
          h,
          transient,
        );
        if (blend) {
          blend.layer(
            commands.current,
            layerView,
            (l === options.pair?.[0] ? lowerParams : null) ?? gpu.blending.gpuBuffer(this.device),
          );
          continue;
        }
        const pass = commands.current.beginRenderPass({
          colorAttachments: [{ view: out.createView(), loadOp: "load", storeOp: "store" }],
        });
        pass.setPipeline(composite.layer);
        pass.setBindGroup(
          0,
          this.shaders.layerGroup(
            layerView,
            options.rawLayer ? this.shaders.fullOpacity : gpu.blending.gpuBuffer(this.device),
          ),
        );
        pass.draw(3);
        pass.end();
      }
      if (blend) {
        const pass = commands.current.beginRenderPass({
          colorAttachments: [
            { view: out.createView(), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: "clear", storeOp: "store" },
          ],
        });
        pass.setPipeline(composite.layer);
        pass.setBindGroup(0, this.shaders.layerGroup(blend.view, this.shaders.fullOpacity));
        pass.draw(3);
        pass.end();
      }
      if (options.pasteboardDpr && scene.bounded) {
        const pass = commands.current.beginRenderPass({
          colorAttachments: [{ view: out.createView(), loadOp: "load", storeOp: "store" }],
        });
        pass.setPipeline(composite.pasteboard);
        pass.setBindGroup(0, group);
        pass.draw(3);
        pass.end();
      }
      return await this.pixels.read(commands, out, w, h, !options.background);
    } finally {
      lowerParams?.destroy();
      blend?.destroy();
      for (const t of [msaa.texture, depth.texture, layer, out]) t.destroy();
      for (const texture of transient) texture?.destroy();
      ubo.destroy();
    }
  }
}
