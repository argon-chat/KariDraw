import { onBeforeUnmount, ref, type Ref } from "vue";
import { clamp, type Layer } from "../model";

export const ROW_HEIGHT = 38;
const SCROLL_EDGE = 24;

interface Drag {
  id: string;
  pointer: number;
  owner: HTMLElement;
  visual: number;
  layers: readonly Layer[];
  startY: number;
  y: number;
  scroll: number;
  top: number;
  bottom: number;
}

/** Preview a drop in top-first display order. Commit one document move on release. */
export function useLayerReorder(
  list: Ref<HTMLElement | null>,
  getLayers: () => readonly Layer[],
  move: (id: string, index: number) => void,
) {
  const source = ref<string | null>(null);
  const slot = ref(-1);
  let drag: Drag | null = null;
  let frame = 0;
  let consumed: string | null = null;

  function begin(e: PointerEvent, id: string, visual: number) {
    if (drag || e.button !== 0 || !list.value) return;
    consumed = null;
    const layers = getLayers();
    if (layers.length < 2) return;
    const box = list.value.getBoundingClientRect();
    const owner = e.currentTarget;
    if (!(owner instanceof HTMLElement)) return;
    owner.setPointerCapture(e.pointerId);
    drag = {
      id,
      pointer: e.pointerId,
      owner,
      visual,
      layers,
      startY: e.clientY,
      y: e.clientY,
      scroll: list.value.scrollTop,
      top: box.y,
      bottom: box.y + box.height,
    };
  }

  function updateSlot(d: Drag) {
    if (!list.value) return;
    const dy = d.y - d.startY + list.value.scrollTop - d.scroll;
    if (!source.value && Math.abs(dy) < 4) return;
    source.value = d.id;
    slot.value = clamp(d.visual + Math.round(dy / ROW_HEIGHT), 0, d.layers.length - 1);
  }

  function scrollAtEdge() {
    frame = 0;
    const el = list.value;
    if (!drag || !source.value || !el) return;
    const dy =
      drag.y < drag.top + SCROLL_EDGE
        ? -Math.min(SCROLL_EDGE, drag.top + SCROLL_EDGE - drag.y)
        : Math.max(0, Math.min(SCROLL_EDGE, drag.y - drag.bottom + SCROLL_EDGE));
    if (!dy) return;
    const before = el.scrollTop;
    const after = clamp(before + dy / 2, 0, Math.max(0, el.scrollHeight - el.clientHeight));
    if (Math.abs(after - before) < 0.5) return;
    el.scrollTop = after;
    updateSlot(drag);
    frame = requestAnimationFrame(scrollAtEdge);
  }

  function track(e: PointerEvent) {
    if (!drag || drag.pointer !== e.pointerId) return;
    drag.y = e.clientY;
    updateSlot(drag);
    if (!frame && source.value) frame = requestAnimationFrame(scrollAtEdge);
  }

  function clear() {
    const d = drag;
    drag = null;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (source.value) consumed = source.value;
    source.value = null;
    slot.value = -1;
    if (d?.owner.hasPointerCapture(d.pointer)) d.owner.releasePointerCapture(d.pointer);
  }

  function drop(e: PointerEvent) {
    if (!drag || drag.pointer !== e.pointerId) return;
    const d = drag;
    d.y = e.clientY;
    updateSlot(d);
    const to = slot.value;
    clear();
    const layers = getLayers();
    if (
      to < 0 ||
      to === d.visual ||
      layers.length !== d.layers.length ||
      layers.some((l, i) => l.id !== d.layers[i]!.id)
    )
      return;
    move(d.id, layers.length - 1 - to);
  }

  function cancel(e: PointerEvent) {
    if (drag?.pointer === e.pointerId) clear();
  }

  function wasDrag(id: string) {
    const handled = id === consumed;
    consumed = null;
    return handled;
  }

  onBeforeUnmount(clear);
  return { source, slot, begin, track, drop, cancel, wasDrag };
}
