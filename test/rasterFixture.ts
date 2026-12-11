import { deflateSync } from "node:zlib";
import { crc32 } from "../src/recording/codec/binary";

/** A transparent, noninterlaced RGBA8 PNG with real scanlines and chunk checksums. */
export function solidPng(width: number, height: number): Uint8Array<ArrayBuffer> {
  function chunk(name: string, data: Uint8Array) {
    const bytes = Buffer.alloc(data.length + 12);
    bytes.writeUInt32BE(data.length, 0);
    bytes.write(name, 4, "ascii");
    bytes.set(data, 8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, bytes.length - 4)), bytes.length - 4);
    return bytes;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const data = deflateSync(Buffer.alloc((width * 4 + 1) * height), { level: 1 });
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", header),
      chunk("IDAT", data),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}
