/** Formats offered by the file picker and recognized on desktop drops. */
const formats = [
  { type: "image/png", extensions: [".png", ".apng"] },
  { type: "image/jpeg", extensions: [".jpg", ".jpeg", ".jpe", ".jfif"] },
  { type: "image/webp", extensions: [".webp"] },
  { type: "image/bmp", extensions: [".bmp"] },
  { type: "image/gif", extensions: [".gif"] },
  { type: "image/x-tga", extensions: [".tga"] },
  { type: "image/qoi", extensions: [".qoi"] },
] as const;

type Format = (typeof formats)[number]["type"];
type FileInfo = Pick<File, "name" | "type">;

export const IMPORT_IMAGE_TYPES = [
  {
    description: "Still images",
    accept: Object.fromEntries(formats.map(({ type, extensions }) => [type, [...extensions]])),
  },
];

export function importImageType(file: FileInfo): Format | undefined {
  const suffix = /\.[^.]+$/.exec(file.name)?.[0].toLowerCase();
  for (const { type, extensions } of formats)
    if (suffix ? extensions.some((extension) => extension === suffix) : type === file.type.toLowerCase()) return type;
}

/** JPEG's MPF APP2 segment indexes several pictures even when a decoder exposes only the primary track. */
export function hasJpegPictureIndex(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) return false;
  let at = 2;
  while (at + 1 < bytes.length && bytes[at++] === 0xff) {
    while (bytes[at] === 0xff) at++;
    const marker = bytes[at++];
    // The marker table ends at the first scan or end of image.
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 1 || (marker !== undefined && marker >= 0xd0 && marker <= 0xd7)) continue;
    if (at + 2 > bytes.length) break;
    const size = view.getUint16(at);
    if (size < 2 || size > bytes.length - at) break;
    if (marker === 0xe2 && size >= 6 && view.getUint32(at + 2) === 0x4d504600) return true;
    at += size;
  }
  return false;
}
