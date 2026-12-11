<script setup lang="ts">
import { computed } from "vue";
import { TOOL_INFO, type Tool, type ToolSettings } from "../model";
import BrushPreview from "./BrushPreview.vue";
import Slider from "./Slider.vue";

const props = defineProps<{ tool: Tool; settings: ToolSettings; color: string; paper: string; shape: boolean }>();
const emit = defineEmits<{ change: [Partial<ToolSettings>]; reset: [] }>();

const info = computed(() => TOOL_INFO[props.tool]);
const sizeText = (v: number) => (v < 10 ? v.toFixed(1) : String(Math.round(v)));
const percent = (v: number) => `${Math.round(v * 100)}%`;
</script>

<template>
  <div class="popover pill brush-panel" role="dialog" aria-label="Brush settings">
    <div class="head">
      <span class="title">{{ info.name }}<span v-if="shape" class="sub"> · shapes</span></span>
      <button id="brush-reset" class="text-button small" @click="emit('reset')">Reset</button>
    </div>
    <BrushPreview :tool="tool" :settings="settings" :paper="paper" :color="color" />
    <div class="sliders">
      <Slider
        v-if="info.max > info.min"
        id="brush-size"
        label="Size"
        :value="settings.size"
        :min="info.min"
        :max="info.max"
        :curve="2"
        :text="sizeText(settings.size)"
        @input="(v) => emit('change', { size: v })"
      />
      <Slider
        id="brush-opacity"
        :label="tool === 'smudge' ? 'Strength' : 'Opacity'"
        :value="settings.opacity"
        :min="0.05"
        :max="1"
        :text="percent(settings.opacity)"
        @input="(v) => emit('change', { opacity: v })"
      />
      <Slider
        v-if="!shape && tool !== 'bucket'"
        id="brush-streamline"
        label="Stabilizer"
        :value="settings.streamline"
        :min="0"
        :max="1"
        :text="settings.streamline < 0.01 ? 'Off' : percent(settings.streamline)"
        @input="(v) => emit('change', { streamline: v })"
      />
      <template v-if="tool === 'spray'">
        <Slider
          id="spray-density"
          label="Density"
          :min="0.05"
          :max="1"
          :value="settings.density ?? 0.55"
          :text="percent(settings.density ?? 0.55)"
          @input="(v) => emit('change', { density: v })"
        />
        <Slider
          id="spray-scatter"
          label="Particle size variation"
          :min="0"
          :max="1"
          :value="settings.scatter ?? 0.65"
          :text="percent(settings.scatter ?? 0.65)"
          @input="(v) => emit('change', { scatter: v })"
        />
      </template>
      <Slider
        v-if="tool === 'airbrush'"
        id="airbrush-hardness"
        label="Hardness"
        :min="0"
        :max="1"
        :value="settings.hardness ?? 0.25"
        :text="percent(settings.hardness ?? 0.25)"
        @input="(v) => emit('change', { hardness: v })"
      />
      <template v-if="tool === 'bucket'">
        <Slider
          id="fill-tolerance"
          label="Colour tolerance"
          :min="0"
          :max="255"
          :value="settings.tolerance ?? 24"
          :text="String(settings.tolerance ?? 24)"
          @input="(v) => emit('change', { tolerance: Math.round(v) })"
        />
        <Slider
          id="fill-gap"
          label="Close gaps"
          :min="0"
          :max="12"
          :value="settings.gap ?? 0"
          :text="(settings.gap ?? 0) + ' px'"
          @input="(v) => emit('change', { gap: Math.round(v) })"
        />
        <Slider
          id="fill-expand"
          label="Expand"
          :min="0"
          :max="2"
          :value="settings.expand ?? 1"
          :text="(settings.expand ?? 1) + ' px'"
          @input="(v) => emit('change', { expand: Math.round(v) })"
        />
        <div class="segmented">
          <button
            v-for="current in [false, true]"
            :key="String(current)"
            class="seg"
            :class="{ on: !!settings.currentLayer === current }"
            @click="emit('change', { currentLayer: current })"
          >
            {{ current ? "Current layer" : "Visible layers" }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.brush-panel {
  width: 272px;
  max-height: calc(100vh - 124px);
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-left: 4px;
}
.title {
  font-size: 13px;
  font-weight: 600;
}
.sub {
  font-weight: 400;
  color: #f2f2f48c;
}
.sliders {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
</style>
