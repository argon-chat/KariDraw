import type { Stroke } from "../model";
import type { Command } from "./commands";
import type { DrawSnapshot } from "../recording/events";

export type StrokeWrite =
  | { kind: "put"; layer: string; stroke: Stroke }
  | { kind: "delete"; layer: string; seq: number }
  | { kind: "drop"; layer: string }
  | { kind: "wipe" };

export type PersistDocument = (write?: StrokeWrite) => void;

function editedStrokes(strokes: readonly Stroke[], removed: readonly Stroke[], added: readonly Stroke[]) {
  const gone = removed.length ? new Set(removed) : null;
  const kept = gone ? strokes.filter((s) => !gone.has(s)) : strokes;
  if (!added.length) return kept;
  const merged = kept.concat(added);
  const previous = kept.at(-1)?.seq ?? -Infinity;
  if (added.some((s, i) => s.seq < (i ? added[i - 1]!.seq : previous))) merged.sort((a, b) => a.seq - b.seq);
  return merged;
}

/** Apply one history step and queue only the stroke rows it changed for persistence. */
export function applyCommand(
  state: DrawSnapshot,
  command: Command,
  forward: boolean,
  persist: PersistDocument,
): DrawSnapshot {
  if (command.kind === "group") {
    let next = state;
    for (const step of forward ? command.steps : [...command.steps].reverse()) {
      next = applyCommand(next, step, forward, persist);
    }
    const active = forward ? command.active : command.previous;
    if (active === next.active || !next.layers.some((l) => l.id === active)) return next;
    persist();
    return { ...next, active };
  }
  if (command.kind === "canvas-size") {
    persist();
    return { ...state, canvasSize: forward ? command.to : command.from };
  }

  let { active } = state;
  const list = [...state.layers];
  const index = (id: string) => list.findIndex((layer) => layer.id === id);
  switch (command.kind) {
    case "edit": {
      const i = index(command.layer);
      const layer = list[i];
      if (!layer) return state;
      const [removed, added] = forward ? [command.removed, command.added] : [command.added, command.removed];
      list[i] = { ...layer, strokes: editedStrokes(layer.strokes, removed, added) };
      for (const s of removed) persist({ kind: "delete", layer: layer.id, seq: s.seq });
      for (const stroke of added) persist({ kind: "put", layer: layer.id, stroke });
      return { ...state, layers: list, active };
    }
    case "add-layer":
    case "delete-layer": {
      const { layer, index } = command;
      if ((command.kind === "add-layer") === forward) {
        list.splice(index, 0, layer);
        active = layer.id;
        for (const stroke of layer.strokes) persist({ kind: "put", layer: layer.id, stroke });
      } else {
        list.splice(index, 1);
        if (active === layer.id) active = list[Math.max(0, index - 1)]?.id ?? "";
        persist({ kind: "drop", layer: layer.id });
      }
      break;
    }
    case "move-layer": {
      const [from, to] = forward ? [command.from, command.to] : [command.to, command.from];
      list.splice(to, 0, ...list.splice(from, 1));
      break;
    }
    case "rename-layer":
    case "layer-opacity":
    case "properties": {
      const i = index(command.id);
      if (i < 0) return state;
      const changes =
        command.kind === "rename-layer"
          ? { name: forward ? command.to : command.from }
          : command.kind === "layer-opacity"
            ? { opacity: forward ? command.to : command.from }
            : forward
              ? command.to
              : command.from;
      list[i] = { ...list[i]!, ...changes };
      break;
    }
    case "clear":
    case "replace": {
      const layers = forward ? command.after : command.before;
      persist({ kind: "wipe" });
      for (const layer of layers) for (const stroke of layer.strokes) persist({ kind: "put", layer: layer.id, stroke });
      if (!layers.some((l) => l.id === active)) active = layers.at(-1)?.id ?? "";
      return { ...state, layers, active };
    }
  }
  persist();
  return { ...state, layers: list, active };
}
