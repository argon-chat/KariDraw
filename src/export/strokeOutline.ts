import { trace } from "../ink";
import type { Stroke } from "../model";

const n = (v: number) => String(Math.round(v * 100) / 100);

/** The stroke's outline as a filled path: its left edge, the end cap, its right edge back, the start cap. */
export function strokeOutline(stroke: Stroke): string {
  const xs: number[] = [];
  const ys: number[] = [];
  const rs: number[] = [];
  trace(stroke, (x, y, r) => {
    const last = xs.length - 1;
    if (last >= 0 && Math.hypot(x - xs[last]!, y - ys[last]!) < 0.05) {
      rs[last] = Math.max(rs[last]!, r);
      return;
    }
    xs.push(x);
    ys.push(y);
    rs.push(r);
  });
  const count = xs.length;
  if (!count) return "";
  if (count === 1) {
    const r = rs[0]!;
    return `M${n(xs[0]! - r)} ${n(ys[0]!)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;
  }
  const left: string[] = [];
  const right: string[] = [];
  // A few pressure-scaled gaps along the ribbon carry the bristle texture into a vector path.
  const grooves = stroke.bristle
    ? [-0.79, 0.62, 0.87].map((offset) => ({ offset, left: [] as string[], right: [] as string[] }))
    : [];
  for (let i = 0; i < count; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(count - 1, i + 1);
    const dx = xs[b]! - xs[a]!;
    const dy = ys[b]! - ys[a]!;
    const d = Math.hypot(dx, dy) || 1;
    const r = rs[i]!;
    const point = (fraction: number) => `${n(xs[i]! - (dy / d) * r * fraction)} ${n(ys[i]! + (dx / d) * r * fraction)}`;
    left.push(point(1));
    right.push(point(-1));
    if (i > 0 && i < count - 1)
      for (const groove of grooves) {
        groove.left.push(point(groove.offset - 0.018));
        groove.right.push(point(groove.offset + 0.018));
      }
  }
  const end = rs[count - 1]!;
  const start = rs[0]!;
  return (
    `M${left.join("L")}` +
    `A${n(end)} ${n(end)} 0 0 0 ${right[count - 1]}` +
    `L${right.reverse().join("L")}` +
    `A${n(start)} ${n(start)} 0 0 0 ${left[0]}Z` +
    grooves
      .filter((g) => g.left.length > 1)
      .map((g) => `M${g.left.join("L")}L${g.right.reverse().join("L")}Z`)
      .join("")
  );
}
