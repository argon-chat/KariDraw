<script setup lang="ts">
import { computed } from "vue";
import type { Color } from "../model";
import { colorName, displayColor } from "../editor/palette";
import { showTip, hideTip } from "../tooltip";

const props = defineProps<{ color: Color; ink: string; recents: readonly Color[]; open: boolean }>();
const emit = defineEmits<{ color: [Color]; palette: [Event] }>();
const recent = computed(() => props.recents.filter((c) => c !== props.color).slice(0, 3));
</script>

<template>
  <div class="colour-dock" role="group" aria-label="Colours">
    <span class="anchor">
      <button
        id="swatch-custom"
        class="current"
        :class="{ on: open }"
        :style="{ backgroundColor: displayColor(color, ink) }"
        :aria-label="'Choose colour, current ' + colorName(color)"
        :aria-expanded="open"
        @click="emit('palette', $event)"
        @pointerenter="showTip($event, 'Choose colour')"
        @focus="showTip($event, 'Choose colour')"
        @pointerleave="hideTip"
        @blur="hideTip"
      >
        <span class="wheel" />
      </button>
    </span>
    <button
      v-for="(c, i) in recent"
      :id="'quick-colour-' + i"
      :key="c"
      class="quick"
      :aria-label="'Use ' + colorName(c)"
      :style="{ backgroundColor: displayColor(c, ink) }"
      @click="emit('color', c)"
      @pointerenter="showTip($event, colorName(c))"
      @focus="showTip($event, colorName(c))"
      @pointerleave="hideTip"
      @blur="hideTip"
    />
  </div>
</template>

<style scoped>
.colour-dock,
.anchor {
  display: flex;
  align-items: center;
  gap: 7px;
}
.current,
.quick {
  padding: 0;
  border: 1px solid #ffffff59;
  border-radius: 50%;
  cursor: pointer;
}
.current {
  width: 36px;
  height: 36px;
  position: relative;
  margin-right: 3px;
}
.current.on,
.current:hover,
.quick:hover {
  border-color: #fff;
}
.current:focus-visible,
.quick:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 3px;
}
.quick {
  width: 24px;
  height: 24px;
}
.wheel {
  position: absolute;
  right: -3px;
  bottom: -3px;
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  border-radius: 50%;
  border: 2px solid var(--pill);
  background: conic-gradient(#ff5a52, #ffb020, #34c38f, #3b82f6, #a06bff, #ff5a52);
  pointer-events: none;
}
@media (max-width: 560px) {
  .colour-dock {
    gap: 4px;
  }
  .quick {
    width: 22px;
    height: 22px;
  }
}
</style>
