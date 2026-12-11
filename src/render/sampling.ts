import type { BucketOptions } from "../bucket";
import type { CanvasSize } from "../document/canvas";
import { sampleBucket } from "./bucketSampling";
import { union, type Bounds } from "../geometry";
import { meshOf } from "../meshes";
import { STRIDE, type Layer, type Stroke } from "../model";
import { packRaster } from "../platform/rasterImages";
import { SmudgeSession, drawingPixels, type RasterPlanes } from "../smudge";
import type { Render } from "./types";

function needsDarkSample(layers: readonly Layer[]) {
  for (const layer of layers)
    for (const stroke of layer.strokes)
      if (stroke.color === "ink" || stroke.tool === "marker" || stroke.patch?.darkPng) return true;
  return false;
}

export class CanvasSampling {
  private readonly smudges = new WeakMap<Stroke, { session: SmudgeSession; pending: Promise<void> }>();

  constructor(
    private layers: () => readonly Layer[],
    private render: (
      bounds: Bounds,
      scale: number,
      options: Render,
    ) => Promise<{ pixels: Uint8ClampedArray; w: number; h: number }>,
  ) {}

  bucket(x: number, y: number, options: BucketOptions, size: CanvasSize | null) {
    return sampleBucket(this.layers(), size, x, y, options, (bounds) =>
      this.render(bounds, 1, {
        background: !options.layer,
        pattern: false,
        ...(options.layer && { layer: options.layer }),
      }),
    );
  }

  async mergeLayers(lower: Layer, upper: Layer, seq: number): Promise<Layer> {
    const merged: Layer = { ...lower, visible: lower.visible || upper.visible, opacity: 1, strokes: [] };
    let b: Bounds | null = null;
    for (const l of [lower, upper]) for (const s of l.strokes) b = union(b, meshOf(s).bounds);
    if (!b) return merged;
    const bounds = {
      minX: Math.floor(b.minX) - 1,
      minY: Math.floor(b.minY) - 1,
      maxX: Math.ceil(b.maxX) + 1,
      maxY: Math.ceil(b.maxY) + 1,
    };
    const w = bounds.maxX - bounds.minX,
      h = bounds.maxY - bounds.minY;
    if (w > 4096 || h > 4096 || w * h > 2500000)
      throw new Error("These layers are too large to merge at document resolution.");
    const planes = await this.themedSample(bounds, { pair: [lower, upper], background: false, pattern: false }, [
      lower,
      upper,
    ]);
    const { minX: x, minY: y, maxX: maxX, maxY: maxY } = bounds;
    const points = [x, y, 1, 0, 0, 0, 0, maxX, y, 1, 0, 0, 0, 0, maxX, maxY, 1, 0, 0, 0, 0, x, maxY, 1, 0, 0, 0, 0];
    return {
      ...merged,
      strokes: [
        {
          seq,
          tool: "bucket",
          color: "ink",
          width: 1,
          points,
          patch: await packRaster(planes),
        },
      ],
    };
  }

  private async themedSample(bounds: Bounds, options: Render, layers: readonly Layer[]): Promise<RasterPlanes> {
    const [day, night] = await Promise.all([
      this.render(bounds, 1, { ...options, theme: "light" }),
      needsDarkSample(layers) ? this.render(bounds, 1, { ...options, theme: "dark" }) : undefined,
    ]);
    return {
      x: bounds.minX,
      y: bounds.minY,
      width: day.w,
      height: day.h,
      light: drawingPixels(day.pixels),
      ...(night && { dark: drawingPixels(night.pixels) }),
    };
  }

  async advanceSmudge<T>(stroke: Stroke, layer: string, read: (s: SmudgeSession) => T): Promise<T> {
    let state = this.smudges.get(stroke);
    if (!state) {
      state = { session: new SmudgeSession(stroke), pending: Promise.resolve() };
      this.smudges.set(stroke, state);
    }
    const session = state.session;
    const count = stroke.points.length / STRIDE;
    const job = state.pending.then(async () => {
      if (count <= session.processed) return read(session);
      const b = session.bounds(stroke.points, count);
      if (b) {
        const source = this.layers().find((l) => l.id === layer);
        if (!source) throw new Error("The smudge layer is no longer available.");
        session.supply(
          await this.themedSample(
            { minX: b.x, minY: b.y, maxX: b.x + b.width, maxY: b.y + b.height },
            { layer, rawLayer: true, background: false, pattern: false },
            [source],
          ),
        );
      }
      session.advance(stroke.points, count);
      return read(session);
    });
    state.pending = job.then(
      () => {},
      () => {},
    );
    return job;
  }

  async smudge(stroke: Stroke, layer: string, checkpoint = false): Promise<Stroke> {
    const length = stroke.points.length;
    const result = await this.advanceSmudge(stroke, layer, (s) => s.result());
    const frozen = checkpoint ? { ...stroke, points: stroke.points.slice(0, length) } : stroke;
    if (!checkpoint) this.smudges.delete(stroke);
    return result ? { ...frozen, patch: await packRaster(result) } : frozen;
  }
}
