<script setup lang="ts">
import { useEditor } from "../editor/workspace";
import { hideTip, showTip } from "../tooltip";
import Icon from "./Icon.vue";
import { PAPERS, PAPER_INFO } from "../model";
import type { EditorCommand } from "../editor/extensions";
const {
  book,
  chrome: { open, openFrom, sheet, notify },
  session,
  prefs: { paper },
  extensions: { commands },
} = useEditor();
const { strokeCount, documentBusy } = book;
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
      <Icon v-if="command.key === 'karidraw/new-drawing'" name="page" :size="16" />
      <Icon v-if="command.key === 'karidraw/load-sample'" name="flower" :size="16" />{{ command.title }}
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
.papers {
  margin: 2px 4px 4px;
}
.papers .seg {
  height: 34px;
}
</style>
