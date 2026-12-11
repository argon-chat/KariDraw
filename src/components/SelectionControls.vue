<script setup lang="ts">
import { useEditor } from "../editor/workspace";
import { hideTip, showTip } from "../tooltip";
import Icon from "./Icon.vue";
const {
  surface: { effective, selected },
  selectionAction,
} = useEditor();
</script>

<template>
  <Transition name="fade">
    <div
      v-if="selected && effective === 'select'"
      class="cluster pill selection-bar"
      role="toolbar"
      aria-label="Selection"
    >
      <span class="count">{{ selected }} selected</span>
      <i class="bar-rule" />
      <button
        id="selection-duplicate"
        class="icon-button"
        aria-label="Duplicate"
        @click="selectionAction('duplicate')"
        @pointerenter="showTip($event, 'Duplicate  Ctrl+D', true)"
        @pointerleave="hideTip"
      >
        <Icon name="copy" />
      </button>
      <button
        id="selection-cut"
        class="icon-button"
        aria-label="Cut"
        @click="selectionAction('cut')"
        @pointerenter="showTip($event, 'Cut  Ctrl+X', true)"
        @pointerleave="hideTip"
      >
        <Icon name="cut" />
      </button>
      <button
        id="selection-delete"
        class="icon-button"
        aria-label="Delete"
        @click="selectionAction('delete')"
        @pointerenter="showTip($event, 'Delete  Del', true)"
        @pointerleave="hideTip"
      >
        <Icon name="trash" />
      </button>
      <button
        id="selection-clear"
        class="icon-button"
        aria-label="Deselect"
        @click="selectionAction('clear')"
        @pointerenter="showTip($event, 'Deselect  Esc', true)"
        @pointerleave="hideTip"
      >
        <Icon name="close" />
      </button>
    </div>
  </Transition>
</template>

<style scoped>
.selection-bar {
  position: absolute;
  left: 50%;
  top: 6px;
  transform: translateX(-50%);
  padding: 0 2px 0 14px;
}
.selection-bar .count {
  font-size: 12px;
  color: #f2f2f4d0;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.bar-rule {
  width: 1px;
  height: 18px;
  margin: 0 6px 0 10px;
  background: #ffffff1c;
}
@media (max-width: 760px) {
  .selection-bar {
    top: 46px;
    left: auto;
    right: 8px;
    transform: none;
  }
}
</style>
