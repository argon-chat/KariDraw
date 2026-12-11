import type { Layer } from "./model";

/** A layer operator which depends on the destination needs compositing before a merge. */
export function rasterMerge(lower: Layer, upper: Layer): boolean {
  // A flattened image cannot retain paint concealed by the other layer.
  if (!lower.visible || !upper.visible) return false;
  for (const layer of [lower, upper]) {
    if ((layer.blendMode ?? "normal") !== "normal" || layer.clipping || layer.alphaLocked) return true;
    for (const stroke of layer.strokes) if (stroke.alphaLocked) return true;
  }
  return false;
}
