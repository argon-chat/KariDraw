import type { DrawAtomic, DrawMutation } from "../recording/events";
import type { Layer, Stroke } from "../model";
import type { CanvasSize } from "./canvas";

export type Properties = Partial<Pick<Layer, "visible" | "alphaLocked" | "clipping" | "blendMode">>;
export type Copies = NonNullable<Extract<DrawAtomic, { kind: "edit" }>["copies"]>;
export type AtomicCommand =
  | { kind: "canvas-size"; from: CanvasSize | null; to: CanvasSize | null }
  | { kind: "edit"; layer: string; removed: readonly Stroke[]; added: readonly Stroke[]; copies?: Copies }
  | { kind: "add-layer"; layer: Layer; index: number }
  | { kind: "delete-layer"; layer: Layer; index: number }
  | { kind: "move-layer"; from: number; to: number }
  | { kind: "rename-layer"; id: string; from: string; to: string }
  | { kind: "layer-opacity"; id: string; from: number; to: number }
  | { kind: "properties"; id: string; from: Properties; to: Properties }
  | { kind: "replace" | "clear"; before: readonly Layer[]; after: readonly Layer[] };
export type Command =
  | AtomicCommand
  | { kind: "group"; steps: readonly AtomicCommand[]; active: string; previous: string };

function atomic(c: AtomicCommand, forward: boolean, stroke: boolean): DrawAtomic {
  switch (c.kind) {
    case "canvas-size":
      return { kind: "canvas-size", size: forward ? c.to : c.from };
    case "edit": {
      if (stroke && forward) return { kind: "stroke", layer: c.layer, strokes: c.added };
      const copies = forward ? c.copies : undefined;
      const copied = new Set(copies?.map((copy) => copy.as));
      return {
        kind: "edit",
        layer: c.layer,
        removed: (forward ? c.removed : c.added).map((s) => s.seq),
        added: forward ? (copies ? c.added.filter((s) => !copied.has(s.seq)) : c.added) : c.removed,
        ...(copies?.length && { copies }),
      };
    }
    case "add-layer":
    case "delete-layer":
      return (c.kind === "add-layer") === forward
        ? { kind: "add-layer", layer: c.layer, index: c.index }
        : { kind: "delete-layer", id: c.layer.id };
    case "move-layer":
      return { kind: "move-layer", from: forward ? c.from : c.to, to: forward ? c.to : c.from };
    case "rename-layer":
      return { kind: "layer", id: c.id, changes: { name: forward ? c.to : c.from } };
    case "layer-opacity":
      return { kind: "layer", id: c.id, changes: { opacity: forward ? c.to : c.from } };
    case "properties":
      return { kind: "layer", id: c.id, changes: forward ? c.to : c.from };
    case "clear":
      return forward ? { kind: "clear" } : { kind: "replace", layers: c.before };
    case "replace":
      return { kind: "replace", layers: forward ? c.after : c.before };
  }
}
export function commandMutation(command: Command, forward: boolean, stroke = false): DrawMutation {
  // SKEV 2.0 skips unknown members but retains the group as a history step for the following undo or redo.
  if (command.kind === "canvas-size") return { kind: "group", changes: [atomic(command, forward, false)] };
  if (command.kind !== "group") return atomic(command, forward, stroke);
  const steps = forward ? command.steps : [...command.steps].reverse();
  return {
    kind: "group",
    changes: steps.map((step) => atomic(step, forward, false)),
    active: forward ? command.active : command.previous,
  };
}
