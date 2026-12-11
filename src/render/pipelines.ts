import { loadShader, type LoadedShader } from "skathi:gpu";
import { IDENTITY, type Affine } from "../geometry";
import compositeSet from "../shaders/composite.slang";
import imageSet from "../shaders/image.slang";
import overlaySet from "../shaders/overlay.slang";
import strokeSet from "../shaders/stroke.slang";
import { DEPTH_FORMAT, LAYER_FORMAT, SAMPLES, type CanvasFormat } from "./types";
import { instanceKey, type Key, type Target } from "./layerState";

export type ViewWriter = ReturnType<typeof overlaySet.structs.View.writer>;
type ModelWriter = ReturnType<typeof strokeSet.structs.Model.writer>;
type StrokeFragment = Exclude<keyof typeof strokeSet.entryPoints, "vs" | "vsDab"> | "fsImage";
type PipelineKey = Key | "lasso-mask";
type StrokePass = { fragment: StrokeFragment; depth?: true; blend?: "over" | "erase" | "screen" | "replace" };

const STROKE_PASSES: Record<PipelineKey, StrokePass> = {
  image: { fragment: "fsImage" },
  spray: { fragment: "fsSpray" },
  airbrush: { fragment: "fsAirbrush" },
  smudge: { fragment: "fsImage", blend: "replace" },
  pen: { fragment: "fsPen" },
  "pen+": { fragment: "fsPenLayered", depth: true },
  brush: { fragment: "fsBrush" },
  "brush+": { fragment: "fsBrushLayered", depth: true },
  bristle: { fragment: "fsBristle", depth: true },
  marker: { fragment: "fsMarker", depth: true },
  "marker-glow": { fragment: "fsMarkerGlow", blend: "screen", depth: true },
  pencil: { fragment: "fsPencil", depth: true },
  eraser: { fragment: "fsEraser", blend: "erase" },
  "eraser+": { fragment: "fsEraserLayered", blend: "erase", depth: true },
  lasso: { fragment: "fsPen" },
  "lasso-mask": { fragment: "fsPen" },
};

const OVER = { srcFactor: "one", dstFactor: "one-minus-src-alpha" } as const;
const BLENDS = {
  over: OVER,
  erase: { srcFactor: "zero", dstFactor: "one-minus-src-alpha" },
  screen: { srcFactor: "one", dstFactor: "one-minus-src" },
  replace: { srcFactor: "one", dstFactor: "zero" },
  preserve: { srcFactor: "zero", dstFactor: "one" },
  atop: { srcFactor: "dst-alpha", dstFactor: "one-minus-src-alpha" },
} as const;

interface Composites {
  layer: GPURenderPipeline;
  grid: GPURenderPipeline;
  pasteboard: GPURenderPipeline;
  ring: GPURenderPipeline;
  mark: GPURenderPipeline;
}

export class DrawingPipelines {
  private readonly strokeShader: LoadedShader<typeof strokeSet>;
  private readonly imageShader: LoadedShader<typeof imageSet>;
  readonly overlayShader: LoadedShader<typeof overlaySet>;
  private readonly compositeShader: LoadedShader<typeof compositeSet>;
  readonly viewData: ViewWriter;
  readonly fullOpacity: GPUBuffer;
  private scopePipeline: GPURenderPipeline | null = null;
  readonly viewGroup: GPUBindGroup;
  readonly identity: GPUBindGroup;
  readonly floatModel: ModelWriter;
  readonly floatGroup: GPUBindGroup;
  private readonly pipelines = new Map<PipelineKey, GPURenderPipeline>();
  private readonly lockedPipelines = new Map<PipelineKey, GPURenderPipeline>();
  readonly screen: Composites;
  private offscreen: Composites | null = null;
  private readonly layerGroups = new WeakMap<GPUTextureView, WeakMap<GPUBuffer, GPUBindGroup>>();

  constructor(
    private readonly device: GPUDevice,
    format: CanvasFormat,
  ) {
    // The view and model groups are made from one shader's layouts and bound with the other shaders' pipelines
    // too: each declares them with the same struct, so the layouts are the same.
    this.strokeShader = loadShader(device, strokeSet);
    this.imageShader = loadShader(device, imageSet);
    this.overlayShader = loadShader(device, overlaySet);
    this.compositeShader = loadShader(device, compositeSet);
    this.fullOpacity = compositeSet.structs.Blending.writer().set("opacity", 1).gpuBuffer(device);
    this.viewData = overlaySet.structs.View.writer();
    this.viewGroup = this.overlayShader.bindGroup("view", { view: this.viewData });
    this.identity = this.strokeShader.bindGroup("model", { model: modelData(IDENTITY) });
    this.floatModel = strokeSet.structs.Model.writer();
    this.floatGroup = this.strokeShader.bindGroup("model", { model: this.floatModel });
    this.screen = this.composites(format);
  }

  get rgba() {
    return (this.offscreen ??= this.composites(LAYER_FORMAT));
  }

  isolatePipeline() {
    if (this.scopePipeline) return this.scopePipeline;
    const shader = this.compositeShader;
    const over = { srcFactor: "one", dstFactor: "one-minus-src-alpha" } as const;
    return (this.scopePipeline = this.device.createRenderPipeline({
      layout: shader.pipelineLayout,
      vertex: shader.vertex,
      fragment: { ...shader.fragment, targets: [{ format: LAYER_FORMAT, blend: { color: over, alpha: over } }] },
      primitive: { topology: "triangle-list" },
      multisample: { count: SAMPLES },
      depthStencil: { format: DEPTH_FORMAT, depthCompare: "always", depthWriteEnabled: false },
    }));
  }

