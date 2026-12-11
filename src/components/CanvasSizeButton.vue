<script setup lang="ts">
import { computed } from "vue";
import type { CanvasSize } from "../document/canvas";
import { hideTip, showTip } from "../tooltip";
import Icon from "./Icon.vue";

const props = defineProps<{ size: CanvasSize | null; disabled: boolean }>();
const emit = defineEmits<{ open: [] }>();
const outline = computed(() => {
  if (!props.size) return;
  const { width, height } = props.size;
  const scale = Math.min(17 / width, 15 / height);
  return { width: Math.max(3, width * scale) + "px", height: Math.max(3, height * scale) + "px" };
});
</script>

<template>
  <button
    id="canvas-dimensions"
    class="canvas-badge"
    :disabled="disabled"
    aria-haspopup="dialog"
    :aria-label="size ? `Canvas size, ${size.width} by ${size.height} pixels` : 'Canvas size, infinite'"
    @click="emit('open')"
    @pointerenter="showTip($event, 'Canvas size  Ctrl+Alt+C')"
    @pointerleave="hideTip"
  >
    <span v-if="size" class="symbol" aria-hidden="true"><i :style="outline" /></span>
    <Icon v-else name="infinity" :size="18" />
    <span v-if="size">{{ size.width }} <span class="unit">×</span> {{ size.height }} <span class="unit">px</span></span>
    <span v-else>Infinite canvas</span>
  </button>
</template>

<style scoped>
.canvas-badge {
  position: absolute;
  bottom: 20px;
  left: 16px;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 29px;
  padding: 0 11px 0 9px;
  border: 1px solid var(--frame);
  border-radius: 7px;
  color: var(--canvas-label-fg);
  background: var(--canvas-label-bg);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.canvas-badge:hover:not(:disabled),
.canvas-badge:focus-visible {
  border-color: currentColor;
}
.symbol {
  width: 18px;
  display: flex;
  justify-content: center;
  align-items: center;
}
.symbol i {
  box-sizing: border-box;
  border: 1px solid currentColor;
  border-radius: 1px;
}
.unit {
  opacity: 0.72;
}
@media (max-width: 960px) {
  .canvas-badge {
    bottom: 111px;
  }
}
@media (max-width: 960px) and (max-height: 520px) {
  .canvas-badge {
    top: 52px;
    bottom: auto;
  }
}
</style>
