import { clamp } from "../model";
import type { Point } from "../geometry";

/** Skathi's packets already include the dispatched position as their last reading. */
export function actualReadings(e: PointerEvent): readonly PointerEvent[] {
  const readings = e.getCoalescedEvents?.();
  return readings?.length ? readings : [e];
}

/**
 * The stabilizer is a string in screen pixels. Its radius bounds the lag in every direction,
 * independent of frame rate. A zero setting leaves every hardware position untouched.
 */
export class StrokeFilter {
  private readonly radius: number;
  private last?: Point;

  constructor(amount: number) {
    this.radius = 28 * clamp(amount, 0, 1) ** 2;
  }

  position(x: number, y: number): Point {
    if (!this.last || this.radius === 0) return (this.last = { x, y });
    const dx = x - this.last.x;
    const dy = y - this.last.y;
    const distance = Math.hypot(dx, dy);
    if (distance > this.radius) {
      this.last = { x: x - (dx / distance) * this.radius, y: y - (dy / distance) * this.radius };
    }
    return this.last;
  }
}
