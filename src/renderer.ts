import { BlendPass } from "./render/blendPass";
import type { BucketOptions } from "./bucket";
import type { Affine, Bounds } from "./geometry";
import type { LiveSource } from "./ink";
import { BLEND_MODES, INK, PAPER, rgb, type Layer, type Paper, type Stroke } from "./model";
import { encodePng } from "./platform/rasterImages";
import compositeSet from "./shaders/composite.slang";
import overlaySet from "./shaders/overlay.slang";
import { DrawingPipelines, modelData, type ViewWriter } from "./render/pipelines";
import { LayerGeometry } from "./render/layerGeometry";
import { LayerGpu, type Target } from "./render/layerState";
import { RasterStore } from "./render/rasterStore";
import { PixelReadback } from "./render/pixelReadback";
import { LiveLayer } from "./render/liveLayer";
import { CanvasSampling } from "./render/sampling";
import { LayerPass } from "./render/layerPass";
import {
  DrawingCommands,
  GPU_CACHE_BYTES,
  LAYER_CACHE_BYTES,
  LAYER_FORMAT,
  MAX_EXPORT,
  type CanvasFormat,
  type Render,
  type View,
} from "./render/types";

export type { Render, View } from "./render/types";
const MARK_BYTES = overlaySet.structs.Mark.size;
const PATTERN: Record<Paper, { mode: number; spacing: number }> = {
  plain: { mode: 0, spacing: 24 },
  dots: { mode: 1, spacing: 24 },
  lines: { mode: 2, spacing: 32 },
  squares: { mode: 3, spacing: 24 },
};
type Rgb = readonly [number, number, number];

export class Renderer {
  view: View = { zoom: 1, angle: 0, x: 0, y: 0 };
  /** Called at frame time, after `invalidateOverlay()` or a view change, for the overlay's vertices. */
  overlay: (() => Uint8Array) | null = null;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private paper: Rgb = [1, 1, 1];
  private ink: Rgb = [0, 0, 0];
  private grid = { opacity: 0, mode: 0, spacing: 24 };
  private cursor = { x: 0, y: 0, r: 0, on: false };
  private layers = new Map<string, LayerGpu>();
  private order: readonly Layer[] = [];
  private float: { layer: string; strokes: readonly Stroke[]; hidden: Set<Stroke>; gpu: LayerGpu } | null = null;
  private overlayBuffer: GPUBuffer | null = null;
  private overlayCapacity = 0;
  private overlayCount = 0;
  private overlayDirty = true;
  private msaa: GPUTextureView | null = null;
  private depth: GPUTextureView | null = null;
  private owned: GPUTexture[] = [];
  private viewChanged = true;
  private scheduled = false;
  private blend: BlendPass | null = null;
  private singleTarget: GPUTexture | null = null;
  private singleView: GPUTextureView | null = null;

  private readonly shaders: DrawingPipelines;
  private readonly geometry: LayerGeometry;
  private readonly rasters: RasterStore;
  private readonly sampling: CanvasSampling;
  private readonly pass: LayerPass;
  private readonly live: LiveLayer;
  private liveBase: { gpu: LayerGpu; version: number; target: Target } | null = null;
  private pixels: PixelReadback | null = null;

