import { expect, test } from "bun:test";
import { nextTick, ref } from "vue";
import { createExtensionRegistry } from "../src/editor/extensions";
import { usePreferences } from "../src/editor/preferences";

test("recent colours include adaptive ink, presets, sampled and custom colours, and reopen in usage order", async () => {
  let saved: unknown;
  const book = {
    ready: ref(true),
    prefs: () => saved,
    savePrefs: (value: unknown) => {
      saved = structuredClone(value);
    },
  };
  const prefs = usePreferences(book);
  expect(prefs.paper.value).toBe("plain");
  prefs.chooseColor("#3b82f6");
  prefs.chooseColor("#a1b2c3");
  prefs.remember("ink");
  prefs.chooseColor("#3B82F6");
  prefs.selectMode("select");
  await nextTick();
  const restored = usePreferences(book);
  expect(restored.recents.value).toEqual(["#3B82F6", "ink", "#A1B2C3"]);
  expect(restored.mode.value).toBe("select");
  expect(restored.color.value).toBe("#3B82F6");
  for (let i = 0; i < 16; i++) restored.chooseColor("#" + i.toString(16).padStart(6, "0"));
  expect(restored.recents.value).toHaveLength(12);
  expect(restored.recents.value.at(-1)).toBe("#000004");
});

test("old preferences restore explicit paper and validated, deduplicated recent colours", () => {
  const saved = {
    version: 1,
    paper: "dots",
    recents: [null, "#abcdef", "ink", "#ABCDEF", 12],
    settings: { pen: { size: 10 } },
  };
  const prefs = usePreferences({ ready: ref(true), prefs: () => saved, savePrefs() {} });
  expect(prefs.recents.value).toEqual(["#ABCDEF", "ink"]);
  expect(prefs.paper.value).toBe("dots");
  expect(prefs.settings.pen.size).toBe(10);
});

test("extensions contribute scoped commands and brush presets atomically and can unload independently", () => {
  const host = createExtensionRegistry();
  const extension = {
    id: "studio",
    brushes: [{ id: "fine", title: "Fine ink", tool: "pen" as const, settings: { size: 1 } }],
    commands: [{ id: "reset", title: "Reset", run() {} }],
  };
  const release = host.register(extension);
  expect(() => host.register(extension)).toThrow();
  expect(() => host.register({ id: "bad", commands: [...extension.commands, ...extension.commands] })).toThrow();
  host.register({ ...extension, id: "print" });
  expect(host.brushes.value.map((b) => b.key)).toEqual(["studio/fine", "print/fine"]);
  release();
  host.register(extension);
  release();
  expect(host.commands.value.map((c) => c.key)).toEqual(["print/reset", "studio/reset"]);
  expect(createExtensionRegistry().commands.value).toEqual([]);
});
