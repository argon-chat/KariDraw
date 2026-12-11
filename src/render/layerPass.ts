import { paintGroups, type PaintGroup } from "../paintGroups";
import { keyOf, instanceKey, type LayerGpu, type Run } from "./layerState";
import { DrawingCommands, LAYER_FORMAT, PAGE_VERTICES } from "./types";
import type { DrawingPipelines } from "./pipelines";
import type { LayerGeometry } from "./layerGeometry";
import type { LiveItem } from "./liveLayer";

export class LayerPass {
  constructor(
    private device: GPUDevice,
    private shaders: DrawingPipelines,
    private geometry: LayerGeometry,
  ) {}

  draw(
    commands: DrawingCommands,
    gpu: LayerGpu,
    floating: LayerGpu | null,
    target: GPUTextureView,
    msaa: GPUTextureView,
    depth: GPUTextureView,
    group: GPUBindGroup,
    live: readonly LiveItem[] | null,
    glow: boolean,
    width: number,
    height: number,
    transient: GPUTexture[],
    base?: GPUBindGroup,
  ) {
    const paintLive = (pass: GPURenderPassEncoder) => {
      if (!live) return;
      pass.setBindGroup(0, group);
      pass.setBindGroup(1, this.shaders.identity);
      for (const item of live) {
        const stroke = item.source.stroke;
        const count = stroke.tool === "smudge" ? item.previewCount : item.source.settled.count + item.source.tail.count;
        if (!count || !item.buffer) continue;
        const key = keyOf(stroke);
        pass.setVertexBuffer(0, item.buffer);
        if (item.preview) pass.setBindGroup(2, item.preview.group);
        this.shaders.drawVertices(pass, key, !!stroke.alphaLocked, glow, 0, count);
      }
    };
    if (base || (!gpu.streamed && !gpu.scoped && !floating?.streamed && !floating?.scoped)) {
      const pass = commands.current.beginRenderPass({
        colorAttachments: [
          {
            view: msaa,
            resolveTarget: target,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: "clear",
            storeOp: "discard",
          },
        ],
        depthStencilAttachment: {
          view: depth,
          depthClearValue: 0,
          depthLoadOp: "clear",
          depthStoreOp: "discard",
          stencilClearValue: 0,
          stencilLoadOp: "clear",
          stencilStoreOp: "discard",
        },
      });
      pass.setBindGroup(0, group);
      const batch = (gpu: LayerGpu, model: GPUBindGroup) => {
        if (!gpu.buffer || !gpu.vertices) return;
        pass.setVertexBuffer(0, gpu.buffer);
        pass.setBindGroup(1, model);
        for (const run of gpu.runs) {
          if (run.patch && !run.image) continue;
          if (run.image) pass.setBindGroup(2, run.image.group);
          this.shaders.drawVertices(pass, run.key, run.locked, glow, run.first, run.count);
        }
      };
      if (base) {
        pass.setPipeline(this.shaders.isolatePipeline());
        pass.setBindGroup(0, base);
        pass.draw(3);
      } else {
        batch(gpu, this.shaders.identity);
        if (floating) batch(floating, this.shaders.floatGroup);
      }
      paintLive(pass);
      pass.end();
      return;
    }
    type Surface = { view: GPUTextureView; texture: GPUTexture; group: GPUBindGroup };
    const stack: Surface[][] = [];
    const scratch = (level: number, slot: number): Surface => {
      const pair = (stack[level] ??= []);
      stack[level] = pair;
      if (pair[slot]) return pair[slot]!;
      const index = level * 2 + slot;
      if (!transient[index] && (transient.filter(Boolean).length + 1) * width * height * 4 > 192 * 1024 * 1024)
        throw new Error("The nested paint groups exceed the image memory available at this resolution.");
      const t = (transient[index] ??= this.device.createTexture({
        size: [width, height],
        format: LAYER_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      }));
      const view = t.createView();
      return (pair[slot] = { view, texture: t, group: this.shaders.layerGroup(view, this.shaders.fullOpacity) });
    };
    const compose = (pass: GPURenderPassEncoder, src: GPUBindGroup) => {
      pass.setPipeline(this.shaders.isolatePipeline());
      pass.setBindGroup(0, src);
      pass.draw(3);
    };
    const draw = (
      pass: GPURenderPassEncoder,
      run: Run,
      buffer: GPUBuffer,
      model: GPUBindGroup,
      first: number,
      count: number,
      offset = 0,
    ) => {
      if (run.patch && !run.image) return;
      pass.setBindGroup(0, group);
      pass.setBindGroup(1, model);
      pass.setVertexBuffer(0, buffer);
      if (run.image) pass.setBindGroup(2, run.image.group);
      this.shaders.drawVertices(pass, run.key, run.locked, glow, first, count, run.count, offset);
    };
    const scene = (dst: GPUTextureView, level: number) => {
      let pass: GPURenderPassEncoder | null = null,
        hasContent = false;
      const open = () => {
        if (pass) return pass;
        const loadOp = hasContent ? "load" : "clear";
        pass = commands.current.beginRenderPass({
          colorAttachments: [
            { view: msaa, resolveTarget: dst, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp, storeOp: "store" },
          ],
          depthStencilAttachment: {
            view: depth,
            depthClearValue: 0,
            depthLoadOp: loadOp,
            depthStoreOp: "store",
            stencilClearValue: 0,
            stencilLoadOp: loadOp,
            stencilStoreOp: "store",
          },
        });
        hasContent = true;
        return pass;
      };
      const end = () => {
        if (pass) {
          pass.end();
          pass = null;
        }
      };
      const paint = (source: LayerGpu, model: GPUBindGroup, items: readonly (Run | PaintGroup<Run>)[]) => {
        let used = 0;
        const pageRuns: { run: Run; first: number; count: number; offset: number }[] = [];
        const flush = () => {
          if (!used) return;
          end();
          commands.submit();
          const buffer = this.geometry.uploadPage(used);
          const pass = open();
          for (const item of pageRuns) draw(pass, item.run, buffer, model, item.first, item.count, item.offset);
          pageRuns.length = 0;
          used = 0;
        };
        for (const item of items) {
          if ("children" in item) {
            flush();
            end();
            if (item.children.length === 1 && "children" in item.children[0]!) {
              paint(source, model, item.children);
              continue;
            }
            const parent = hasContent ? scratch(level, 0) : null;
            if (parent) {
              const save = commands.current.beginRenderPass({
                colorAttachments: [
                  { view: parent.view, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: "clear", storeOp: "store" },
                ],
              });
              save.setPipeline(this.shaders.rgba.layer);
              save.setBindGroup(0, this.shaders.layerGroup(dst, this.shaders.fullOpacity));
              save.draw(3);
              save.end();
            }
            const child = scratch(level, 1),
              sub = scene(child.view, level + 1);
            sub.paint(source, model, item.children);
            sub.finish();
            hasContent = false;
            const next = open();
            if (parent) compose(next, parent.group);
            compose(next, child.group);
          } else if (source.streamed) {
            let at = item.first,
              remaining = item.count;
            while (remaining) {
              let count = Math.min(remaining, PAGE_VERTICES - used);
              if (!instanceKey(item.key)) count -= count % 3;
              if (!count) {
                flush();
                continue;
              }
              this.geometry.copyPage(source, at, at + count, used);
              pageRuns.push({ run: item, first: used, count, offset: at - item.first });
              used += count;
              at += count;
              remaining -= count;
              if (used === PAGE_VERTICES) flush();
            }
          } else if (source.buffer) draw(open(), item, source.buffer, model, item.first, item.count);
        }
        flush();
      };
      return {
        paint,
        open,
        finish: () => {
          open();
          end();
        },
      };
    };
    const root = scene(target, 0);
    const items = (source: LayerGpu) =>
      source.runs.some((r) => r.scope?.length) ? paintGroups(source.runs) : source.runs;
    root.paint(gpu, this.shaders.identity, items(gpu));
    if (floating) root.paint(floating, this.shaders.floatGroup, items(floating));
    if (live) paintLive(root.open());
    root.finish();
  }
}
