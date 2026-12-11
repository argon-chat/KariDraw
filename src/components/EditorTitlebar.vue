<script setup lang="ts">
import { computed } from "vue";
import { appWindow } from "skathi:app";
import { useEditor } from "../editor/workspace";
import { hideTip, showTip } from "../tooltip";
import Icon from "./Icon.vue";
import WindowControls from "./WindowControls.vue";
import SelectionControls from "./SelectionControls.vue";
const {
  book,
  session,
  showcase,
  chrome: { open, toggle },
} = useEditor();
const { ready, canUndo, canRedo, documentBusy } = book;
const { state: recordState, stamp } = session;
const caption = computed(
  () => navigator.platform !== "MacIntel" && appWindow.chrome.titleBarStyle === "hidden" && !appWindow.isFullscreen(),
);
</script>

<template>
  <header class="strip">
    <div class="cluster pill">
      <button
        id="undo"
        class="icon-button"
        aria-label="Undo"
        :disabled="!showcase && (!canUndo || documentBusy)"
        @click="book.undo"
        @pointerenter="showTip($event, 'Undo  Ctrl+Z', true)"
        @focus="showTip($event, 'Undo  Ctrl+Z', true)"
        @pointerleave="hideTip"
        @blur="hideTip"
      >
        <Icon name="undo" />
      </button>
      <button
        id="redo"
        class="icon-button"
        aria-label="Redo"
        :disabled="showcase || !canRedo || documentBusy"
        @click="book.redo"
        @pointerenter="showTip($event, 'Redo  Ctrl+Shift+Z', true)"
        @focus="showTip($event, 'Redo  Ctrl+Shift+Z', true)"
        @pointerleave="hideTip"
        @blur="hideTip"
      >
        <Icon name="redo" />
      </button>
    </div>

    <SelectionControls />
    <div class="end">
      <div class="cluster pill anchor">
        <button
          id="recording"
          class="record-button"
          :class="{ active: session.active.value }"
          :aria-label="recordState === 'error' ? 'Recording interrupted' : 'Recording'"
          :disabled="!session.ready.value || !ready"
          @click="toggle('recording', $event)"
          @pointerenter="showTip($event, 'Recording', true)"
          @pointerleave="hideTip"
        >
          <span v-if="recordState === 'error'" role="status">Recording interrupted</span>
          <i v-else class="record-dot" :class="{ paused: recordState === 'paused' }" /><span
            v-if="session.active.value && recordState !== 'error'"
            >{{ stamp }}</span
          >
        </button>
      </div>
      <div class="cluster pill anchor">
        <button
          id="export"
          class="icon-button"
          :class="{ on: open === 'export' }"
          aria-label="Export"
          :aria-expanded="open === 'export'"
          @click="toggle('export', $event)"
          @pointerenter="showTip($event, 'Export  Ctrl+Shift+E', true)"
          @focus="showTip($event, 'Export  Ctrl+Shift+E', true)"
          @pointerleave="hideTip"
          @blur="hideTip"
        >
          <Icon name="export" />
        </button>
        <button
          id="layers"
          :disabled="documentBusy"
          class="icon-button"
          :class="{ on: open === 'layers' }"
          aria-label="Layers"
          :aria-expanded="open === 'layers'"
          @click="toggle('layers', $event)"
          @pointerenter="showTip($event, 'Layers', true)"
          @focus="showTip($event, 'Layers', true)"
          @pointerleave="hideTip"
          @blur="hideTip"
        >
          <Icon name="layers" />
        </button>
        <button
          id="menu"
          class="icon-button"
          :class="{ on: open === 'menu' }"
          aria-label="More"
          :aria-expanded="open === 'menu'"
          @click="toggle('menu', $event)"
          @pointerenter="showTip($event, 'More', true)"
          @focus="showTip($event, 'More', true)"
          @pointerleave="hideTip"
          @blur="hideTip"
        >
          <Icon name="more" />
        </button>
      </div>
      <WindowControls v-if="caption" />
    </div>
  </header>
</template>

<style scoped>
.strip {
  position: absolute;
  top: env(titlebar-area-y, 0px);
  left: env(titlebar-area-x, 0px);
  width: env(titlebar-area-width, 100%);
  height: env(titlebar-area-height, 40px);
  box-sizing: border-box;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  padding: 6px 8px 0;
  app-region: drag;
}
.end {
  display: flex;
  gap: 8px;
}
.record-button {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  min-width: 32px;
  justify-content: center;
  padding: 0 9px;
  border: none;
  border-radius: 16px;
  background: transparent;
  color: inherit;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.record-button:hover {
  background: #ffffff17;
}
.record-dot {
  width: 10px;
  height: 10px;
  border-radius: 5px;
  border: 1.5px solid #f2f2f4;
  box-sizing: border-box;
}
.record-button.active .record-dot {
  background: #ff5a52;
  border: 0;
}
.record-button.active .record-dot.paused {
  background: #ffb020;
  border-radius: 2px;
}
</style>
