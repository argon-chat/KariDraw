<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, watch } from "vue";
import { useEditor } from "../editor/workspace";
import Icon from "./Icon.vue";

const { projects } = useEditor();
const { dialog, name, filename, validName, folder, busy, error } = projects;
let focusFrame = 0;
function focusAction() {
  cancelAnimationFrame(focusFrame);
  focusFrame = requestAnimationFrame(() => {
    const id =
      dialog.value === "guard"
        ? "project-save-first"
        : dialog.value === "replace"
          ? "project-cancel-replace"
          : "project-filename";
    const target = document.getElementById(id);
    target?.focus();
    if (target instanceof HTMLInputElement) target.setSelectionRange(0, target.value.replace(/\.kari$/i, "").length);
  });
}
onMounted(focusAction);
watch(dialog, focusAction, { flush: "post" });
onBeforeUnmount(() => {
  cancelAnimationFrame(focusFrame);
  void nextTick(() => document.querySelector<HTMLElement>(".surface")?.focus());
});
</script>

<template>
  <div class="backdrop">
    <section
      class="project-dialog pill"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-title"
      :aria-busy="busy"
    >
      <template v-if="dialog === 'guard'">
        <div id="project-guard">
          <h2 id="project-title">Save changes to {{ name }}?</h2>
          <p>Save your changes before switching drawings.</p>
        </div>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <footer>
          <button id="project-discard" class="quiet" :disabled="busy" @click="projects.discard">Discard</button>
          <button id="project-cancel" :disabled="busy" @click="projects.cancel">Cancel</button>
          <button id="project-save-first" class="primary" :disabled="busy" @click="projects.save()">Save</button>
        </footer>
      </template>
      <template v-else-if="dialog === 'replace'">
        <h2 id="project-title">Replace {{ validName }}?</h2>
        <p>This drawing will replace the file in {{ folder?.name }}.</p>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <footer>
          <button id="project-cancel-replace" :disabled="busy" @click="projects.cancel">Back</button>
          <button id="project-replace" class="primary" :disabled="busy" @click="projects.replace">Replace</button>
        </footer>
      </template>
      <form v-else id="project-save-as" @submit.prevent="projects.submit">
        <h2 id="project-title">Save drawing as</h2>
        <label for="project-filename">File name</label>
        <input id="project-filename" v-model="filename" type="text" autocomplete="off" :disabled="busy" />
        <p v-if="filename && !validName" class="error" role="alert">Enter a valid file name.</p>
        <label for="project-choose-folder">Folder</label>
        <button id="project-choose-folder" type="button" class="folder" :disabled="busy" @click="projects.chooseFolder">
          <Icon name="folder" :size="16" /><span>{{ folder?.name || "Choose folder…" }}</span>
        </button>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <footer>
          <button id="project-cancel-as" type="button" :disabled="busy" @click="projects.cancel">Cancel</button>
          <button id="project-write" type="submit" class="primary" :disabled="!validName || !folder || busy">
            Save
          </button>
        </footer>
      </form>
    </section>
  </div>
</template>

<style scoped>
.backdrop {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #00000052;
  app-region: no-drag;
}
.project-dialog {
  width: 360px;
  max-width: calc(100% - 32px);
  max-height: calc(100% - 32px);
  overflow-y: auto;
  box-sizing: border-box;
  padding: 20px;
  border-radius: 16px;
  background: var(--pill);
}
h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
p {
  margin: 8px 0 0;
  color: #d3d3d8;
}
label {
  display: block;
  margin: 14px 0 5px;
  font-size: 12px;
  color: #d3d3d8;
}
button,
input {
  box-sizing: border-box;
  border: 1px solid #ffffff25;
  border-radius: 8px;
  background: #ffffff10;
  color: inherit;
  font: inherit;
}
button {
  min-height: 32px;
  padding: 0 12px;
  cursor: pointer;
}
button:hover:not(:disabled) {
  background: #ffffff26;
}
button:focus-visible,
input:focus {
  outline: 2px solid #c9c7ff;
  outline-offset: 1px;
}
input,
.folder {
  width: 100%;
  min-height: 36px;
  padding: 0 10px;
}
.folder {
  display: flex;
  align-items: center;
  gap: 8px;
}
.folder span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 20px;
}
.primary,
.primary:hover:not(:disabled) {
  background: #f2f2f4;
  color: #202025;
}
.quiet {
  margin-right: auto;
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
.error {
  color: #ffaba4;
}
</style>
