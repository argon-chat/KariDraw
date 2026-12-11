import { Base64 } from "skathi:encoding";
import { ImageDecoder, ImageEncoder } from "skathi:image";
import { STRIDE, type RasterPatch, type Stroke } from "../model";
import { drawingPixels, SmudgeSession, type RasterPlanes } from "../smudge";

const decoded = new WeakMap<Uint8Array, RasterPlanes>();
const decoding = new WeakMap<Uint8Array, Promise<RasterPlanes>>();
export const cachedRaster = (patch: RasterPatch) => decoded.get(patch.png);

/** The native decoder detaches its pixel view on close. Keep one bulk copy for rendering and picking. */
export function cacheImagePixels(patch: RasterPatch, rgba: Uint8Array) {
  const { x, y, width, height } = patch;
  const light = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.byteLength / 4).slice();
  decoded.set(patch.png, { x, y, width, height, light });
}

function bytes(pixels: Uint32Array) {
  return new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength);
}

export async function encodePng(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const bitmap = await createImageBitmap({ data: pixels, width, height });
  try {
    const png = await ImageEncoder.encode(bitmap, { type: "image/png" });
    return png.buffer instanceof ArrayBuffer
      ? new Uint8Array(png.buffer, png.byteOffset, png.byteLength)
      : new Uint8Array(png);
  } finally {
    bitmap.close();
  }
}

async function decodePng(data: Uint8Array, width: number, height: number): Promise<Uint32Array> {
  const decoder = new ImageDecoder({ data, type: "image/png" });
  try {
    const { image } = await decoder.decode();
    try {
      if (image.width !== width || image.height !== height)
        throw new Error("Paint sample dimensions do not match its PNG.");
      const pixels = image.pixels;
      // The decoder owns the pixels until close(). The cache owns the copy.
      return new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.byteLength / 4).slice();
    } finally {
      image.close();
    }
  } finally {
    decoder.close();
  }
}

export function loadRaster(patch: RasterPatch): Promise<RasterPlanes> {
  const ready = cachedRaster(patch);
  if (ready) return Promise.resolve(ready);
  const running = decoding.get(patch.png);
  if (running) return running;
  const job = (async () => {
    const { x, y, width, height } = patch;
    const [light, dark, coverage] = await Promise.all([
      decodePng(patch.png, width, height),
      patch.darkPng ? decodePng(patch.darkPng, width, height) : undefined,
      patch.coveragePng ? decodePng(patch.coveragePng, width, height) : undefined,
    ]);
    const planes = { x, y, width, height, light, ...(dark && { dark }), ...(coverage && { coverage }) };
    decoded.set(patch.png, planes);
    return planes;
  })().finally(() => decoding.delete(patch.png));
  decoding.set(patch.png, job);
  return job;
}
export async function packRaster(planes: RasterPlanes): Promise<RasterPatch> {
  const { x, y, width, height, light, dark, coverage } = planes;
  if (
    width > 4096 ||
    height > 4096 ||
    width * height > 2500000 ||
    width * height * (1 + Number(!!dark) + Number(!!coverage)) > 6000000
  )
    throw new Error("This paint sample exceeds the recording pixel limit.");
  const [png, darkPng, coveragePng] = await Promise.all([
    encodePng(bytes(light), width, height),
    dark ? encodePng(bytes(dark), width, height) : undefined,
    coverage ? encodePng(bytes(coverage), width, height) : undefined,
  ]);
  const patch = { x, y, width, height, png, ...(darkPng && { darkPng }), ...(coveragePng && { coveragePng }) };
  decoded.set(png, planes);
  return patch;
}
export const pngUrl = (png: Uint8Array) => "data:image/png;base64," + Base64.encode(png);

export async function upgradeRaster(stroke: Stroke): Promise<Stroke> {
  const old = stroke.patch;
  if (!old || old.png instanceof Uint8Array || !("rgba" in old) || typeof old.rgba !== "string") return stroke;
  const raw = Base64.decode(old.rgba);
  const px = new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.byteLength);
  const { x, y, width, height, transform } = old;
  if (px.length !== width * height * 4) throw new Error("The saved paint sample is incomplete.");
  let planes: RasterPlanes | null = { x, y, width, height, light: drawingPixels(px) };
  if (stroke.tool === "smudge") {
    const m = transform;
    const points = new Float64Array(stroke.points);
    let scaled = stroke.width;
    if (m) {
      const det = m[0] * m[3] - m[1] * m[2];
      scaled /= Math.sqrt(Math.abs(det));
      for (let i = 0; i < points.length; i += STRIDE) {
        const x = points[i]! - m[4],
          y = points[i + 1]! - m[5];
        points[i] = (m[3] * x - m[2] * y) / det;
        points[i + 1] = (m[0] * y - m[1] * x) / det;
      }
    }
    const session = new SmudgeSession({ ...stroke, width: scaled });
    session.supply(planes);
    session.advance(points, points.length / STRIDE);
    planes = session.result();
  }
  if (!planes) {
    const { patch: _, ...empty } = stroke;
    return empty;
  }
  const patch = await packRaster(planes);
  if (transform) patch.transform = transform;
  return { ...stroke, patch };
}
