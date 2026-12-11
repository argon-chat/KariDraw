import { ImageDecoder, ImageEncoder } from "skathi:image";
import { MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from "../document/rasterLimits";
import type { RasterPatch } from "../model";
import { fileErrorIs } from "./fileWrites";
import { hasJpegPictureIndex, importImageType } from "./importFormats";
import { cacheImagePixels } from "./rasterImages";

export async function decodeImportedImage(file: File, remainingPixels: number): Promise<RasterPatch> {
  const type = importImageType(file);
  if (!type) throw new Error("Choose a PNG, JPEG, WebP, BMP, GIF, TGA or QOI image.");
  if (!file.size || file.size > MAX_IMAGE_BYTES) throw new Error("Choose a nonempty image up to 68 MiB.");
  const data = new Uint8Array(await file.arrayBuffer());
  const decoder = new ImageDecoder({ data, type });
  try {
    const { width, height } = await decoder.info();
    if (
      width < 1 ||
      height < 1 ||
      width > MAX_IMAGE_SIDE ||
      height > MAX_IMAGE_SIDE ||
      width * height > MAX_IMAGE_PIXELS
    )
      throw new Error("Images can contain up to 16,777,216 pixels, with at most 8,192 pixels on either side.");
    if (width * height > remainingPixels)
      throw new Error("This image would exceed the drawing's 32 million raster pixels. Choose a smaller image.");
    await decoder.tracks.ready;
    if (
      decoder.tracks.animated ||
      decoder.tracks.frameCount !== 1 ||
      (type === "image/jpeg" && hasJpegPictureIndex(data))
    )
      throw new Error("Choose a still image. Animations and multi-picture files cannot be imported.");
    const { image, complete } = await decoder.decode();
    try {
      if (!complete || image.width !== width || image.height !== height) throw new Error("The image is incomplete.");
      const png = await ImageEncoder.encode(image, { type: "image/png" });
      if (png.length > MAX_IMAGE_BYTES)
        throw new Error("The decoded image exceeds the drawing's raster storage limit.");
      const patch = { x: 0, y: 0, width, height, png };
      cacheImagePixels(patch, image.pixels);
      return patch;
    } finally {
      image.close();
    }
  } catch (error) {
    if (fileErrorIs(error, "EncodingError"))
      throw new Error("The file is incomplete or its contents do not match its format.");
    throw error;
  } finally {
    decoder.close();
  }
}
