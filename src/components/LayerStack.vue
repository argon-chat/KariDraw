<script setup lang="ts">
import { computed, ref } from "vue";
import type { Layer } from "../model";
import Icon from "./Icon.vue";
import { ROW_HEIGHT, useLayerReorder } from "./useLayerReorder";

const props = defineProps<{ layers: readonly Layer[]; active: string }>();
const emit = defineEmits<{
  select: [string];
  toggle: [string];
  move: [string, number];
  rename: [string, string];
}>();
const rows = computed(() => [...props.layers].reverse());
const list = ref<HTMLElement | null>(null);
const { source, slot, begin, track, drop, cancel, wasDrag } = useLayerReorder(
  list,
  () => props.layers,
  (id, index) => emit("move", id, index),
);
const sourceIndex = computed(() => rows.value.findIndex((layer) => layer.id === source.value));
const editing = ref<string | null>(null);
const draft = ref("");
const vFocus = {
  mounted: (el: HTMLInputElement) => {
    el.focus();
    el.select();
  },
};

function rename(layer: Layer) {
  draft.value = layer.name;
  editing.value = layer.id;
}

function commit() {
  if (editing.value) emit("rename", editing.value, draft.value);
  editing.value = null;
}

function select(id: string, event: MouseEvent) {
  if (!wasDrag(id) || event.detail === 0) emit("select", id);
}

function nudge(event: KeyboardEvent, id: string, visual: number) {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  event.preventDefault();
  event.stopPropagation();
  emit("move", id, rows.value.length - 1 - visual + (event.key === "ArrowUp" ? 1 : -1));
}
</script>

<template>
  <ul
    ref="list"
    class="list"
    aria-label="Layer stack, top layer first"
    @pointermove="track"
    @pointerup="drop"
    @pointercancel="cancel"
    @lostpointercapture="cancel"
  >
    <li
      v-for="(layer, visual) in rows"
      :key="layer.id"
      class="row"
      :data-layer-id="layer.id"
      :style="{ height: `${ROW_HEIGHT}px` }"
      :class="{ active: layer.id === active, hidden: !layer.visible, dragging: source === layer.id }"
      @click="select(layer.id, $event)"
    >
      <button
        class="icon-button small grip"
        :aria-label="`Reorder ${layer.name}`"
        :disabled="rows.length < 2"
        @pointerdown="begin($event, layer.id, visual)"
        @click.stop
        @keydown="nudge($event, layer.id, visual)"
      >
        <Icon name="grip" :size="16" />
      </button>
      <input
        v-if="editing === layer.id"
        v-focus
        v-model="draft"
        class="rename"
        aria-label="Layer name"
        @keydown.enter="commit"
        @keydown.esc.stop="editing = null"
        @blur="commit"
        @click.stop
      />
      <button
        v-else
        class="layer-name"
        :aria-pressed="layer.id === active"
        :aria-label="`Select ${layer.name}`"
        @pointerdown="begin($event, layer.id, visual)"
        @dblclick="rename(layer)"
        @keydown.f2.prevent.stop="rename(layer)"
      >
        {{ layer.name }}
      </button>
      <span v-if="layer.opacity < 1" class="meta">{{ Math.round(layer.opacity * 100) }}%</span>
      <span v-if="layer.strokes.length" class="meta">{{ layer.strokes.length }}</span>
      <button
        class="icon-button small"
        :aria-label="layer.visible ? `Hide ${layer.name}` : `Show ${layer.name}`"
        @click.stop="emit('toggle', layer.id)"
      >
        <Icon :name="layer.visible ? 'eye' : 'hidden'" :size="16" />
      </button>
      <span
        v-if="visual === slot && visual !== sourceIndex"
        class="insertion"
        :class="{ below: visual > sourceIndex }"
        aria-hidden="true"
      />
    </li>
  </ul>
</template>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  list-style: none;
  margin: 0;
  padding: 0;
  min-height: 38px;
  max-height: 340px;
  overflow-y: auto;
}
.row {
  position: relative;
  box-sizing: border-box;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 4px;
  border-radius: 9px;
}
.row:hover {
  background: #ffffff0d;
}
.row.active {
  background: #ffffff1f;
}
.row.dragging {
  background: #ffffff2a;
}
.row.hidden .layer-name,
.meta {
  color: #b7b7bf;
}
.meta {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.grip {
  touch-action: none;
  cursor: grab;
  color: #c4c4ca;
}
.grip:disabled {
  cursor: default;
}
.row.dragging .grip,
.row.dragging .layer-name {
  cursor: grabbing;
}
.layer-name,
.rename {
  min-width: 0;
  flex: 1;
  font: inherit;
  font-size: 13px;
  border-radius: 5px;
}
.layer-name {
  height: 32px;
  padding: 0 4px;
  background: transparent;
  border: none;
  text-align: left;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  touch-action: none;
  cursor: pointer;
}
.layer-name:focus-visible {
  outline: 2px solid #ffffffd0;
}
.rename {
  height: 26px;
  padding: 0 4px;
  border: 1px solid #ffffff3a;
  background: #ffffff12;
  color: #f2f2f4;
}
.insertion {
  position: absolute;
  left: 4px;
  right: 4px;
  top: 0;
  height: 2px;
  background: #f2f2f4;
  pointer-events: none;
}
.insertion.below {
  top: auto;
  bottom: 0;
}
</style>
