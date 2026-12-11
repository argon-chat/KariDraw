<script setup lang="ts">
import { computed } from "vue";
import { useEditor } from "../editor/workspace";
import { INK, PAPER, TOOL_INFO } from "../model";
import LayersPopover from "./LayersPopover.vue";
import ExportPopover from "./ExportPopover.vue";
import BrushPopover from "./BrushPopover.vue";
import ColorPopover from "./ColorPopover.vue";
import ShapePopover from "./ShapePopover.vue";
import SymmetryPopover from "./SymmetryPopover.vue";
import ViewPopover from "./ViewPopover.vue";
import DocumentMenu from "./DocumentMenu.vue";
import RecordingPanel from "./RecordingPanel.vue";
import ToolGlyph from "./ToolGlyph.vue";
const {
  chrome: { open, placement, dark },
  book,
  surface,
  prefs,
  brushTool,
  session,
  images: { busy, exportImage },
  extensions: { brushes },
  activateBrush,
  setMode,
  setSymmetry,
  centreSymmetry,
  changeSettings,
  resetSettings,
} = useEditor();
const { active, layers } = book;
const {
  settings,
  mode,
  color,
  recents,
  chooseColor,
  inkTool,
  paper,
  shape,
  lastSymmetry,
  symmetry,
  exportFormat,
  exportScale,
  exportPattern,
} = prefs;
const ink = computed(() => INK[(session.shown.value?.ui.dark ?? dark.value) ? "dark" : "light"]);
const opacityStart = new Map<string, number>();
function layerOpacity(id: string, value: number, final: boolean) {
  const start = opacityStart.get(id) ?? layers.value.find((layer) => layer.id === id)?.opacity ?? 1;
  if (!final) {
    opacityStart.set(id, start);
    book.previewOpacity(id, value);
  } else {
    opacityStart.delete(id);
    book.setOpacity(id, start, value);
  }
}
function sampleColour() {
  open.value = null;
  setMode("eyedropper");
}
</script>

<template>
  <Transition name="pop">
    <LayersPopover
      v-if="open === 'layers'"
      :style="placement"
      :layers="layers"
      :active="active"
      @select="book.selectLayer"
      @toggle="book.toggleLayer"
      @add="book.addLayer"
      @duplicate="book.duplicateLayer"
      @merge="surface.mergeDown"
      @remove="book.deleteLayer"
      @move="book.moveLayer"
      @rename="book.renameLayer"
      @properties="book.setProperties"
      @opacity="layerOpacity"
    />
  </Transition>
  <Transition name="pop">
    <ExportPopover
      v-if="open === 'export'"
      :style="placement"
      :format="exportFormat"
      :scale="prefs.effectiveExportScale.value"
      :canvas="book.canvasSize.value"
      :pattern="exportPattern"
      :paper="paper !== 'plain'"
      :busy="busy"
      @format="(f) => (exportFormat = f)"
      @scale="(s) => (exportScale = s)"
      @pattern="(p) => (exportPattern = p)"
      @save="exportImage('save')"
      @copy="exportImage('copy')"
    />
  </Transition>
  <Transition name="pop"><DocumentMenu v-if="open === 'menu'" :style="placement" /></Transition>
  <Transition name="pop">
    <BrushPopover
      v-if="open === 'brush'"
      :style="placement"
      :tool="brushTool"
      :settings="settings[brushTool]"
      :paper="PAPER[dark ? 'dark' : 'light']"
      :color="color === 'ink' ? ink : color"
      :shape="mode === 'shape'"
      @change="changeSettings"
      @reset="resetSettings"
    />
  </Transition>
  <Transition name="pop">
    <ColorPopover
      v-if="open === 'palette'"
      :style="placement"
      :color="color"
      :ink="ink"
      :recents="recents"
      @color="chooseColor"
      @eyedropper="sampleColour"
    />
  </Transition>
  <Transition name="pop">
    <ShapePopover
      v-if="open === 'shape'"
      :style="placement"
      :shape="shape"
      :ink="inkTool"
      @shape="(s) => ((shape = s), (open = null))"
    />
  </Transition>
  <Transition name="pop">
    <SymmetryPopover
      v-if="open === 'symmetry'"
      :style="placement"
      :symmetry="symmetry"
      :last="lastSymmetry"
      @change="setSymmetry"
      @centre="centreSymmetry"
    />
  </Transition>
  <Transition name="pop"><ViewPopover v-if="open === 'view'" :style="placement" /></Transition>
  <RecordingPanel v-if="open === 'recording'" :style="placement" />
  <div
    v-if="open === 'paint'"
    class="popover pill menu paint-menu"
    :style="placement"
    role="menu"
    aria-label="Painting tools"
  >
    <button
      v-for="preset in brushes"
      :key="preset.key"
      :data-preset="preset.key"
      :id="preset.key.startsWith('karidraw/') ? 'paint-karidraw-' + preset.id : undefined"
      class="item"
      role="menuitem"
      @click="activateBrush(preset)"
    >
      <ToolGlyph class="preset-glyph" :tool="preset.tool" :tip="color === 'ink' ? ink : color" :band="null" />
      {{ preset.title }}
      <kbd v-if="preset.key === 'karidraw/' + preset.tool" class="shortcut">{{ TOOL_INFO[preset.tool].key }}</kbd>
    </button>
  </div>
</template>
<style scoped>
.paint-menu {
  max-height: calc(100vh - 130px);
  overflow-y: auto;
}
.preset-glyph {
  width: 15px;
  height: 26px;
}
</style>
