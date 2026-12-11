<script setup lang="ts">
import { computed, ref } from "vue";
import { useEditor } from "../editor/workspace";
import Icon from "./Icon.vue";
const {
  session,
  surface: { drawing },
  book: { documentBusy },
} = useEditor();
const { state: recordState, stamp, protect: protectRecording, title: recordTitle, author: recordAuthor } = session;
const recordingControlsBusy = computed(() => documentBusy.value || drawing.value || session.busy.value);
const newRecording = ref(false);
const draftTitle = ref("");
const draftAuthor = ref(recordAuthor.value);
const recordingForm = computed(() => recordState.value === "idle" || newRecording.value);
function editNewRecording() {
  draftTitle.value = "";
  draftAuthor.value = recordAuthor.value;
  newRecording.value = true;
}
</script>

<template>
  <div class="popover pill menu recording-panel" role="dialog" aria-label="Recording">
    <p class="heading">
      {{ recordingForm ? "New recording" : recordState === "stopped" ? "Recording stopped" : "Recording" }}
    </p>
    <template v-if="recordState === 'error'">
      <small role="alert">{{ session.error.value }}</small>
      <button id="record-retry" class="item" :disabled="session.busy.value" @click="session.retry">
        Retry recording
      </button>
    </template>
    <template v-else-if="recordingForm">
      <input v-model="draftTitle" aria-label="Recording title" placeholder="Title (optional)" class="record-field" />
      <input v-model="draftAuthor" aria-label="Artist name" placeholder="Artist (optional)" class="record-field" />
      <small v-if="newRecording"
        >Starting will replace the recording kept in Draw. Save a copy first if you want to keep it.</small
      >
      <button
        id="record-start"
        class="item"
        :disabled="recordingControlsBusy"
        @click="session.start({ title: draftTitle, author: draftAuthor })"
      >
        <Icon name="record" :size="16" />Start recording
      </button>
      <button
        v-if="newRecording"
        id="record-cancel-new"
        class="item"
        :disabled="recordingControlsBusy"
        @click="newRecording = false"
      >
        Cancel
      </button>
    </template>
    <template v-else-if="session.active.value">
      <button
        v-if="recordState === 'recording'"
        id="record-pause"
        class="item"
        :disabled="recordingControlsBusy"
        @click="session.pause"
      >
        Pause recording
      </button>
      <button v-else id="record-resume" class="item" :disabled="recordingControlsBusy" @click="session.resume">
        Resume recording
      </button>
      <button id="record-stop" class="item" :disabled="recordingControlsBusy" @click="session.stop">
        Stop recording
      </button>
    </template>
    <template v-else>
      <div class="record-summary">
        <strong>{{ recordTitle || "Untitled recording" }}</strong><span>{{ stamp }}</span>
      </div>
    </template>
    <template v-if="!recordingForm && recordState !== 'error'">
      <button
        id="record-save"
        :class="recordState === 'stopped' ? 'primary' : 'item'"
        :disabled="recordingControlsBusy"
        @click="session.save"
      >
        <Icon name="export" :size="15" />{{
          session.saving.value ? "Preparing file…" : session.saveError.value ? "Try saving again…" : "Save recording…"
        }}
      </button>
      <small v-if="session.saveError.value" id="record-save-error" role="alert">{{ session.saveError.value }}</small>
      <small v-else-if="session.saveStatus.value" role="status">{{ session.saveStatus.value }}</small>
      <button
        v-if="recordState === 'stopped'"
        id="record-preview"
        class="item"
        :disabled="recordingControlsBusy"
        @click="session.preview"
      >
        Play this recording
      </button>
    </template>
    <template v-if="recordState !== 'error' && !newRecording">
      <i class="rule" />
      <button
        id="record-protect"
        class="item"
        role="checkbox"
        :aria-checked="protectRecording"
        :disabled="recordingControlsBusy"
        @click="protectRecording = !protectRecording"
      >
        <Icon :name="protectRecording ? 'check' : 'rect'" :size="15" />Protect recording
      </button>
      <small>View-only flag. The file is unencrypted.</small>
      <template v-if="!session.active.value">
        <i class="rule" />
        <button
          v-if="recordState === 'stopped'"
          id="record-new"
          class="item"
          :disabled="recordingControlsBusy"
          @click="editNewRecording"
        >
          New recording…
        </button>
        <button id="record-open" class="item" :disabled="recordingControlsBusy" @click="session.choose">
          Open recording…
        </button>
      </template>
    </template>
  </div>
</template>

<style scoped>
.recording-panel {
  width: 260px;
  max-height: calc(100% - 64px);
  overflow-y: auto;
}
.recording-panel small {
  display: block;
  font-size: 12px;
  color: #c4c4ca;
  margin: 3px 9px 8px;
  white-space: normal;
}
.record-summary {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 3px 10px 10px;
}
.record-summary strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.record-summary span {
  color: #c4c4ca;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.recording-panel .primary {
  flex: none;
  margin: 0 4px 4px;
}
.recording-panel small[role="alert"] {
  color: #ffb5ad;
}
.record-field {
  height: 28px;
  width: calc(100% - 12px);
  margin: 2px 6px;
  padding: 3px 6px;
  color: #f2f2f4;
  background: #ffffff12;
  border: 1px solid #ffffff29;
  border-radius: 5px;
}
</style>