  static async create(canvas: HTMLCanvasElement): Promise<Renderer> {
    const gpu = (navigator as { gpu?: GPU }).gpu;
    if (!gpu) throw new Error("WebGPU is not available in this build.");
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("No graphics adapter supports WebGPU on this machine.");
    const device = await adapter.requestDevice();
    try {
      const context = canvas.getContext("webgpu");
      if (!context) throw new Error("This canvas cannot draw with WebGPU.");
      return new Renderer(canvas, device, context, gpu.getPreferredCanvasFormat());
    } catch (e) {
      device.destroy();
      throw e;
    }
  }

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly device: GPUDevice,
    private readonly context: GPUCanvasContext,
    private readonly format: CanvasFormat,
  ) {
    this.shaders = new DrawingPipelines(device, format);
    this.rasters = new RasterStore(device, this.shaders, () => this.request());
    this.geometry = new LayerGeometry(device, this.rasters);
    this.pass = new LayerPass(device, this.shaders, this.geometry);
    this.sampling = new CanvasSampling(
      () => this.order,
      (bounds, scale, options) => this.render(bounds, scale, options),
    );
    this.live = new LiveLayer(device, this.shaders, this.rasters, this.sampling, (id) => {
      const layer = this.layers.get(id);
      if (layer) layer.dirty = true;
      this.request();
    });
  }

  setLayers(layers: readonly Layer[]) {
    this.order = layers;
    const ids = new Set(layers.map((l) => l.id));
    for (const [id, gpu] of this.layers) {
      if (ids.has(id)) continue;
      gpu.destroy(this.device);
      this.layers.delete(id);
    }
    for (const layer of layers) {
      let gpu = this.layers.get(layer.id);
      if (!gpu) this.layers.set(layer.id, (gpu = new LayerGpu()));
      const limit = Math.floor((GPU_CACHE_BYTES - (this.float?.gpu.limit ?? 0)) / Math.max(1, layers.length));
      if (gpu.limit !== limit) {
        gpu.limit = limit;
        gpu.source = null;
      }
      if (gpu.visible !== layer.visible) gpu.dirty = true;
      gpu.visible = layer.visible;
      const mode = BLEND_MODES.indexOf(layer.blendMode ?? "normal"),
        clipping = layer.clipping ?? false;
      if (gpu.opacity !== layer.opacity || gpu.blend !== mode || gpu.clipping !== clipping) {
        gpu.blend = mode;
        gpu.clipping = clipping;
        gpu.opacity = layer.opacity;
        gpu.blending
          .setAll({ opacity: layer.opacity, mode: Math.max(0, mode), clipping: Number(clipping) })
          .upload(this.device);
      }
      const hidden = this.float?.layer === layer.id ? this.float.hidden : null;
      this.geometry.sync(gpu, hidden ? layer.strokes.filter((s) => !hidden.has(s)) : layer.strokes);
    }
    this.request();
  }

  setView(view: View) {
    this.view = view;
    this.viewChanged = true;
    this.request();
  }

  setTheme(paper: Rgb, ink: Rgb, pattern: Paper, opacity: number) {
    const opacityValue = pattern === "plain" ? 0 : opacity;
    if (
      this.grid.mode === PATTERN[pattern].mode &&
      this.grid.opacity === opacityValue &&
      this.ink.every((v, i) => v === ink[i]) &&
      this.paper.every((v, i) => v === paper[i])
    )
      return;
    this.paper = paper;
    this.ink = ink;
    this.grid = { opacity: pattern === "plain" ? 0 : opacity, ...PATTERN[pattern] };
    this.viewChanged = true;
    this.request();
  }

  setCursor(x: number, y: number, r: number, on: boolean) {
    if (!on && !this.cursor.on) return;
    this.cursor = { x, y, r, on };
    this.request();
  }

  invalidateOverlay() {
    this.overlayDirty = true;
    this.request();
  }

  resize(width: number, height: number, dpr: number) {
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (w === this.width && h === this.height && dpr === this.dpr && this.msaa) return;
    this.dropLiveBase();
    this.blend?.destroy();
    this.blend = null;
    this.singleTarget?.destroy();
    this.singleTarget = null;
    this.singleView = null;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = w;
    this.canvas.height = h;
    this.context.configure({ device: this.device, format: this.format, alphaMode: "opaque" });
    for (const texture of this.owned) texture.destroy();
    const [msaa, depth] = this.shaders.attachments(w, h);
    this.owned = [msaa.texture, depth.texture];
    this.msaa = msaa.view;
    this.depth = depth.view;
    for (const gpu of this.layers.values()) {
      gpu.target?.texture.destroy();
      gpu.target = null;
    }
    this.viewChanged = true;
    this.request();
  }

  beginLive(layer: string, sources: readonly LiveSource[]) {
    this.dropLiveBase();
    this.live.begin(layer, sources);
  }

  updateLive() {
    this.live.update();
  }

  endLive() {
    this.dropLiveBase();
    this.live.end();
  }

  private dropLiveBase() {
    this.liveBase?.target.texture.destroy();
    this.liveBase = null;
  }

  /** Lifts `strokes` out of `layer` and draws them through `m` until `dropFloat()`. */
  setFloat(layer: string, strokes: readonly Stroke[], m: Affine) {
    if (this.float?.layer !== layer || this.float.strokes !== strokes) {
      this.dropFloat();
      const gpu = new LayerGpu();
      gpu.limit = Math.min(32 * 1024 * 1024, Math.floor(GPU_CACHE_BYTES / 4));
      this.float = { layer, strokes, hidden: new Set(strokes), gpu };
      this.geometry.sync(gpu, strokes);
      this.setLayers(this.order);
    }
    modelData(m, this.shaders.floatModel).upload(this.device);
    const gpu = this.layers.get(layer);
    if (gpu) gpu.dirty = true;
    this.request();
  }

  /** Puts floated strokes back; the caller passes the layers they belong in to `setLayers()`. */
  dropFloat() {
    if (!this.float) return;
    const { layer, gpu } = this.float;
    gpu.destroy(this.device);
    this.float = null;
    const target = this.layers.get(layer);
    if (target) target.dirty = true;
  }

  request() {
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(() => this.frame());
  }

  /** The visible layers inside `bounds` at `scale` pixels per document unit, as straight-alpha RGBA rows. */
  async render(
    bounds: Bounds,
    scale: number,
    options: Render,
  ): Promise<{ pixels: Uint8ClampedArray; w: number; h: number }> {
    if (this.rasters.pending) await this.rastersReady();
    const fit = Math.min(scale, MAX_EXPORT / (bounds.maxX - bounds.minX), MAX_EXPORT / (bounds.maxY - bounds.minY));
    const w = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) * fit));
    const h = Math.max(1, Math.ceil((bounds.maxY - bounds.minY) * fit));
    const device = this.device;
    const viewData = overlaySet.structs.View.writer();
    const view = { zoom: 1, angle: 0, x: -bounds.minX, y: -bounds.minY };
    this.fillView(viewData, view, w, h, fit, false, options.pattern);
    if (options.theme) {
      viewData.setAll({
        ink: [...rgb(INK[options.theme]).map((c) => c / 255), 1],
        paper: [...rgb(PAPER[options.theme]).map((c) => c / 255), 1],
      });
    }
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
    const blend = options.pair || (!options.layer && this.needsBlend) ? new BlendPass(device, w, h) : null;
    const lowerParams = options.pair
      ? compositeSet.structs.Blending.writer().set("opacity", options.pair[0].opacity).gpuBuffer(device)
      : null;
    const commands = new DrawingCommands(device);
    const transient: GPUTexture[] = [];
    try {
      const [r, g, b] = this.paper;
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
      if (options.pattern && this.grid.opacity > 0) {
        base.setBindGroup(0, group);
        base.setPipeline(composite.grid);
        base.draw(3);
      }
      base.end();
      const glow =
        (options.background || !!options.pair || !!options.layer) &&
        (options.theme ? options.theme === "dark" : this.dark);
      for (const l of options.pair ?? this.order) {
        const gpu = this.layers.get(l.id);
        if (!gpu) continue;
        if ((!l.visible && !options.pair) || !gpu.vertices) {
          blend?.layer(commands.current, null, gpu.blending.gpuBuffer(this.device));
          continue;
        }
        if (options.layer && l.id !== options.layer) continue;
        this.pass.draw(
          commands,
          gpu,
          this.float?.layer === l.id ? this.float.gpu : null,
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
      const pixels = await (this.pixels ??= new PixelReadback(device)).read(commands, out, w, h, !options.background);
      return { pixels, w, h };
    } finally {
      lowerParams?.destroy();
      blend?.destroy();
      for (const t of [msaa.texture, depth.texture, layer, out]) t.destroy();
      for (const texture of transient) texture?.destroy();
      ubo.destroy();
    }
  }

  async exportPng(bounds: Bounds, scale: number, options: Render): Promise<Blob> {
    const { pixels, w, h } = await this.render(bounds, scale, options);
    return new Blob([await encodePng(pixels, w, h)], { type: "image/png" });
  }

  bucket(x: number, y: number, options: BucketOptions) {
    return this.sampling.bucket(x, y, options);
  }

  mergeLayers(lower: Layer, upper: Layer, seq: number) {
    return this.sampling.mergeLayers(lower, upper, seq);
  }

  smudge(stroke: Stroke, layer: string, checkpoint = false) {
    return this.sampling.smudge(stroke, layer, checkpoint);
  }

  rastersReady() {
    return this.rasters.rastersReady();
  }

  /** The colour on screen at a document point, as drawn at the current zoom. */
  async pick(x: number, y: number): Promise<[number, number, number]> {
    const half = 0.5 / (this.view.zoom * this.dpr);
    const bounds = { minX: x - half, minY: y - half, maxX: x + half, maxY: y + half };
    const { pixels } = await this.render(bounds, this.view.zoom * this.dpr, { background: true, pattern: false });
    return [pixels[0]!, pixels[1]!, pixels[2]!];
  }

  destroy() {
    this.msaa = null;
    this.depth = null;
    for (const gpu of this.layers.values()) gpu.destroy(this.device);
    for (const texture of this.owned) texture.destroy();
    this.endLive();
    this.dropFloat();
    this.blend?.destroy();
    this.geometry.destroy();
    this.singleTarget?.destroy();
    this.overlayBuffer?.destroy();
    this.context.unconfigure();
    this.device.destroy();
  }

  private get needsBlend() {
    return this.order.some((l) => l.visible && (l.clipping || (l.blendMode ?? "normal") !== "normal"));
  }

  private get dark() {
    const [r, g, b] = this.paper;
    return r * 0.299 + g * 0.587 + b * 0.114 < 0.5;
  }

  private frame() {
    this.scheduled = false;
    const { msaa, depth, width, height } = this;
    if (!msaa || !depth) return;
    this.fillView(this.shaders.viewData, this.view, this.width, this.height, this.dpr, true, true).upload(this.device);
    const commands = new DrawingCommands(this.device);
    const transient: GPUTexture[] = [];
    const shown = new Map<string, Target>();
    const glow = this.dark;
    const visible = (l: Layer, gpu: LayerGpu) =>
      l.visible && (gpu.vertices > 0 || this.live.current?.layer === l.id || this.float?.layer === l.id);
    let active = 0;
    for (const layer of this.order) {
      const gpu = this.layers.get(layer.id);
      if (gpu && visible(layer, gpu)) active++;
    }
    const layerBytes = width * height * 4;
    const streaming = active * layerBytes > LAYER_CACHE_BYTES;
    const canKeepBase = (active + 1) * layerBytes <= LAYER_CACHE_BYTES;
    if (!canKeepBase) this.dropLiveBase();
    const draw = (id: string, gpu: LayerGpu, target: GPUTextureView) => {
      const floating = this.float?.layer === id ? this.float.gpu : null;
      const live = this.live.current?.layer === id ? this.live.current.items : null;
      let base: GPUBindGroup | undefined;
      // Keep the committed layer at full opacity underneath the live ink. Moving the pen then
      // paints one texture and the current stroke, including erasers and alpha-locked brushes.
      if (live && !floating && gpu.vertices && canKeepBase) {
        const cache = (this.liveBase ??= {
          gpu,
          version: -1,
          target: this.shaders.target(width, height, this.shaders.fullOpacity),
        });
        if (cache.gpu !== gpu || cache.version !== gpu.paintVersion || this.viewChanged) {
          this.pass.draw(
            commands,
            gpu,
            null,
            cache.target.view,
            msaa,
            depth,
            this.shaders.viewGroup,
            null,
            glow,
            width,
            height,
            transient,
          );
          cache.gpu = gpu;
          cache.version = gpu.paintVersion;
        }
        base = cache.target.group;
      }
      this.pass.draw(
        commands,
        gpu,
        floating,
        target,
        msaa,
        depth,
        this.shaders.viewGroup,
        live,
        glow,
        width,
        height,
        transient,
        base,
      );
    };
    for (const l of this.order) {
      const gpu = this.layers.get(l.id);
      if (!gpu) continue;
      if (streaming || !visible(l, gpu)) {
        if (gpu.target) {
          gpu.target.texture.destroy();
          gpu.target = null;
          gpu.dirty = true;
        }
        continue;
      }
      const recent = !!gpu.target;
      gpu.target ??= this.shaders.target(width, height, gpu.blending.gpuBuffer(this.device));
      if (!recent || gpu.dirty || this.viewChanged) draw(l.id, gpu, gpu.target.view);
      gpu.dirty = false;
      shown.set(l.id, gpu.target);
    }
    if (this.overlayDirty || this.viewChanged) this.uploadOverlay();
    this.viewChanged = false;
    const [r, g, b] = this.paper;
    const target = this.context.getCurrentTexture().createView();
    const blend =
      streaming || this.needsBlend ? (this.blend ??= new BlendPass(this.device, this.width, this.height)) : null;
    const clear = { r, g, b, a: 1 };
    const attachment = blend?.begin(commands.current) ?? target;
    let pass = commands.current.beginRenderPass({
      colorAttachments: [{ view: attachment, clearValue: clear, loadOp: "clear", storeOp: "store" }],
    });
    pass.setBindGroup(0, this.shaders.viewGroup);
    if (this.grid.opacity > 0) {
      pass.setPipeline(blend ? this.shaders.rgba.grid : this.shaders.screen.grid);
      pass.draw(3);
    }
    if (blend) {
      pass.end();
      let shared: GPUTextureView | null = null;
      if (streaming) {
        this.singleTarget ??= this.device.createTexture({
          size: [this.width, this.height],
          format: LAYER_FORMAT,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
        });
        shared = this.singleView ??= this.singleTarget.createView();
      }
      for (const l of this.order) {
        const gpu = this.layers.get(l.id);
        if (!gpu) continue;
        let view = shown.get(l.id)?.view ?? null;
        if (shared && visible(l, gpu)) {
          draw(l.id, gpu, shared);
          view = shared;
        }
        blend.layer(commands.current, view, gpu.blending.gpuBuffer(this.device));
      }
      pass = commands.current.beginRenderPass({
        colorAttachments: [{ view: target, clearValue: clear, loadOp: "clear", storeOp: "store" }],
      });
      pass.setPipeline(this.shaders.screen.layer);
      pass.setBindGroup(0, this.shaders.layerGroup(blend.view, this.shaders.fullOpacity));
      pass.draw(3);
    } else {
      pass.setPipeline(this.shaders.screen.layer);
      for (const layer of shown.values()) {
        pass.setBindGroup(0, layer.group);
        pass.draw(3);
      }
    }
    pass.setBindGroup(0, this.shaders.viewGroup);
    if (this.overlayCount && this.overlayBuffer) {
      pass.setPipeline(this.shaders.screen.mark);
      pass.setVertexBuffer(0, this.overlayBuffer);
      pass.draw(this.overlayCount);
    }
    if (this.cursor.on) {
      pass.setPipeline(this.shaders.screen.ring);
      pass.draw(6);
    }
    pass.end();
    commands.submit();
    for (const t of transient) t?.destroy();
  }

  private uploadOverlay() {
    this.overlayDirty = false;
    const bytes = this.overlay?.() ?? null;
    this.overlayCount = bytes ? bytes.byteLength / MARK_BYTES : 0;
    if (!bytes || !this.overlayCount) return;
    if (!this.overlayBuffer || bytes.byteLength > this.overlayCapacity) {
      this.overlayBuffer?.destroy();
      this.overlayCapacity = Math.max(bytes.byteLength * 2, 1 << 14);
      this.overlayBuffer = this.device.createBuffer({
        size: this.overlayCapacity,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
    }
    this.device.queue.writeBuffer(this.overlayBuffer, 0, bytes);
  }
  private fillView(
    into: ViewWriter,
    view: View,
    w: number,
    h: number,
    dpr: number,
    screen: boolean,
    pattern: boolean,
  ): ViewWriter {
    const s = view.zoom * dpr;
    const c = this.cursor;
    const g = this.grid;
    return into.setAll({
      xform: [s * Math.cos(view.angle), s * Math.sin(view.angle), view.x * dpr, view.y * dpr],
      size: [w, h, dpr, 0],
      ink: [...this.ink, 1],
      paper: [...this.paper, 1],
      cursor: screen && c.on ? [c.x * dpr, c.y * dpr, c.r * dpr, 1] : [0, 0, 0, 0],
      grid: [pattern ? g.opacity : 0, g.spacing, g.mode, 0],
    });
  }
}
