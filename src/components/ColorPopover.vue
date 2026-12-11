<script setup lang="ts">
import { ref } from "vue";
import { isColor, SWATCHES, type Color } from "../model";
import { colorName, displayColor } from "../editor/palette";
import { hideTip, showTip } from "../tooltip";
import Icon from "./Icon.vue";

const props = defineProps<{ color: Color; ink: string; recents: readonly Color[] }>();
const emit = defineEmits<{ color: [Color]; eyedropper: [] }>();

const picker = ref<HTMLInputElement | null>(null);
const showPresets = ref(false);
const hex = (c: Color) => displayColor(c, props.ink);
function commit(event: Event) {
  const field = event.target;
  if (field instanceof HTMLInputElement && isColor(field.value)) emit("color", field.value);
}

function custom() {
  const input = picker.value;
  if (!input) return;
  input.value = hex(props.color).toLowerCase();
  input.showPicker();
}
</script>

<template>
  <div class="popover pill palette" role="dialog" aria-label="Colours">
    <div class="actions">
      <button id="custom-colour" class="text-button" @click="custom"><span class="wheel" />Choose colour…</button>
      <button
        id="pick-from-canvas"
        class="text-button"
        @click="emit('eyedropper')"
        @pointerenter="showTip($event, 'Sample from the canvas  I or hold Alt')"
        @pointerleave="hideTip"
      >
        <Icon name="eyedropper" :size="16" />Sample
      </button>
    </div>
    <p class="heading">Recent colours</p>
    <div v-if="recents.length" class="recents" role="radiogroup" aria-label="Recent colours">
      <button
        v-for="(c, i) in recents"
        :id="`recent-${i}`"
        :key="c"
        class="chip"
        :class="{ selected: c === color }"
        role="radio"
        :aria-checked="c === color"
        :aria-label="colorName(c)"
        :style="{ backgroundColor: hex(c) }"
        @click="emit('color', c)"
        @pointerenter="showTip($event, colorName(c))"
        @pointerleave="hideTip"
      />
    </div>
    <p v-else class="empty">Paint or pick a colour to keep it here.</p>
    <button
      id="toggle-swatches"
      class="text-button presets"
      :aria-expanded="showPresets"
      @click="showPresets = !showPresets"
    >
      Starter colours<Icon :name="showPresets ? 'up' : 'down'" :size="14" />
    </button>
    <div v-if="showPresets" class="recents" role="group" aria-label="Starter colours">
      <button
        v-for="(c, i) in SWATCHES"
        :key="c"
        :id="'swatch-' + i"
        class="chip"
        :aria-label="colorName(c)"
        :style="{ backgroundColor: hex(c) }"
        @click="emit('color', c)"
      />
    </div>
    <input ref="picker" class="picker" type="color" tabindex="-1" aria-hidden="true" @change="commit" />
  </div>
</template>

<style scoped>
.palette {
  width: 236px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.recents {
  display: grid;
  grid-template-columns: repeat(6, 24px);
  gap: 10px;
  padding: 2px 4px;
}
.palette .heading {
  color: #c4c4ca;
}
.chip {
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 12px;
  box-shadow: inset 0 0 0 1px #ffffff2e;
  cursor: pointer;
  transition: transform 150ms ease;
}
.chip:hover {
  transform: scale(1.1);
}
.chip.selected {
  box-shadow:
    inset 0 0 0 1px #ffffff2e,
    0 0 0 2px var(--pill),
    0 0 0 3.5px #ffffff;
}
.empty {
  margin: 0;
  padding: 0 4px;
  font-size: 12px;
  color: #c4c4ca;
  line-height: 1.4;
}
.actions {
  display: flex;
  justify-content: space-between;
  border-bottom: 1px solid #ffffff24;
  padding-bottom: 6px;
}
.presets {
  justify-content: space-between;
  color: #c4c4ca;
}
.chip:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 3px;
}
.wheel {
  width: 16px;
  height: 16px;
  border-radius: 8px;
  background: conic-gradient(#ff5a52, #ffb020, #34c38f, #3b82f6, #a06bff, #ff5a52);
}
.picker {
  position: absolute;
  right: 12px;
  bottom: 10px;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
</style>
