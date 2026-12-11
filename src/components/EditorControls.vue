<script setup lang="ts">
import { computed } from "vue";
import { useEditor } from "../editor/workspace";
import { INK, isTool } from "../model";
import ToolRail from "./ToolRail.vue";
import Toolbar from "./Toolbar.vue";
import ViewControls from "./ViewControls.vue";
import Navigator from "./Navigator.vue";
import CanvasSizeButton from "./CanvasSizeButton.vue";
const {
  controls,
  book: { layers, canvasSize },
  projects,
  openCanvasSize,
  setMode,
  surface,
  session,
  chrome: { open, toggle, dark },
  prefs: { navigatorOn, paper, recents, chooseColor },
} = useEditor();
const { ready: drawable } = surface;
const { loaded: inPlayer } = session.player;
const ink = computed(() => INK[(session.shown.value?.ui.dark ?? dark.value) ? "dark" : "light"]);
const viewState = { zoom: surface.zoom, angle: surface.angle };
const navigatorVersion = computed(() => [layers.value, canvasSize.value, dark.value, paper.value]);
</script>

<template>
  <ToolRail
    :mode="controls.mode"
    :shape="controls.shape"
    :symmetry="controls.symmetry"
    :open="open"
    @mode="setMode"
    @flyout="toggle"
  />
  <Toolbar
    :tool="isTool(controls.mode) ? controls.mode : null"
    :color="controls.color"
    :recents="inPlayer ? [] : recents"
    :ink="ink"
    :brush-tool="controls.tool"
    :size="controls.size"
    :opacity="controls.opacity"
    :open="open"
    @paint="(e) => toggle('paint', e)"
    @tool="setMode"
    @color="chooseColor"
    @brush="(e) => toggle('brush', e)"
    @palette="(e) => toggle('palette', e)"
  />

  <Navigator
    v-if="navigatorOn && drawable && !inPlayer"
    :version="navigatorVersion"
    :thumbnail="surface.thumbnail"
    :viewport="surface.viewport"
    :on-view="surface.onView"
    @centre="surface.centreOn"
  />
  <CanvasSizeButton v-if="!inPlayer" :size="canvasSize" :disabled="!projects.available.value" @open="openCanvasSize" />
  <ViewControls
    :view="viewState"
    :navigator="navigatorOn"
    :open="open === 'view'"
    @zoom-in="surface.zoomBy(1.25)"
    @zoom-out="surface.zoomBy(0.8)"
    @menu="(e) => toggle('view', e)"
    @navigator="navigatorOn = !navigatorOn"
  />
</template>
