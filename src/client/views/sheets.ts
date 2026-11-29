import type { AppContext } from "../context";
import { GLYPH, h } from "../ui/dom";

function shellSheet(title: string, close: () => void): () => void {
  const ov = h("div", { class: "overlay", role: "dialog", "aria-modal": "true" },
    h("div", { class: "sheet" },
      h("div", { class: "sheet-head" }, h("h2", null, title),
        h("button", { type: "button", class: "close-btn", "aria-label": "Close", onclick: close }, GLYPH.close))));
  document.body.append(ov);
  return () => ov.remove();
}

export function openSettings(_ctx: AppContext, opts: { close(): void; tipOpen: boolean }): () => void {
  return shellSheet("SETTINGS", opts.close);
}

export function openCalibration(_ctx: AppContext, opts: { close(): void }): () => void {
  return shellSheet("CALIBRATE", opts.close);
}

export function openHelp(_ctx: AppContext, opts: { close(): void }): () => void {
  return shellSheet("REFERENCE SHEET", opts.close);
}
