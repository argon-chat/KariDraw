<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { DEFAULT_CANVAS, MAX_CANVAS_SIDE, validCanvasSize, type CanvasSize } from "../document/canvas";
import Icon from "./Icon.vue";

const props = defineProps<{ size: CanvasSize | null }>();
const emit = defineEmits<{ apply: [CanvasSize | null]; close: [] }>();
const fixed = ref(props.size !== null);
const width = ref(String((props.size ?? DEFAULT_CANVAS).width));
const height = ref(String((props.size ?? DEFAULT_CANVAS).height));
const size = computed(() => ({ width: Number(width.value), height: Number(height.value) }));
const valid = computed(() => /^\d+$/.test(width.value) && /^\d+$/.test(height.value) && validCanvasSize(size.value));
const preview = computed(() => {
  const { width, height } = valid.value ? size.value : DEFAULT_CANVAS;
  const zoom = Math.min(170 / width, 78 / height);
  return { width: Math.max(2, width * zoom) + "px", height: Math.max(2, height * zoom) + "px" };
});
const presets = [
  { title: "Sketch", ...DEFAULT_CANVAS },
  { title: "Square", width: 2048, height: 2048 },
  { title: "A4", detail: "A4 at 300 ppi", width: 2480, height: 3508 },
  { title: "HD", width: 1920, height: 1080 },
];
function setSize(nextWidth: number | string, nextHeight: number | string) {
  width.value = String(nextWidth);
  height.value = String(nextHeight);
}
function apply() {
  if (!fixed.value || valid.value) emit("apply", fixed.value ? size.value : null);
}
const focusBefore = document.activeElement;
onMounted(() => document.getElementById(fixed.value ? "canvas-width" : "canvas-infinite")?.focus());
onBeforeUnmount(() => {
  void nextTick(() => {
    const target =
      focusBefore instanceof HTMLElement && focusBefore.isConnected
        ? focusBefore
        : document.querySelector<HTMLElement>(".surface");
    target?.focus();
  });
});
</script>

<template>
  <div class="backdrop" @pointerdown.self="emit('close')">
    <form class="size-dialog pill" role="dialog" aria-modal="true" aria-labelledby="size-title" @submit.prevent="apply">
      <header>
        <h2 id="size-title">Canvas size</h2>
        <button type="button" class="icon-button small" aria-label="Close" @click="emit('close')">
          <Icon name="close" :size="16" />
        </button>
      </header>
      <div class="segmented" role="group" aria-label="Canvas bounds">
        <button
          id="canvas-fixed"
          type="button"
          class="seg"
          :class="{ on: fixed }"
          :aria-pressed="fixed"
          @click="fixed = true"
        >
          <Icon name="rect" :size="15" />Fixed size
        </button>
        <button
          id="canvas-infinite"
          type="button"
          class="seg"
          :class="{ on: !fixed }"
          :aria-pressed="!fixed"
          @click="fixed = false"
        >
          <Icon name="infinity" :size="16" />Infinite
        </button>
      </div>
      <template v-if="fixed">
        <div class="preview" aria-hidden="true">
          <div class="swatch" :class="{ invalid: !valid }" :style="preview">
            <span v-if="valid" class="measure horizontal">{{ size.width }}</span>
            <span v-if="valid" class="measure vertical">{{ size.height }}</span>
          </div>
        </div>
        <div class="presets" role="group" aria-label="Size presets">
          <button
            v-for="p in presets"
            :key="p.title"
            type="button"
            :id="'canvas-preset-' + p.title.toLowerCase()"
            :aria-pressed="p.width === size.width && p.height === size.height"
            :title="`${p.detail ?? p.title} · ${p.width} × ${p.height} px`"
            @click="setSize(p.width, p.height)"
          >
            {{ p.title }}
          </button>
        </div>
        <div class="fields">
          <label for="canvas-width"
            >Width
            <span class="field"
              ><input id="canvas-width" v-model="width" inputmode="numeric" autocomplete="off" /><span>px</span></span
            >
          </label>
          <button
            id="canvas-swap"
            type="button"
            class="icon-button small swap"
            aria-label="Swap width and height"
            title="Swap width and height"
            @click="setSize(height, width)"
          >
            <Icon name="swap" :size="16" />
          </button>
          <label for="canvas-height"
            >Height
            <span class="field"
              ><input id="canvas-height" v-model="height" inputmode="numeric" autocomplete="off" /><span>px</span></span
            >
          </label>
        </div>
        <p v-if="!valid" class="error" role="alert">
          Enter a whole number from 1 to {{ MAX_CANVAS_SIDE }} for each side.
        </p>
        <p v-else class="note">Resizing keeps artwork beyond the edges.</p>
      </template>
      <p v-else class="infinite-note">Draw in any direction. Exports fit the visible artwork.</p>
      <footer>
        <button id="canvas-cancel" class="text-button" type="button" @click="emit('close')">Cancel</button>
        <button id="canvas-apply" class="primary" type="submit" :disabled="fixed && !valid">Apply</button>
      </footer>
    </form>
  </div>
