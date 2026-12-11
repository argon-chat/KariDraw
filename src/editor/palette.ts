import { isColor, type Color } from "../model";

const recentLimit = 12;

export function canonicalColor(color: Color): Color {
  return color === "ink" ? color : color.toUpperCase();
}

/** Newest first. Keep adaptive ink distinct from a fixed black or white. */
export function recentColors(values: readonly unknown[]): Color[] {
  const colors = new Set<Color>();
  for (const value of values) {
    if (isColor(value)) colors.add(canonicalColor(value));
    if (colors.size === recentLimit) break;
  }
  return [...colors];
}

export const colorName = (color: Color) => (color === "ink" ? "Adaptive ink" : color);
export const displayColor = (color: Color, ink: string) => (color === "ink" ? ink : color);
