export type { Bounds } from "./geometry";
export { Mesh, VERTEX_BYTES } from "./brushes/mesh";
export { LiveShape, LiveStroke, type LiveSource } from "./brushes/live";
export { trace } from "./brushes/trace";
export { estimateStrokeVertices, MAX_FILL_VERTICES, tessellate, tessellatePages } from "./brushes/tessellate";
