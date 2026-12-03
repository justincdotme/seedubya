import { computePosition, flip, offset, shift } from "@floating-ui/dom";
import { h } from "./dom";

export type InfoTip = { btn: HTMLButtonElement; tip: HTMLDivElement; open(): void; close(): void };

let seq = 0;

export function infoTip(text: string): InfoTip {
  seq += 1;
  const id = `tip-${seq}`;
  const btn = h("button", { type: "button", class: "info", "aria-label": "About this setting", "aria-expanded": "false", "aria-describedby": id }, "i");
  const tip = h("div", { class: "tip", id, role: "tooltip", popover: "auto" }, text);
  let pinned = false;

  const place = async (): Promise<void> => {
    // A fixed element shrinks to the room left of its last position, so it is measured from the corner.
    tip.style.left = "0px";
    tip.style.top = "0px";
    const { x, y, placement } = await computePosition(btn, tip, {
      strategy: "fixed",
      placement: "bottom-start",
      middleware: [offset(10), flip(), shift({ padding: 12 })],
    });
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    // The stylesheet hides the arrow when the tip flips above its trigger.
    tip.dataset["placement"] = placement;
    const r = btn.getBoundingClientRect();
    tip.style.setProperty("--arrow-x", `${Math.max(8, r.left + r.width / 2 - x - 6)}px`);
  };
  const show = (): void => {
    if (!tip.matches(":popover-open")) tip.showPopover();
    btn.setAttribute("aria-expanded", "true");
    void place();
  };
  const close = (): void => {
    if (tip.matches(":popover-open")) tip.hidePopover();
  };

  // popover="auto" closes on an outside tap and on Esc by itself, so this is the one place that sees every close.
  tip.addEventListener("toggle", (e) => {
    if ((e as ToggleEvent).newState === "closed") {
      btn.setAttribute("aria-expanded", "false");
      pinned = false;
    }
  });
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (pinned) {
      close();
      return;
    }
    pinned = true;
    show();
  });
  btn.addEventListener("mouseenter", () => {
    if (matchMedia("(hover: hover)").matches) show();
  });
  btn.addEventListener("mouseleave", () => {
    if (!pinned) close();
  });

  return {
    btn,
    tip,
    open: () => {
      pinned = true;
      show();
    },
    close,
  };
}
