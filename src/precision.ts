import { clamp, STRIDE, type Stroke } from "./model";

export const coordinate16 = (value: number) => Math.round(value * 16) / 16;
export const pressure12 = (value: number) => Math.round(clamp(value, 0, 1) * 4095) / 4095;
export const fraction16 = (value: number) => Math.round(clamp(value, 0, 1) * 65535) / 65535;

export function canonicalPoint(
  x: number,
  y: number,
  pressure: number,
  tiltX: number,
  tiltY: number,
  twist: number,
  ms: number,
): [number, number, number, number, number, number, number] {
  return [
    coordinate16(x),
    coordinate16(y),
    pressure12(pressure),
    Math.round(clamp(tiltX, -90, 90)),
    Math.round(clamp(tiltY, -90, 90)),
    ((Math.round(twist) % 360) + 360) % 360,
    Math.max(0, Math.round(ms)),
  ];
}

/** Migrate a legacy stroke, retaining its identity when its persisted row is already on the grid. */
export function canonicalStroke(stroke: Stroke): Stroke {
  const a = stroke.points;
  let points: number[] | undefined;
  const origin = a[6] ?? 0;
  let previousTime = 0;
  for (let i = 0; i < a.length; i += STRIDE) {
    const sample = canonicalPoint(
      a[i]!,
      a[i + 1]!,
      a[i + 2]!,
      a[i + 3]!,
      a[i + 4]!,
      a[i + 5]!,
      Math.max(previousTime, a[i + 6]! - origin),
    );
    previousTime = sample[6];
    if (!points) {
      for (let j = 0; j < STRIDE; j++)
        if (sample[j] !== a[i + j]) {
          points = a.slice(0, i);
          break;
        }
    }
    points?.push(...sample);
  }
  const result = { ...stroke, points: points ?? a };
  let changed = points !== undefined;
  for (const key of ["density", "scatter", "opacity", "hardness"] as const) {
    const value = stroke[key];
    if (value !== undefined && value !== fraction16(value)) {
      result[key] = fraction16(value);
      changed = true;
    }
  }
  if (stroke.contours) {
    let rings: number[][] | undefined;
    for (const [i, ring] of stroke.contours.entries()) {
      if (ring.every(onGrid)) continue;
      rings ??= [...stroke.contours];
      rings[i] = ring.map(coordinate16);
    }
    if (rings) {
      result.contours = rings;
      changed = true;
    }
  }
  return changed ? result : stroke;
}

const onGrid = (value: number) => coordinate16(value) === value;
