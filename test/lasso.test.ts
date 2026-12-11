import { expect, test } from "bun:test";
import { estimateStrokeVertices, LiveStroke, Mesh, tessellate } from "../src/ink";
import type { Stroke } from "../src/model";

function lasso(): Stroke {
  return { seq: 1, tool: "lasso-fill", color: "#3B82F6", opacity: 0.6, width: 1, points: [] };
}

test("a dense self-crossing live lasso appends each new edge and matches its committed mesh", () => {
  const live = new LiveStroke(lasso());
  for (let i = 0; i < 4000; i++) {
    const angle = i * 2.35;
    live.add(40 * Math.cos(angle), 24 * Math.sin(angle), 0.8, 0, 0, 0, i);
    if (i % 40 === 0) {
      live.build([]);
      expect(live.settled.count).toBe(Math.max(0, i - 1) * 3);
      expect(live.tail.count).toBe(i < 2 ? 0 : 6);
    }
  }
  live.build([]);
  const committed = new Mesh();
  tessellate(live.stroke, committed);
  expect(committed.count).toBe(12000);
  expect(estimateStrokeVertices(live.stroke, 300000)).toBe(committed.count);
  expect(Buffer.concat([live.settled.view(), live.tail.view()]).equals(committed.view())).toBe(true);
});

test("a compound lasso gives each ring its own fan and shades them with one cover", () => {
  const stroke = lasso();
  stroke.contours = [
    [0, 0, 12, 0, 12, 10, 0, 10],
    [3, 3, 8, 3, 6, 8],
  ];
  const mesh = new Mesh();
  expect(tessellate(stroke, mesh)).toEqual({ minX: 0, minY: 0, maxX: 12, maxY: 10 });
  expect(mesh.count).toBe(2 * 3 + 3 + 6);
  expect(estimateStrokeVertices(stroke, 300000)).toBe(mesh.count);
});
