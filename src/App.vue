<script setup lang="ts">
import { computed } from "vue";
import { provideEditor } from "./editor/workspace";
import { isTool, TOOL_INFO } from "./model";
import { tip } from "./tooltip";
import EditorTitlebar from "./components/EditorTitlebar.vue";
import EditorControls from "./components/EditorControls.vue";
import EditorPanels from "./components/EditorPanels.vue";
import PlayerTransport from "./components/PlayerTransport.vue";
import ShortcutsSheet from "./components/ShortcutsSheet.vue";
import ProjectDialog from "./components/ProjectDialog.vue";
import CanvasSizeDialog from "./components/CanvasSizeDialog.vue";

const {
  book,
  surface,
  session,
  projects,
  sizingCanvas,
  applyCanvasSize,
  dragOverFiles,
  dropFile,
  canvas,
  showcase,
  chrome: { dark, sheet, notice },
  prefs: { mode, color, paper, symmetry },
} = provideEditor();
const { ready, active, layers, strokeCount, documentBusy } = book;
const { effective, selected, cursor, ready: drawable, error, drawing } = surface;
const { state: recordState, shown: playFrame, cursor: playCursor, player } = session;
const { loaded: inPlayer, hideUi: cleanPlayer } = player;
const shownSize = computed(() => (playFrame.value ? playFrame.value.canvasSize : book.canvasSize.value));
const lastStroke = computed(() => layers.value.find((l) => l.id === active.value)?.strokes.at(-1)?.tool ?? "");
const hint = computed(() => ready.value && !error.value && !strokeCount.value && !drawing.value && !inPlayer.value);
const tipParts = computed(() => tip.value?.text.split("  ") ?? []);
</script>

<template>
  <main
    id="draw"
    :class="{ dark: playFrame?.ui.dark ?? dark, showcase }"
    :data-player="inPlayer"
    :data-recording="recordState"
    :data-project-name="projects.name.value"
    :data-project-dirty="projects.dirty.value"
    :aria-busy="documentBusy"
    @dragover="dragOverFiles"
    @drop="dropFile"
    :data-canvas-size="shownSize ? shownSize.width + 'x' + shownSize.height : 'infinite'"
    :data-ready="ready && drawable ? 'true' : 'false'"
    :data-strokes="playFrame ? playFrame.layers.reduce((n, l) => n + l.strokes.length, 0) : strokeCount"
    :data-tool="mode"
    :data-effective-tool="effective"
    :data-last-tool="lastStroke"
    :data-layers="layers.length"
    :data-active-layer="active"
    :data-selected="selected"
    :data-color="color"
    :data-paper="paper"
    :data-symmetry="symmetry ? (symmetry.segments > 1 ? `radial-${symmetry.segments}` : 'mirror') : 'off'"
  >
    <div class="editor-content" :inert="!!projects.dialog.value || projects.busy.value || sizingCanvas">
      <canvas
        ref="canvas"
        class="surface"
        tabindex="0"
        aria-label="Drawing canvas"
        :style="{ cursor }"
        @pointerdown="surface.handlers.down"
        @pointermove="surface.handlers.move"
        @pointerup="surface.handlers.up"
        @pointercancel="surface.handlers.up"
        @lostpointercapture="surface.handlers.lostCapture"
        @pointerleave="surface.handlers.leave"
        @wheel="surface.handlers.wheel"
        @contextmenu.prevent
      />

      <div v-if="error" class="unsupported" role="alert">
        <p class="unsupported-title">Drawing needs WebGPU</p>
        <p class="unsupported-body">
          {{ error }} Update the graphics driver, or run on a GPU with Direct3D 12, Metal or Vulkan.
        </p>
      </div>

      <input
        id="record-file"
        type="file"
        accept=".skev,application/x-skathi-draw-events"
        style="display: none"
        @change="session.fileInput"
      />
      <template v-if="!inPlayer || showcase">
        <EditorTitlebar />
        <EditorControls />
        <EditorPanels />
        <p class="hint" :class="{ shown: hint }" aria-hidden="true">Hold Space and drag to pan. Ctrl+scroll to zoom.</p>
      </template>
      <template v-if="inPlayer">
        <div
          v-if="playCursor"
          class="play-cursor"
          :style="{
            left: playCursor.x + 'px',
            top: playCursor.y + 'px',
            width: 2 * Math.max(playCursor.r, showcase ? 6 : 0) + 'px',
            height: 2 * Math.max(playCursor.r, showcase ? 6 : 0) + 'px',
            borderColor: playCursor.color,
          }"
        >
          <span v-if="!cleanPlayer && !showcase && isTool(playCursor.label)">{{
            TOOL_INFO[playCursor.label].name
          }}</span>
        </div>
        <PlayerTransport v-if="!cleanPlayer && !showcase" :player="player" />
      </template>
      <div v-if="documentBusy || notice" class="notice-area">
        <p class="notice pill" role="status">{{ documentBusy ? "Applying changes…" : notice }}</p>
      </div>

      <ShortcutsSheet v-if="sheet" @close="sheet = false" />

      <div v-if="tip" class="tip" :class="tip.place" :style="{ left: `${tip.x}px`, top: `${tip.y}px` }">
        <span>{{ tipParts[0] }}</span><kbd v-if="tipParts[1]">{{ tipParts[1] }}</kbd>
      </div>
    </div>
    <ProjectDialog v-if="projects.dialog.value" />
    <CanvasSizeDialog
      v-if="sizingCanvas"
      :size="book.canvasSize.value"
      @apply="applyCanvasSize"
      @close="sizingCanvas = false"
    />
  </main>
</template>

<style scoped>
.editor-content {
  position: absolute;
  inset: 0;
}
</style>
