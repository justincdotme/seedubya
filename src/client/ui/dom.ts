import { glyphText } from "../../shared/code";
import type { Words } from "../../shared/morse";

export const GLYPH = {
  play: "\u25B6",
  stop: "\u25A0",
  backspace: "\u232B",
  expand: "\u25BE",
  collapse: "\u25B4",
  write: "\u270E",
  note: "\u266A",
  close: "\u2715",
  sep: "\u00B7",
  ellipsis: "\u2026",
  back: "\u2039",
  empty: "\u2014",
} as const;

type Handler = (event: never) => void;
// Without the object bound a string would pass, since it shares `length` with CSSStyleDeclaration.
type Style = object & Partial<CSSStyleDeclaration>;
type Unset = null | undefined | false;
// A string under style or on* would become an attribute that default-src 'self' blocks.
export type Props = {
  [key: string]: string | number | boolean | null | undefined | Handler | Style;
  [key: `on${string}`]: Handler | Unset;
  style?: Style | Unset;
};
export type Child = Node | string | number | null | undefined | false | readonly Child[];

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...kids: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      const handler = typeof value === "function";
      if (handler !== key.startsWith("on")) throw new TypeError(`h(): ${key} ${handler ? "cannot take" : "needs"} a function`);
      if (handler) el.addEventListener(key.slice(2).toLowerCase(), value as unknown as EventListener);
      else if (key === "class") el.className = String(value);
      // CSSOM writes are allowed under default-src 'self'; a style attribute would be blocked.
      else if (key === "style") {
        if (typeof value !== "object") throw new TypeError("h(): style needs an object");
        Object.assign(el.style, value);
      } else if (key === "value" && "value" in el) (el as HTMLInputElement).value = String(value);
      else el.setAttribute(key, value === true ? "" : String(value));
    }
  }
  append(el, kids);
  return el;
}

function append(el: Element, kids: readonly Child[]): void {
  for (const kid of kids) {
    if (kid === null || kid === undefined || kid === false) continue;
    if (Array.isArray(kid)) append(el, kid);
    else el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
}

export function clear<T extends Element>(el: T): T {
  el.replaceChildren();
  return el;
}

export type LampKind = "green" | "amber" | "red" | "";

export function lamp(kind: LampKind = "", extra = ""): HTMLElement {
  const cls = ["lamp", kind ? `lamp--${kind}` : "", extra].filter(Boolean).join(" ");
  return h("i", { class: cls, "aria-hidden": "true" });
}

export function dot(on: boolean): HTMLElement {
  return h("i", { class: on ? "dot dot--on" : "dot", title: on ? "online" : "offline" });
}

export function setPressed(el: Element, on: boolean): void {
  el.setAttribute("aria-pressed", on ? "true" : "false");
}

export type ToggleOptions = { fill?: boolean; raised?: boolean };

export function toggle(
  label: string,
  on: boolean,
  onChange: (next: boolean) => boolean | void,
  opts: ToggleOptions = {},
): HTMLButtonElement {
  const cls = ["tog", opts.fill ? "tog--fill" : "", opts.raised ? "tog--raised" : ""].filter(Boolean).join(" ");
  const btn = h("button", { type: "button", class: cls, "aria-pressed": on ? "true" : "false" },
    lamp(), h("span", { class: "tog-label" }, label), h("span", { class: "tog-lever", "aria-hidden": "true" }));
  btn.addEventListener("click", () => {
    const next = btn.getAttribute("aria-pressed") !== "true";
    setPressed(btn, next);
    if (onChange(next) === false) setPressed(btn, !next);
  });
  return btn;
}

export function setSeg(wrap: Element, value: string): void {
  for (const b of wrap.querySelectorAll<HTMLButtonElement>("button")) setPressed(b, b.dataset["value"] === value);
}

export function seg<T extends string>(
  options: ReadonlyArray<readonly [T, string]>,
  value: T,
  onChange: (value: T) => boolean | void,
  cls = "",
): HTMLDivElement {
  const wrap = h("div", { class: ["seg", cls].filter(Boolean).join(" "), role: "group" });
  for (const [v, label] of options) {
    const b = h("button", { type: "button", "data-value": v, "aria-pressed": v === value ? "true" : "false" }, label);
    b.addEventListener("click", () => {
      const before = wrap.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.dataset["value"] ?? null;
      setSeg(wrap, v);
      if (onChange(v) === false && before !== null) setSeg(wrap, before);
    });
    wrap.append(b);
  }
  return wrap;
}

export function keyButton(hint: string): HTMLButtonElement {
  return h("button", { type: "button", class: "key", "aria-label": "Key. Hold to sound." },
    h("span", { class: "key-knob" }, h("span", { class: "key-label" }, "KEY"), h("span", { class: "key-hint" }, hint)));
}

export function glyphCell(code: string, text: string): HTMLElement {
  return h("span", { class: "cell" }, h("span", { class: "c" }, code), h("span", { class: "t" }, text));
}

// A real space rather than an empty cell, so copied text keeps a break between words.
export function wordSepCell(): HTMLElement {
  return h("span", { class: "cell sep" }, h("span", { class: "c" }, "/"), h("span", { class: "t" }, " "));
}

export type Cells = { el: HTMLElement; cells: HTMLElement[] };

export function renderCells(words: Words, mode: "mask" | "stack"): Cells {
  const el = h("div", { class: mode === "stack" ? "cells cells--stack" : "cells cells--mask" });
  const cells: HTMLElement[] = [];
  words.forEach((word, i) => {
    const wordEl = h("span", { class: "word" });
    for (const g of word) {
      const cell = glyphCell(g.code, glyphText(g));
      cells.push(cell);
      wordEl.append(cell);
    }
    // Inside the earlier word, so a wrapped line never opens on the separator.
    if (i < words.length - 1) wordEl.append(wordSepCell());
    el.append(wordEl);
  });
  return { el, cells };
}

export function tapeGroup(code: string): HTMLElement {
  const g = h("span", { class: "tape-g" });
  for (const s of code) g.append(h("i", { class: s === "-" ? "dah" : "dit" }));
  return g;
}

export function tapeSep(): HTMLElement {
  return h("span", { class: "tape-sep" });
}

export type Tape = { el: HTMLElement; groups: HTMLElement[] };

export function renderTape(words: Words): Tape {
  const el = h("div", { class: "tape", "aria-hidden": "true" });
  const groups: HTMLElement[] = [];
  words.forEach((word, i) => {
    for (const g of word) {
      const group = tapeGroup(g.code);
      groups.push(group);
      el.append(group);
    }
    if (i < words.length - 1) el.append(tapeSep());
  });
  return { el, groups };
}

export function highlighter(cells: HTMLElement[], groups: HTMLElement[], tapeEl: HTMLElement | null): (flat: number | null) => void {
  let last: number | null = null;
  return (flat) => {
    if (last !== null) {
      cells[last]?.classList.remove("is-current");
      groups[last]?.classList.remove("is-current");
    }
    last = flat;
    if (flat === null) return;
    cells[flat]?.classList.add("is-current");
    const g = groups[flat];
    if (!g) return;
    g.classList.add("is-current");
    if (tapeEl) tapeEl.scrollLeft = Math.max(0, g.offsetLeft - tapeEl.clientWidth / 3);
  };
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(text: string): void {
  document.querySelectorAll(".toast").forEach((t) => t.remove());
  const el = h("div", { class: "toast", role: "status" }, text);
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 2600);
}

export function overlayOpen(): boolean {
  return document.querySelector(".overlay") !== null;
}
