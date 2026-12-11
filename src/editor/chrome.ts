import { onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { clamp } from "../model";
import { hideTip } from "../tooltip";

const panels = {
  paint: ["above", 220],
  recording: ["below", 260],
  layers: ["below", 280],
  menu: ["below", 236],
  export: ["below", 272],
  brush: ["above", 272],
  palette: ["above", 236],
  shape: ["right", 300],
  symmetry: ["right", 264],
  view: ["end", 236],
} as const;
export type Panel = keyof typeof panels;

export function useEditorChrome() {
  const scheme = matchMedia("(prefers-color-scheme: dark)");
  const dark = ref(scheme.matches);
  const open = ref<Panel | null>(null);
  const sheet = ref(false);
  const notice = ref("");
  const placement = shallowRef<Record<string, string>>({});
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  function notify(message: string) {
    notice.value = message;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (notice.value = ""), 2600);
  }

  function dismiss() {
    open.value = null;
    sheet.value = false;
    hideTip();
  }

  function toggle(which: Panel, event: Event | Element | null) {
    hideTip();
    if (open.value === which) {
      open.value = null;
      return;
    }
    const el = event instanceof Element ? event : event?.currentTarget;
    if (!(el instanceof Element)) return;
    const box = (el.closest(".anchor") ?? el).getBoundingClientRect();
    const [side, width] = panels[which];
    const right = Math.max(8, innerWidth - box.x - box.width);
    if (side === "below") placement.value = { top: `${box.y + box.height + 8}px`, right: `${right}px` };
    else if (side === "end") placement.value = { bottom: `${innerHeight - box.y + 10}px`, right: `${right}px` };
    else if (side === "right")
      placement.value = { left: `${box.x + box.width + 10}px`, top: `${clamp(box.y - 4, 48, innerHeight - 320)}px` };
    else {
      const left = clamp(box.x + box.width / 2 - width / 2, 8, innerWidth - width - 8);
      const top = el.closest(".toolbar")?.getBoundingClientRect().y ?? box.y;
      placement.value = { left: `${left}px`, bottom: `${innerHeight - top + 10}px` };
    }
    open.value = which;
  }

  function outside(e: PointerEvent) {
    if (open.value && e.target instanceof Element && !e.target.closest(".popover, .anchor")) open.value = null;
  }
  const themeChange = () => {
    dark.value = scheme.matches;
  };
  onMounted(() => {
    scheme.addEventListener("change", themeChange);
    addEventListener("pointerdown", outside);
  });
  onBeforeUnmount(() => {
    scheme.removeEventListener("change", themeChange);
    removeEventListener("pointerdown", outside);
    clearTimeout(noticeTimer);
    hideTip();
  });
  return {
    dark,
    open,
    sheet,
    notice,
    placement,
    notify,
    toggle,
    dismiss,
    openFrom: (id: string, which: Panel) => toggle(which, document.getElementById(id)),
  };
}
