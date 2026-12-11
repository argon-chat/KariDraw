<script setup lang="ts">
import { computed } from "vue";
import { BLEND_MODES, type BlendMode, type Layer } from "../model";
import { hideTip, showTip } from "../tooltip";
import { rasterMerge } from "../merge";
import Icon from "./Icon.vue";
import Slider from "./Slider.vue";
import LayerStack from "./LayerStack.vue";

const props = defineProps<{ layers: readonly Layer[]; active: string }>();
const emit = defineEmits<{
  select: [string];
  toggle: [string];
  add: [];
  duplicate: [string];
  merge: [string];
  remove: [string];
  move: [string, number];
  rename: [string, string];
  properties: [string, Partial<Pick<Layer, "blendMode" | "clipping" | "alphaLocked">>];
  opacity: [string, number, boolean];
}>();

const current = computed(() => props.layers.find((l) => l.id === props.active));
const activeIndex = computed(() => props.layers.findIndex((l) => l.id === props.active));
const mergePixels = computed(() => {
  const upper = current.value,
    lower = props.layers[activeIndex.value - 1];
  return !!lower && !!upper && rasterMerge(lower, upper);
});
const mergeHidden = computed(() => {
  const lower = props.layers[activeIndex.value - 1];
  return !!lower && (!lower.visible || !current.value?.visible);
});
const mergeHint = computed(() =>
  mergePixels.value ? "Merge down as pixels to preserve the layer effects" : "Merge down",
);
</script>

<template>
  <div class="popover pill layers" role="dialog" aria-label="Layers">
    <LayerStack
      :layers="layers"
      :active="active"
      @select="(id) => emit('select', id)"
      @toggle="(id) => emit('toggle', id)"
      @move="(id, index) => emit('move', id, index)"
      @rename="(id, name) => emit('rename', id, name)"
    />
    <div class="order-tools" role="group" aria-label="Layer order">
      <button
        id="raise-layer"
        class="text-button small"
        :disabled="activeIndex < 0 || activeIndex >= layers.length - 1"
        @click="emit('move', active, activeIndex + 1)"
      >
        <Icon name="up" :size="16" />Move up
      </button>
      <button
        id="lower-layer"
        class="text-button small"
        :disabled="activeIndex < 1"
        @click="emit('move', active, activeIndex - 1)"
      >
        <Icon name="down" :size="16" />Move down
      </button>
    </div>
    <div v-if="current" class="opacity">
      <label class="blend-select"
        >Blend mode
        <select
          id="layer-blend"
          aria-label="Blend mode"
          :value="current.blendMode ?? 'normal'"
          @change="
            emit('properties', current!.id, { blendMode: ($event.target as HTMLSelectElement).value as BlendMode })
          "
        >
          <option v-for="m in BLEND_MODES" :key="m" :value="m">
            {{ m === "add" ? "Add (linear dodge)" : m.charAt(0).toUpperCase() + m.slice(1).replace("-", " ") }}
          </option>
        </select>
      </label>
      <div class="segmented">
        <button
          id="layer-clipping"
          class="seg"
          :class="{ on: current.clipping }"
          :aria-pressed="!!current.clipping"
          @click="emit('properties', current.id, { clipping: !current.clipping })"
        >
          Clip to below
        </button>
        <button
          id="layer-lock"
          class="seg"
          :class="{ on: current.alphaLocked }"
          :aria-pressed="!!current.alphaLocked"
          @click="emit('properties', current.id, { alphaLocked: !current.alphaLocked })"
        >
          Lock alpha
        </button>
      </div>
      <Slider
        id="layer-opacity"
        label="Opacity"
        :value="current.opacity"
        :min="0"
        :max="1"
        :text="`${Math.round(current.opacity * 100)}%`"
        @input="(v) => emit('opacity', current!.id, v, false)"
        @change="(v) => emit('opacity', current!.id, v, true)"
      />
    </div>
    <small v-if="mergePixels" class="merge-note">Merge down rasterizes these layer effects.</small>
    <small v-else-if="mergeHidden" class="merge-note">Merge down keeps the hidden strokes as vectors.</small>
    <div class="footer">
      <button id="add-layer" class="text-button" @click="emit('add')"><Icon name="plus" :size="16" />New layer</button>
      <span class="tools">
        <button
          id="duplicate-layer"
          class="icon-button small"
          aria-label="Duplicate layer"
          @click="emit('duplicate', active)"
          @pointerenter="showTip($event, 'Duplicate layer', true)"
          @pointerleave="hideTip"
        >
          <Icon name="copy" :size="16" />
        </button>
        <button
          id="merge-layer"
          class="icon-button small"
          :aria-label="mergeHint"
          :disabled="activeIndex < 1"
          @click="emit('merge', active)"
          @pointerenter="showTip($event, mergeHint, true)"
          @pointerleave="hideTip"
        >
          <Icon name="merge" :size="16" />
        </button>
        <button
          id="delete-layer"
          class="icon-button small"
          aria-label="Delete layer"
          :disabled="layers.length < 2"
          @click="emit('remove', active)"
          @pointerenter="showTip($event, 'Delete layer', true)"
          @pointerleave="hideTip"
        >
          <Icon name="trash" :size="16" />
        </button>
      </span>
    </div>
  </div>
</template>

<style scoped>
.layers {
  width: 280px;
  max-height: calc(100vh - 60px);
  display: flex;
  flex-direction: column;
  padding: 6px;
  overflow-y: auto;
}
.order-tools {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
  padding: 2px 0;
  border-bottom: 1px solid #ffffff14;
}
.order-tools,
.opacity,
.footer,
.merge-note {
  flex-shrink: 0;
}
.merge-note {
  display: block;
  padding: 6px 8px;
  color: #c4c4ca;
}
.blend-select {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  gap: 10px;
}
.blend-select select {
  color: #f2f2f4;
  background: #353539;
  border: 0;
  border-radius: 6px;
  padding: 4px 6px;
}
.opacity {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 6px;
  margin-top: 6px;
}
.footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid #ffffff14;
}
.tools {
  display: flex;
  gap: 2px;
}
</style>
