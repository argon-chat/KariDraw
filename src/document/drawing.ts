import { computed, ref, shallowRef } from "vue";
import type { DrawMutation, DrawSnapshot } from "../recording/events";
import type { Layer, Stroke } from "../model";
import { fraction16 } from "../precision";
import { applyCommand, type PersistDocument } from "./applyCommand";
import { commandMutation, type Command, type Properties, type Copies, type AtomicCommand } from "./commands";
import type { ProjectBinding } from "./fileBinding";
import { DEFAULT_CANVAS, sameCanvasSize, validCanvasSize, type CanvasSize } from "./canvas";

export interface DocumentSnapshot extends DrawSnapshot {
  revision: number;
  seq: number;
  state?: number;
  file?: ProjectBinding;
}

interface HistoryStep {
  command: Command;
  before: number;
  after: number;
}

const HISTORY = 200;
const blank = (n: number): Layer => ({ id: `layer-${n}`, name: `Layer ${n}`, visible: true, opacity: 1, strokes: [] });

export function isBlankDrawing(layers: readonly Layer[]) {
  const layer = layers[0];
  return (
    layers.length === 1 &&
    layer?.id === "layer-1" &&
    layer.name === "Layer 1" &&
    layer.visible &&
    layer.opacity === 1 &&
    !layer.clipping &&
    !layer.alphaLocked &&
    (!layer.blendMode || layer.blendMode === "normal") &&
    !layer.strokes.length
  );
}