</template>

<style scoped>
.backdrop {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #00000052;
  app-region: no-drag;
}
.size-dialog {
  width: 344px;
  max-width: calc(100% - 32px);
  max-height: calc(100% - 24px);
  overflow-y: auto;
  box-sizing: border-box;
  padding: 16px 18px;
  border-radius: 16px;
  background: var(--pill);
}
header,
footer,
.presets,
.fields,
.field {
  display: flex;
  align-items: center;
}
header {
  justify-content: space-between;
  margin-bottom: 12px;
}
h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
}
.preview {
  height: 138px;
  margin: 12px 0 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #ffffff0f;
  border-radius: 8px;
  background: #121214;
}
.swatch {
  position: relative;
  box-sizing: border-box;
  border: 1px solid #fff9ea;
  background: #e2dfd7;
  box-shadow: 0 3px 8px #00000050;
}
.swatch.invalid {
  opacity: 0.3;
}
.swatch::before,
.swatch::after {
  content: "";
  position: absolute;
  background: #a39d904d;
}
.swatch::before {
  left: 0;
  right: 0;
  top: -4px;
  height: 1px;
}
.swatch::after {
  top: 0;
  bottom: 0;
  right: -4px;
  width: 1px;
}
.measure {
  position: absolute;
  color: #ccc7bb;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.horizontal {
  left: 50%;
  top: -19px;
  transform: translateX(-50%);
}
.vertical {
  top: 50%;
  left: calc(100% + 8px);
  transform: translateY(-50%);
}
.presets {
  gap: 5px;
}
.presets button {
  flex: 1;
  height: 26px;
  border: 1px solid #ffffff28;
  border-radius: 6px;
  background: transparent;
  font-size: 11.5px;
  cursor: pointer;
}
.presets button[aria-pressed="true"],
.presets button:hover {
  border-color: #bdb8ae;
  background: #ffffff10;
}
.fields {
  gap: 6px;
  align-items: flex-end;
  margin-top: 14px;
}
label {
  min-width: 0;
  flex: 1;
  color: #d3d3d8;
  font-size: 12px;
}
.field {
  margin-top: 5px;
  gap: 4px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid #ffffff35;
  background: #ffffff09;
}
.field:focus-within {
  border-color: #e2dfd7;
}
input {
  width: 100%;
  height: 32px;
  min-width: 0;
  padding: 0;
  outline: none;
  border: 0;
  background: transparent;
  color: #faf9f7;
  font: inherit;
  font-variant-numeric: tabular-nums;
}
.field > span {
  color: #a7a5a0;
  font-size: 11px;
}
.swap {
  align-self: flex-end;
  margin-bottom: 3px;
}
.note,
.infinite-note,
.error {
  margin: 9px 0 0;
  font-size: 12px;
  line-height: 1.4;
  color: #bebdc0;
}
.error {
  color: #ffaba4;
}
.infinite-note {
  margin: 20px 2px;
}
footer {
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
footer .primary {
  flex: 0 0 74px;
}
.presets button:focus-visible {
  outline: 2px solid #e2dfd7;
  outline-offset: 1px;
}
@media (max-height: 480px) {
  .size-dialog {
    padding: 10px 16px;
  }
  header {
    margin-bottom: 6px;
  }
  .preview {
    height: 110px;
    margin: 6px 0;
  }
  .fields,
  footer {
    margin-top: 8px;
  }
}
</style>