  /** The last six vertices of a lasso are its cover; the two passes can span upload pages. */
  drawVertices(
    pass: GPURenderPassEncoder,
    key: Key,
    locked: boolean,
    glow: boolean,
    first: number,
    count: number,
    runCount = count,
    offset = 0,
  ) {
    if (key === "lasso") {
      const fan = Math.max(0, Math.min(count, runCount - 6 - offset));
      if (fan) {
        pass.setPipeline(this.strokePipeline("lasso-mask", false));
        pass.draw(fan, 1, first);
      }
      if (fan === count) return;
      first += fan;
      count -= fan;
    }
    pass.setPipeline(this.strokePipeline(glow && key === "marker" ? "marker-glow" : key, locked));
    if (instanceKey(key)) pass.draw(6, count, 0, first);
    else pass.draw(count, 1, first);
  }

  rasterGroup(buffer: GPUBuffer): GPUBindGroup {
    return this.imageShader.bindGroup("raster", { raster: buffer });
  }

  layerGroup(view: GPUTextureView, opacity: GPUBuffer): GPUBindGroup {
    let groups = this.layerGroups.get(view);
    if (!groups) {
      groups = new WeakMap();
      this.layerGroups.set(view, groups);
    }
    const found = groups.get(opacity);
    if (found) return found;
    const group = this.compositeShader.bindGroup("composite", { layer: view, blending: opacity });
    groups.set(opacity, group);
    return group;
  }

  target(w: number, h: number, opacity: GPUBuffer): Target {
    const texture = this.device.createTexture({
      size: [w, h],
      format: LAYER_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    const view = texture.createView();
    return { texture, view, group: this.layerGroup(view, opacity) };
  }

  attachments(w: number, h: number) {
    const attachment = (format: GPUTextureFormat) => {
      const texture = this.device.createTexture({
        size: [w, h],
        format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
        sampleCount: SAMPLES,
      });
      return { texture, view: texture.createView() };
    };
    return [attachment(LAYER_FORMAT), attachment(DEPTH_FORMAT)] as const;
  }

  private strokePipeline(key: PipelineKey, locked: boolean): GPURenderPipeline {
    const cache = locked ? this.lockedPipelines : this.pipelines;
    const cached = cache.get(key);
    if (cached) return cached;
    const { fragment, depth = false, blend = "over" } = STROKE_PASSES[key];
    const shader = fragment === "fsImage" ? this.imageShader : this.strokeShader;
    const instanced = key === "spray" || key === "airbrush";
    const color = BLENDS[blend],
      alpha = blend === "screen" ? OVER : color;
    const mask = key === "lasso-mask",
      cover = key === "lasso";
    const stencil: GPUStencilFaceState = mask ? { passOp: "invert" } : { compare: "not-equal", passOp: "zero" };
    const pipeline = this.device.createRenderPipeline({
      label: locked ? `${key} (alpha locked)` : key,
      layout: shader.pipelineLayout,
      vertex: {
        module: shader.module,
        entryPoint: instanced ? "vsDab" : "vs",
        buffers: [instanced ? strokeSet.structs.Dab.vertexLayout() : strokeSet.structs.StrokeVertex.vertexLayout()],
      },
      fragment: {
        module: shader.module,
        entryPoint: fragment,
        targets: [
          {
            format: LAYER_FORMAT,
            ...(mask && { writeMask: 0 }),
            blend:
              locked && blend !== "replace"
                ? { color: blend === "erase" ? BLENDS.preserve : BLENDS.atop, alpha: BLENDS.preserve }
                : { color, alpha },
          },
        ],
      },
      depthStencil: {
        format: DEPTH_FORMAT,
        depthWriteEnabled: depth,
        depthCompare: depth ? "greater" : "always",
        ...((mask || cover) && {
          stencilFront: stencil,
          stencilBack: stencil,
          stencilReadMask: 1,
          stencilWriteMask: 1,
        }),
      },
      multisample: { count: SAMPLES },
    });
    cache.set(key, pipeline);
    return pipeline;
  }

  private composites(format: CanvasFormat): Composites {
    const shader = this.overlayShader;
    const over = { srcFactor: "one", dstFactor: "one-minus-src-alpha" } as const;
    const target = { format, blend: { color: over, alpha: over } };
    const make = (vertex: "cover" | "vsRing" | "vsMark", fragment: "fsGrid" | "fsPasteboard" | "fsRing" | "fsMark") =>
      this.device.createRenderPipeline({
        layout: shader.pipelineLayout,
        vertex: {
          module: shader.module,
          entryPoint: vertex,
          buffers: vertex === "vsMark" ? [overlaySet.structs.Mark.vertexLayout()] : [],
        },
        fragment: { module: shader.module, entryPoint: fragment, targets: [target] },
        primitive: { topology: "triangle-list" },
      });
    const layer = this.compositeShader;
    return {
      layer: this.device.createRenderPipeline({
        layout: layer.pipelineLayout,
        vertex: layer.vertex,
        fragment: { ...layer.fragment, targets: [target] },
        primitive: { topology: "triangle-list" },
      }),
      grid: make("cover", "fsGrid"),
      pasteboard: make("cover", "fsPasteboard"),
      ring: make("vsRing", "fsRing"),
      mark: make("vsMark", "fsMark"),
    };
  }
}

export function modelData(m: Affine, into: ModelWriter = strokeSet.structs.Model.writer()): ModelWriter {
  return into.setAll({ m: [m[0], m[1], m[2], m[3]], t: [m[4], m[5], 0, 0] });
}