/** Editable drawing and its bounded history, shared by every document tool. */
export function createDrawing(persist: PersistDocument) {
  let emit: ((command: object, direction: "do" | "undo" | "redo", mutation: () => DrawMutation) => void) | undefined;
  function publish(command: Command, direction: "do" | "undo" | "redo", stroke = false) {
    emit?.(command, direction, () => commandMutation(command, direction !== "undo", stroke));
  }

  const layers = shallowRef<readonly Layer[]>([blank(1)]);
  const active = ref("layer-1");
  const canvasSize = shallowRef<CanvasSize | null>(DEFAULT_CANVAS);
  const ready = ref(false);
  const documentBusy = ref(false);
  const done = shallowRef<readonly HistoryStep[]>([]);
  const undone = shallowRef<readonly HistoryStep[]>([]);
  const contentState = ref(0);
  const canUndo = computed(() => done.value.length > 0);
  const canRedo = computed(() => undone.value.length > 0);
  const strokeCount = computed(() => layers.value.reduce((n, l) => n + l.strokes.length, 0));
  let seq = 1;
  let revision = 0;
  const index = (id: string) => layers.value.findIndex((l) => l.id === id);

  function apply(command: Command, forward: boolean) {
    const next = applyCommand(
      { layers: layers.value, active: active.value, canvasSize: canvasSize.value },
      command,
      forward,
      persist,
    );
    layers.value = next.layers;
    active.value = next.active;
    canvasSize.value = next.canvasSize ?? null;
  }

  function run(c: Command, stroke = false) {
    if (!ready.value || documentBusy.value) return;
    apply(c, true);
    const step: HistoryStep = { command: c, before: contentState.value, after: ++revision };
    contentState.value = step.after;
    done.value = [...done.value.slice(1 - HISTORY), step];
    undone.value = [];
    publish(c, "do", stroke);
  }

  function undo() {
    const step = done.value.at(-1);
    if (!step || documentBusy.value) return;
    const c = step.command;
    apply(c, false);
    done.value = done.value.slice(0, -1);
    undone.value = [...undone.value, step];
    contentState.value = step.before;
    revision++;
    publish(c, "undo");
  }

  function redo() {
    const step = undone.value.at(-1);
    if (!step || documentBusy.value) return;
    const c = step.command;
    apply(c, true);
    undone.value = undone.value.slice(0, -1);
    done.value = [...done.value, step];
    contentState.value = step.after;
    revision++;
    publish(c, "redo");
  }

  /** A stroke number, unique in this drawing and above every earlier one. */
  const nextSeq = () => seq++;

  /** Adds strokes to the active layer as one step: a stroke, or a stroke and its mirrored copies. */
  function addStrokes(strokes: readonly Stroke[], target = active.value) {
    const layer = layers.value[index(target)];
    if (layer?.visible && strokes.length && !documentBusy.value) {
      for (const stroke of strokes) seq = Math.max(seq, stroke.seq + 1);
      run({ kind: "edit", layer: layer.id, removed: [], added: strokes }, true);
    }
  }

  /** Replaces `removed` with `added` in one layer, as one step. */
  function edit(layer: string, removed: readonly Stroke[], added: readonly Stroke[]) {
    if (index(layer) >= 0 && (removed.length || added.length)) run({ kind: "edit", layer, removed, added });
  }

  function nextLayerNumber() {
    const ids = new Set(layers.value.map((layer) => layer.id));
    let n = layers.value.length + 1;
    while (ids.has(`layer-${n}`)) n++;
    return n;
  }

  function addLayer() {
    const n = nextLayerNumber();
    run({ kind: "add-layer", layer: blank(n), index: index(active.value) + 1 });
  }

  function insertImageLayer(name: string, strokes: readonly Stroke[]) {
    if (!ready.value || documentBusy.value || !strokes.length || !name.trim()) return false;
    const at = index(active.value);
    if (at < 0) return false;
    const layer = {
      ...blank(nextLayerNumber()),
      name: name.trim(),
      strokes: strokes.map((s) => ({ ...s, seq: nextSeq() })),
    };
    run({ kind: "add-layer", layer, index: at + 1 });
    return true;
  }

  function setCanvasSize(size: CanvasSize | null) {
    if (
      !ready.value ||
      documentBusy.value ||
      (size !== null && !validCanvasSize(size)) ||
      sameCanvasSize(canvasSize.value, size)
    )
      return false;
    run({ kind: "canvas-size", from: canvasSize.value, to: size && { width: size.width, height: size.height } });
    return true;
  }

  function duplicateLayer(id: string) {
    const i = index(id);
    const layer = layers.value[i];
    if (!layer) return;
    const n = nextLayerNumber();
    const strokes = layer.strokes.map((s) => ({ ...s, seed: s.seed ?? s.seq, seq: nextSeq() }));
    const target = `layer-${n}`;
    run({
      kind: "group",
      active: target,
      previous: active.value,
      steps: [
        { kind: "add-layer", layer: { ...layer, id: target, name: `${layer.name} copy`, strokes: [] }, index: i + 1 },
        {
          kind: "edit",
          layer: target,
          removed: [],
          added: strokes,
          copies: layer.strokes.map((s, i) => ({ layer: id, seq: s.seq, as: strokes[i]!.seq })),
        },
      ],
    });
  }

  /**
   * Folds a layer into the one below it. Its strokes move over in order, above the lower layer's,
   * and keep their look: the layer's opacity is carried into each stroke.
   */
  function mergeDown(id: string, precomposited?: Layer) {
    const i = index(id);
    const upper = layers.value[i];
    const lower = layers.value[i - 1];
    if (!upper || !lower || (precomposited && precomposited.id !== lower.id)) return;
    const steps: AtomicCommand[] = [];
    if (precomposited) {
      const carried = precomposited.strokes;
      const before = new Set(lower.strokes),
        after = new Set(carried);
      const added = carried.filter((s) => !before.has(s));
      const removed = lower.strokes.filter((s) => !after.has(s));
      for (const s of added) seq = Math.max(seq, s.seq + 1);
      if (added.length || removed.length) steps.push({ kind: "edit", layer: lower.id, removed, added });
    } else {
      const separate =
        upper.strokes.some((s) => (s.tool === "eraser" || s.tool === "smudge") && !s.scope?.length) ||
        (upper.strokes[0]?.scope?.[0] !== undefined && upper.strokes[0].scope[0] === lower.strokes.at(-1)?.scope?.[0]);
      const group = seq;
      const added: Stroke[] = [],
        copies: Copies[number][] = [];
      const transfer = (s: Stroke, source: Layer, as: number, wrap: boolean) => {
        const opacity = fraction16((s.opacity ?? 1) * source.opacity);
        const scope = wrap ? [group, ...(s.scope ?? [])] : s.scope;
        const changes = { ...(opacity !== (s.opacity ?? 1) && { opacity }), ...(wrap && scope && { scope }) };
        added.push({ ...s, ...changes, seed: s.seed ?? s.seq, seq: as });
        copies.push({ layer: source.id, seq: s.seq, as, ...changes });
      };
      const removed = lower.opacity === 1 ? [] : lower.strokes;
      for (const s of removed) transfer(s, lower, s.seq, false);
      for (const s of upper.strokes) transfer(s, upper, nextSeq(), separate);
      if (added.length || removed.length) steps.push({ kind: "edit", layer: lower.id, removed, added, copies });
      if (lower.opacity !== 1) steps.push({ kind: "layer-opacity", id: lower.id, from: lower.opacity, to: 1 });
    }
    const properties = (l: Layer): Required<Properties> => ({
      visible: l.visible,
      alphaLocked: l.alphaLocked ?? false,
      clipping: l.clipping ?? false,
      blendMode: l.blendMode ?? "normal",
    });
    const from = properties(lower),
      to = precomposited ? properties(precomposited) : { ...from, visible: lower.visible || upper.visible };
    if (
      from.visible !== to.visible ||
      from.alphaLocked !== to.alphaLocked ||
      from.clipping !== to.clipping ||
      from.blendMode !== to.blendMode
    )
      steps.push({ kind: "properties", id: lower.id, from, to });
    if (precomposited && precomposited.opacity !== lower.opacity)
      steps.push({ kind: "layer-opacity", id: lower.id, from: lower.opacity, to: precomposited.opacity });
    if (precomposited && precomposited.name !== lower.name)
      steps.push({ kind: "rename-layer", id: lower.id, from: lower.name, to: precomposited.name });
    steps.push({ kind: "delete-layer", layer: upper, index: i });
    run({ kind: "group", steps, active: lower.id, previous: active.value });
  }

  function deleteLayer(id: string) {
    const i = index(id);
    const layer = layers.value[i];
    if (layer && layers.value.length > 1) run({ kind: "delete-layer", layer, index: i });
  }

  function moveLayer(id: string, to: number) {
    const from = index(id);
    if (from >= 0 && Number.isInteger(to) && to >= 0 && to < layers.value.length && to !== from)
      run({ kind: "move-layer", from, to });
  }

  function renameLayer(id: string, name: string) {
    const layer = layers.value[index(id)];
    const to = name.trim();
    if (layer && to && to !== layer.name) run({ kind: "rename-layer", id, from: layer.name, to });
  }

  /** Shows `opacity` on the layer while a slider moves, without a step in the history. */
  function previewOpacity(id: string, opacity: number) {
    if (documentBusy.value) return;
    layers.value = layers.value.map((l) => (l.id === id ? { ...l, opacity } : l));
  }

  function setOpacity(id: string, from: number, to: number) {
    from = fraction16(from);
    to = fraction16(to);
    if (from === to) return previewOpacity(id, to);
    previewOpacity(id, from);
    run({ kind: "layer-opacity", id, from, to });
  }

  function toggleLayer(id: string) {
    const l = layers.value[index(id)];
    if (l) setProperties(id, { visible: !l.visible });
  }

  function setProperties(id: string, to: Properties) {
    const l = layers.value[index(id)];
    if (!l) return;
    const from: Properties = {};
    if (to.visible !== undefined) from.visible = l.visible;
    if (to.clipping !== undefined) from.clipping = l.clipping ?? false;
    if (to.alphaLocked !== undefined) from.alphaLocked = l.alphaLocked ?? false;
    if (to.blendMode !== undefined) from.blendMode = l.blendMode ?? "normal";
    run({ kind: "properties", id, to, from });
  }

  function selectLayer(id: string) {
    if (documentBusy.value || index(id) < 0 || id === active.value) return;
    active.value = id;
    persist();
  }

  function replacement(after: readonly Layer[], activeId: string, size: CanvasSize | null): Command {
    for (const l of after) for (const s of l.strokes) seq = Math.max(seq, s.seq + 1);
    const steps: AtomicCommand[] = [{ kind: "replace", before: layers.value, after }];
    if (!sameCanvasSize(canvasSize.value, size))
      steps.push({
        kind: "canvas-size",
        from: canvasSize.value,
        to: size && { width: size.width, height: size.height },
      });
    return { kind: "group", steps, active: activeId, previous: active.value };
  }

  function replace(after: readonly Layer[], activeId = active.value, size = canvasSize.value) {
    if (!ready.value || documentBusy.value) return;
    const normalized = after.map((l) => {
      const opacity = fraction16(l.opacity);
      return l.opacity === opacity ? l : { ...l, opacity };
    });
    run(replacement(normalized, activeId, size));
  }

  function recoverDocument(
    after: readonly Layer[],
    activeId: string,
    lastRevision: number,
    size: CanvasSize | null = null,
  ) {
    apply(replacement(after, activeId, size), true);
    revision = lastRevision;
    contentState.value = lastRevision;
    done.value = [];
    undone.value = [];
  }

  function startDocument(after: readonly Layer[], activeId: string, size: CanvasSize | null = null) {
    if (!ready.value || documentBusy.value) return false;
    run(replacement(after, activeId, size));
    done.value = [];
    undone.value = [];
    return true;
  }

  function clear() {
    if (strokeCount.value)
      run({ kind: "clear", before: layers.value, after: layers.value.map((l) => ({ ...l, strokes: [] })) });
  }

  return {
    layers,
    active,
    canvasSize,
    setCanvasSize,
    ready,
    documentBusy,
    canUndo,
    canRedo,
    contentState,
    strokeCount,
    nextSeq,
    addStrokes,
    edit,
    addLayer,
    insertImageLayer,
    duplicateLayer,
    mergeDown,
    deleteLayer,
    moveLayer,
    renameLayer,
    previewOpacity,
    setOpacity,
    toggleLayer,
    setProperties,
    onCommand(fn: NonNullable<typeof emit>) {
      emit = fn;
    },
    selectLayer,
    replace,
    startDocument,
    recoverDocument,
    clear,
    undo,
    redo,
    revision: () => revision,
    snapshot: (): DocumentSnapshot => ({
      layers: layers.value,
      active: active.value,
      canvasSize: canvasSize.value,
      seq,
      revision,
      state: contentState.value,
    }),
    restore(saved: DocumentSnapshot) {
      layers.value = saved.layers;
      active.value = saved.active;
      canvasSize.value = saved.canvasSize ?? null;
      seq = saved.seq;
      revision = saved.revision;
      contentState.value = saved.state ?? saved.revision;
    },
  };
}
