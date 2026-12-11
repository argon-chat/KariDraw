import { onMounted, onBeforeUnmount } from "vue";
import { clamp, isTool, MODE_INFO, MODES, PAPERS, TOOL_INFO, TOOLS } from "../model";
import type { Editor } from "./workspace";

export function useShortcuts(editor: Editor) {
  const {
    book,
    surface,
    brushTool,
    session: { player },
    chrome: { open, sheet, openFrom },
    prefs: { navigatorOn, paper, symmetry, lastSymmetry, settings },
    showcase,
    selectionAction,
    setMode,
    setSymmetry,
    images: { exportImage },
    projects,
    imageImport,
    sizingCanvas,
    openCanvasSize,
  } = editor;
  const { loaded: inPlayer, hideUi: cleanPlayer } = player;

  function keydown(e: KeyboardEvent) {
    if (sizingCanvas.value) {
      if (e.key === "Escape") {
        sizingCanvas.value = false;
        e.preventDefault();
      }
      return;
    }
    if (projects.dialog.value || projects.busy.value) {
      if (e.key === "Escape") {
        projects.cancel();
        e.preventDefault();
      }
      return;
    }
    if (showcase.value) {
      if (e.key === "Escape" && !player.playing.value) player.exit();
      e.preventDefault();
      return;
    }
    if (inPlayer.value) {
      if (e.key === "Escape") {
        if (cleanPlayer.value) cleanPlayer.value = false;
        else player.exit();
      } else if (e.key === "Tab" && cleanPlayer.value) cleanPlayer.value = false;
      else if (e.key === " " && !(e.target instanceof Element && e.target.tagName === "BUTTON")) {
        if (player.playing.value) player.pause();
        else void player.play().catch(() => {});
      } else return;
      e.preventDefault();
      return;
    }
    const tag = e.target instanceof Element ? e.target.tagName : undefined;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const key = e.key;
    const lower = key.toLowerCase();
    if (sheet.value) {
      if (key === "Escape" || key === "?") {
        sheet.value = false;
        e.preventDefault();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      if (lower === "s" || lower === "o" || (lower === "n" && !e.shiftKey)) {
        if (!e.repeat) {
          if (lower === "s") void projects.save(e.shiftKey);
          else if (lower === "o") void projects.open();
          else projects.newDrawing();
        }
      } else if (lower === "i" && e.shiftKey) {
        if (!e.repeat) void imageImport.choose();
      } else if (lower === "c" && e.altKey) openCanvasSize();
      else if (lower === "z" && e.shiftKey) book.redo();
      else if (lower === "z") book.undo();
      else if (lower === "y") book.redo();
      else if (lower === "0") surface.zoomTo(1);
      else if (key === "=" || key === "+") surface.zoomBy(1.25);
      else if (key === "-") surface.zoomBy(0.8);
      else if (lower === "a") {
        setMode("select");
        surface.selectAll();
      } else if (lower === "c" && e.shiftKey) void exportImage("copy", "png");
      else if (lower === "c") selectionAction("copy");
      else if (lower === "x") selectionAction("cut");
      else if (lower === "v" && surface.canPaste()) {
        setMode("select");
        surface.paste();
      } else if (lower === "d") selectionAction("duplicate");
      else if (lower === "n" && e.shiftKey) book.addLayer();
      else if (lower === "e" && e.shiftKey) openFrom("export", "export");
      else return;
      e.preventDefault();
      return;
    }
    if (key === "Alt") {
      if (!e.repeat) surface.setTemporary("eyedropper");
      e.preventDefault();
      return;
    }
    if (e.altKey) return;
    if (
      key === " " &&
      !(e.target instanceof Element && e.target.tagName === "BUTTON" && e.target.matches(":focus-visible"))
    ) {
      surface.setSpace(true);
      e.preventDefault();
      return;
    }
    if (key === "Escape") {
      if (open.value) open.value = null;
      else surface.clearSelection();
      return;
    }
    if ((key === "Delete" || key === "Backspace") && surface.deleteSelection()) {
      e.preventDefault();
      return;
    }
    if (key.startsWith("Arrow") && surface.selection()) {
      const by = e.shiftKey ? 10 : 1;
      const offsets: Record<string, [number, number]> = {
        ArrowLeft: [-by, 0],
        ArrowRight: [by, 0],
        ArrowUp: [0, -by],
        ArrowDown: [0, by],
      };
      const offset = offsets[key];
      if (!offset) return;
      surface.nudge(...offset);
      e.preventDefault();
      return;
    }
    if (key === "?") sheet.value = true;
    else if (e.shiftKey && (e.code === "Digit1" || key === "!")) surface.fitContent();
    else if (e.shiftKey && lower === "n") navigatorOn.value = !navigatorOn.value;
    else if (key === "[" || key === "]") {
      const t = brushTool.value;
      const s = settings[t];
      s.size = clamp(s.size * (key === "]" ? 1.15 : 1 / 1.15), TOOL_INFO[t].min, TOOL_INFO[t].max);
    } else if (key === "{" || key === "}") {
      const s = settings[brushTool.value];
      s.opacity = clamp(Math.round((s.opacity + (key === "}" ? 0.1 : -0.1)) * 10) / 10, 0.1, 1);
    } else if (key === "," || key === ".") surface.rotateBy(key === "," ? -15 : 15);
    else if (lower === "r" && !e.shiftKey) surface.resetRotation();
    else if (lower === "y" && !e.shiftKey) setSymmetry(symmetry.value ? null : lastSymmetry.value);
    else if (lower === "g" && !e.shiftKey) paper.value = PAPERS[(PAPERS.indexOf(paper.value) + 1) % PAPERS.length]!;
    else if (!e.shiftKey) {
      const tool = TOOLS.find((t, i) => key === String(i + 1) || lower === TOOL_INFO[t].key.toLowerCase());
      const other = MODES.find((m) => !isTool(m) && lower === MODE_INFO[m].key.toLowerCase());
      if (lower === "v") setMode("select");
      else if (tool) setMode(tool);
      else if (other) setMode(other);
      else return;
    } else return;
    e.preventDefault();
  }

  function keyup(e: KeyboardEvent) {
    if (e.key === " ") surface.setSpace(false);
    if (e.key === "Alt") surface.setTemporary(null);
  }

  function blur() {
    surface.setSpace(false);
    surface.setTemporary(null);
  }

  onMounted(() => {
    addEventListener("keydown", keydown);
    addEventListener("keyup", keyup);
    addEventListener("blur", blur);
  });
  onBeforeUnmount(() => {
    removeEventListener("keydown", keydown);
    removeEventListener("keyup", keyup);
    removeEventListener("blur", blur);
  });
}
