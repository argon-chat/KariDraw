import { computed, shallowRef } from "vue";
import type { Tool, ToolSettings } from "../model";

/** Presets resolve to a built-in engine so saved artwork can replay without the extension. */
export interface BrushPreset {
  id: string;
  title: string;
  tool: Tool;
  settings?: Readonly<Partial<ToolSettings>>;
}

export interface EditorCommand {
  id: string;
  title: string;
  /** Keyboard shortcut displayed alongside the command. */
  shortcut?: string;
  enabled?: () => boolean;
  run(): void | Promise<void>;
}

export interface EditorExtension {
  id: string;
  brushes?: readonly BrushPreset[];
  commands?: readonly EditorCommand[];
}

interface RegisteredExtension {
  id: string;
  brushes: (BrushPreset & { key: string })[];
  commands: (EditorCommand & { key: string })[];
}

function checkIds(items: readonly { id: string }[]) {
  const ids = new Set<string>();
  for (const { id } of items) {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id) || ids.has(id)) throw new Error(`Invalid or duplicate extension ID: ${id}`);
    ids.add(id);
  }
}

/** One registry per editor. A future Skathi host adapter installs and disposes contributions here. */
export function createExtensionRegistry() {
  const installed = shallowRef<readonly RegisteredExtension[]>([]);
  const brushes = computed(() => installed.value.flatMap((ext) => ext.brushes));
  const commands = computed(() => installed.value.flatMap((ext) => ext.commands));

  function register(extension: EditorExtension) {
    checkIds([...installed.value, extension]);
    checkIds(extension.brushes ?? []);
    checkIds(extension.commands ?? []);
    const entry: RegisteredExtension = {
      id: extension.id,
      brushes: (extension.brushes ?? []).map((brush) => ({
        ...brush,
        key: extension.id + "/" + brush.id,
        ...(brush.settings && { settings: { ...brush.settings } }),
      })),
      commands: (extension.commands ?? []).map((command) => ({ ...command, key: extension.id + "/" + command.id })),
    };
    installed.value = [...installed.value, entry];
    return () => {
      installed.value = installed.value.filter((item) => item !== entry);
    };
  }
  return { register, brushes, commands };
}
