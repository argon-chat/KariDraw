<script setup lang="ts">
import { useEditor } from "../editor/workspace";
import { hideTip, showTip } from "../tooltip";
import Icon, { type IconName } from "./Icon.vue";
import { PAPERS, PAPER_INFO } from "../model";
import type { EditorCommand } from "../editor/extensions";
const {
  book,
  projects,
  chrome: { open, openFrom, sheet, notify },
  session,
  prefs: { paper },
  extensions: { commands },
} = useEditor();
const { strokeCount, documentBusy } = book;
const icons: Record<string, IconName> = {
  "karidraw/new-drawing": "page",
  "karidraw/open-project": "folder",
  "karidraw/import-image": "image",
  "karidraw/canvas-size": "fit",
  "karidraw/save-project": "save",
  "karidraw/save-project-as": "copy",
  "karidraw/load-sample": "flower",
};
async function run(command: EditorCommand) {
  if (command.enabled && !command.enabled()) return;
  open.value = null;
  try {
    await command.run();
  } catch (error) {
    notify(error instanceof Error ? error.message : `Could not run ${command.title}`);
  }
}
function clear() {
  open.value = null;
  book.clear();
}
</script>

<template>
  <div class="popover pill menu" role="menu" aria-label="More">
    <p class="document-name" :title="projects.name.value">
      {{ projects.name.value }}<span v-if="projects.dirty.value" aria-label="Unsaved changes"> •</span>
    </p>
    <button
      v-for="command in commands"
      :key="command.key"
      :data-command="command.key"
      :id="command.key.startsWith('karidraw/') ? command.id : undefined"
      class="item"
      role="menuitem"
      :disabled="command.enabled ? !command.enabled() : false"
      @click="run(command)"
    >
      <Icon v-if="icons[command.key]" :name="icons[command.key]!" :size="16" />{{ command.title }}
      <kbd v-if="command.shortcut" class="shortcut">{{ command.shortcut }}</kbd>
    </button>
    <i class="rule" />
    <button id="menu-recording" class="item" @click="openFrom('recording', 'recording')">
      <Icon name="record" :size="16" />Recording…
    </button>
    <button id="menu-open-recording" class="item" :disabled="session.active.value" @click="session.choose">
      Open recording…
    </button>
    <i class="rule" />
    <p class="heading">Paper</p>
    <div class="segmented papers" role="radiogroup" aria-label="Paper">
      <button
        v-for="p in PAPERS"
        :id="`paper-${p}`"
        :key="p"
        class="seg"
        :class="{ on: p === paper }"
        role="radio"
        :aria-checked="p === paper"
        :aria-label="PAPER_INFO[p].name"
        @click="paper = p"
        @pointerenter="showTip($event, `${PAPER_INFO[p].name}  G`)"
        @pointerleave="hideTip"
      >
        <Icon :name="p === 'dots' ? 'grid' : p" />
      </button>
    </div>
    <i class="rule" />
    <button id="show-shortcuts" class="item" role="menuitem" @click="((open = null), (sheet = true))">
      <Icon name="keyboard" :size="16" />Keyboard shortcuts<kbd class="shortcut">?</kbd>
    </button>
    <i class="rule" />
    <button id="clear" class="item danger" role="menuitem" :disabled="documentBusy || !strokeCount" @click="clear">
      <Icon name="erase" :size="16" />Clear
    </button>
  </div>
</template>

<style scoped>
.menu {
  max-height: calc(100vh - 60px);
  overflow-y: auto;
}
.menu > * {
  flex-shrink: 0;
}
.document-name {
  margin: 4px 10px 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.papers {
  margin: 2px 4px 4px;
}
.papers .seg {
  height: 34px;
}
</style>
