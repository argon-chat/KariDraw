<script setup lang="ts">
import { useEditor } from "../editor/workspace";
import { hideTip, showTip } from "../tooltip";
import Icon from "./Icon.vue";
const { surface } = useEditor();
const { angle } = surface;
</script>

<template>
  <div class="popover pill menu view-menu" role="menu" aria-label="View">
    <button id="zoom-actual" class="item" role="menuitem" @click="surface.zoomTo(1)">
      <Icon name="page" :size="16" />Actual size<kbd class="shortcut">Ctrl+0</kbd>
    </button>
    <button id="zoom-fit" class="item" role="menuitem" @click="surface.fitContent()">
      <Icon name="fit" :size="16" />Fit drawing<kbd class="shortcut">Shift+1</kbd>
    </button>
    <i class="rule" />
    <p class="heading">Rotation</p>
    <div class="rotation">
      <button
        id="rotate-left"
        class="icon-button"
        aria-label="Rotate left"
        @click="surface.rotateBy(-15)"
        @pointerenter="showTip($event, 'Rotate left  ,')"
        @pointerleave="hideTip"
      >
        <Icon name="rotate-left" />
      </button>
      <span class="degrees">{{ angle }}°</span>
      <button
        id="rotate-right"
        class="icon-button"
        aria-label="Rotate right"
        @click="surface.rotateBy(15)"
        @pointerenter="showTip($event, 'Rotate right  .')"
        @pointerleave="hideTip"
      >
        <Icon name="rotate-right" />
      </button>
      <button id="rotate-reset" class="text-button small" :disabled="!angle" @click="surface.resetRotation()">
        <Icon name="compass" :size="16" />Reset
      </button>
    </div>
  </div>
</template>

<style scoped>
.rotation {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px 4px 4px;
}
.degrees {
  width: 44px;
  text-align: center;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.rotation .text-button {
  margin-left: auto;
}
.view-menu {
  width: 236px;
}
</style>
