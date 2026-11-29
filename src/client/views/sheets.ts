import { readGlyph } from "../../shared/code";
import { CHAR_TO_CODE, prosignCode, type Words } from "../../shared/morse";
import { parseNickname } from "../../shared/validation";
import { createKeyedTone } from "../audio/keyed-tone";
import type { AppContext } from "../context";
import { formatBinding } from "../keying/binding";
import { Decoder } from "../keying/decoder";
import { keyboardKey, screenKey, type KeyEdge } from "../keying/key-source";
import { keyingValues } from "../settings";
import { GLYPH, clear, h, keyButton, lamp, setPressed, toast, toggle } from "../ui/dom";
import { play, stopPlayback } from "../ui/play";
import { infoTip } from "../ui/tooltip";
import {
  CALIBRATION_PRESSES, captureBinding, keyingEdit, recordPress, speedPatch, startCalibration,
  type CalibrationState, type KeyingKey,
} from "./settings-model";

const TIPS = {
  nickname: "Labels this device so others can tell which of your devices a transmission came from. Useful when you're signed in on more than one device.",
  charWpm: "How fast the dits and dahs inside each letter sound when you listen. 5 to 40 WPM.",
  overallWpm: "Your pace once the gaps between letters and words are counted. Setting it below character speed adds extra space between letters. It can never be higher than character speed.",
  toneHz: "The pitch of the beeps you hear, from 300 to 1000 Hz.",
} as const;

const ORDER_MESSAGE = "Each value must be larger than the one before it.";

function overlay(onClose: () => void): { ov: HTMLDivElement; cleanup(): void } {
  const ov = h("div", { class: "overlay", role: "dialog", "aria-modal": "true" });
  ov.addEventListener("pointerdown", (e) => {
    if (e.target === ov) onClose();
  });
  // Esc closes an open tooltip before the overlay (spec 14).
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && !document.querySelector(".tip:popover-open")) onClose();
  };
  document.addEventListener("keydown", onKey);
  return { ov, cleanup: () => document.removeEventListener("keydown", onKey) };
}

function sheetHead(title: string, close: () => void): HTMLElement {
  return h("div", { class: "sheet-head" }, h("h2", null, title),
    h("button", { type: "button", class: "close-btn", "aria-label": "Close", onclick: close }, GLYPH.close));
}

const section = (title: string, extra: Node | null = null): HTMLElement =>
  h("div", { class: "section-h" }, h("span", null, title), extra);

export function openSettings(ctx: AppContext, opts: { close(): void; tipOpen: boolean }): () => void {
  const { settings } = ctx;
  // Keying values held back by the save limit must show here, and a manual edit must start from them.
  ctx.autoAdjust.flush();
  const s = settings.get();
  const { ov, cleanup } = overlay(opts.close);
  const sheet = h("div", { class: "sheet" });
  ov.append(sheet);

  const nickTip = infoTip(TIPS.nickname);
  const nick = h("input", { class: "paper", id: "nickname", maxlength: "16", placeholder: "e.g. Phone", value: s.deviceNickname, autocomplete: "off" });
  const nickCount = h("span", { class: "hint-line", style: { alignSelf: "flex-end" } }, `${s.deviceNickname.length} / 16`);
  const nickErr = h("div", { class: "form-err", role: "alert" });
  nick.addEventListener("input", () => {
    nickCount.textContent = `${nick.value.length} / 16`;
    const parsed = parseNickname(nick.value);
    const saved = parsed.ok && settings.set({ deviceNickname: parsed.value ?? "" }).ok;
    nickErr.textContent = saved ? "" : "Letters, digits, spaces and dashes only.";
  });

  type SliderKey = "charWpm" | "overallWpm" | "toneHz";
  const slider = (key: SliderKey, label: string, min: number, max: number, step: number, unit: string) => {
    const tip = infoTip(TIPS[key]);
    const input = h("input", { type: "range", min: String(min), max: String(max), step: String(step), value: String(settings.get()[key]), "aria-label": label });
    const out = h("output");
    const paint = (): void => {
      const v = settings.get()[key];
      input.value = String(v);
      out.textContent = `${v} ${unit}`;
      input.style.setProperty("--fill", `${((v - min) / (max - min)) * 100}%`);
    };
    input.addEventListener("input", () => {
      const v = Number(input.value);
      if (key === "toneHz") settings.set({ toneHz: v });
      else settings.set(speedPatch(settings.get(), key, v));
    });
    return { row: h("div", { class: "slider" }, h("span", { class: "field-label" }, label, tip.btn), input, out), tip, paint };
  };
  // Overall keeps the 5 to 40 scale so the two speed sliders line up.
  const sc = slider("charWpm", "Character speed", 5, 40, 1, "WPM");
  const so = slider("overallWpm", "Overall speed", 5, 40, 1, "WPM");
  const st = slider("toneHz", "Tone", 300, 1000, 10, "HZ");

  const preview = toggle("PREVIEW", s.livePreview, (v) => {
    if (ctx.previewLock.locked()) {
      toast("Finish this transmission with <SK> first");
      return false;
    }
    settings.set({ livePreview: v });
  });
  const muteOwn = toggle("MUTE MY SENDING", s.muteOwn, (v) => { settings.set({ muteOwn: v }); }, { fill: true });
  const muteIncoming = toggle("MUTE INCOMING", s.muteIncoming, (v) => { settings.set({ muteIncoming: v }); }, { fill: true });

  const kvKeys: Array<[KeyingKey, string]> = [["ditMs", "DIT"], ["cutoffMs", "CUTOFF"], ["letterPauseMs", "LETTER"], ["wordPauseMs", "WORD"]];
  const kvInputs = new Map<KeyingKey, HTMLInputElement>();
  const grid = h("div", { class: "kv-grid" });
  const kvErr = h("div", { class: "form-err", role: "alert" });
  for (const [key, label] of kvKeys) {
    const input = h("input", { type: "number", inputmode: "numeric", id: `kv-${key}`, value: String(s[key]), "aria-label": `${label} in milliseconds` });
    input.addEventListener("change", () => {
      const edit = keyingEdit(keyingValues(settings.get()), key, input.value);
      const saved = edit.ok && settings.set({ ...edit.values, keyingManual: true }).ok;
      kvErr.textContent = saved ? "" : `${label}: ${edit.ok ? ORDER_MESSAGE : edit.message}`;
      if (!saved) input.value = String(settings.get()[key]);
    });
    kvInputs.set(key, input);
    grid.append(h("div", { class: "kv" }, h("label", { for: `kv-${key}` }, label), input));
  }
  const autoLamp = h("span", { style: { display: "flex", alignItems: "center", gap: "5px", letterSpacing: ".14em", color: "var(--label)" } });
  const manualBox = h("input", { type: "checkbox", checked: true });
  // Only the flag changes, so automatic adjustment resumes from the values on screen (spec 12.4).
  manualBox.addEventListener("change", () => {
    if (!manualBox.checked) settings.set({ keyingManual: false });
  });
  const manualRow = h("label", { class: "check" }, manualBox, "Manually changed. Uncheck to return to automatic speed.");

  const bindVal = h("span", { class: "binding-val" }, formatBinding(s.keyBinding));
  const bindBtn = h("button", { type: "button", class: "btn btn--ivory btn--small" }, "CHANGE");
  // Hidden while empty so it adds no gap below the last row.
  const bindErr = h("div", { class: "form-err", role: "alert", hidden: true });
  let capturing: ((e: KeyboardEvent) => void) | null = null;
  const finishCapture = (): void => {
    if (capturing) window.removeEventListener("keydown", capturing, true);
    capturing = null;
    bindVal.classList.remove("is-capturing");
    bindVal.textContent = formatBinding(settings.get().keyBinding);
  };
  bindBtn.addEventListener("click", () => {
    if (capturing) return;
    // Focus leaves the button so a Space keyup cannot click it again and restart the capture.
    bindBtn.blur();
    bindVal.textContent = `Press keys${GLYPH.ellipsis}`;
    bindVal.classList.add("is-capturing");
    bindErr.hidden = true;
    // Capture phase on window, so the overlay never sees the Esc that cancels and the combination reaches nothing else.
    capturing = (e: KeyboardEvent): void => {
      const capture = captureBinding(e);
      if (capture.kind === "wait") return;
      e.preventDefault();
      e.stopPropagation();
      if (capture.kind === "binding" && !settings.set({ keyBinding: capture.binding }).ok) {
        bindErr.textContent = "That key cannot be used. Try another.";
        bindErr.hidden = false;
      }
      finishCapture();
    };
    window.addEventListener("keydown", capturing, true);
  });

  // Keying and calibration change values while the sheet is open, so every control repaints from the store.
  function paint(): void {
    const v = settings.get();
    sc.paint();
    so.paint();
    st.paint();
    for (const [key] of kvKeys) {
      const input = kvInputs.get(key);
      if (input && document.activeElement !== input) input.value = String(v[key]);
    }
    clear(autoLamp).append(lamp(v.keyingManual ? "" : "green"), v.keyingManual ? "MANUAL" : "AUTO");
    manualRow.hidden = !v.keyingManual;
    manualBox.checked = true;
    setPressed(preview, v.livePreview);
    setPressed(muteOwn, v.muteOwn);
    setPressed(muteIncoming, v.muteIncoming);
    if (!capturing) bindVal.textContent = formatBinding(v.keyBinding);
  }
  paint();
  const unsubscribe = settings.subscribe(paint);

  sheet.append(sheetHead("SETTINGS", opts.close),
    section("THIS DEVICE"),
    h("label", { class: "field-label", for: "nickname" }, "Device nickname", nickTip.btn), nickTip.tip,
    h("div", { style: { display: "flex", flexDirection: "column", gap: "2px" } }, nick, nickCount), nickErr,
    section("LISTENING"), sc.row, sc.tip.tip, so.row, so.tip.tip, st.row, st.tip.tip,
    section("SOUND"), h("div", { class: "row" }, muteOwn, muteIncoming),
    section("LIVE ROOM"), h("div", { class: "row" }, preview),
    section(`KEYING VALUES ${GLYPH.sep} MS`, autoLamp), grid, manualRow, kvErr,
    h("a", { class: "btn btn--ivory", href: "#/settings/calibrate" }, `CALIBRATE MY KEYING${GLYPH.ellipsis}`),
    section("KEY BINDING (KEYBOARD)"),
    h("div", { class: "binding" }, h("span", { class: "field-label" }, "Key"), bindVal, bindBtn), bindErr);
  document.body.append(ov);
  // Two frames, so the button has its final position before the tip is placed against it.
  if (opts.tipOpen) requestAnimationFrame(() => requestAnimationFrame(() => { if (ov.isConnected) nickTip.open(); }));

  return () => {
    unsubscribe();
    cleanup();
    finishCapture();
    for (const tip of [nickTip, sc.tip, so.tip, st.tip]) tip.close();
    ov.remove();
  };
}

export function openCalibration(ctx: AppContext, opts: { close(): void }): () => void {
  const { settings } = ctx;
  ctx.autoAdjust.flush();
  const { ov, cleanup } = overlay(opts.close);
  const sheet = h("div", { class: "sheet" });
  ov.append(sheet);
  const tone = createKeyedTone(ctx.audio, () => settings.get().toneHz);
  const body = h("div", { style: { display: "flex", flexDirection: "column", gap: "12px" } });
  const key = keyButton(`or use ${formatBinding(settings.get().keyBinding)}`);
  key.style.height = "120px";
  // Kept across renders so a reading updates in place while the key is held.
  const tryBox = h("div", { class: "paper paper--code", style: { minHeight: "44px" } }, "\u00A0");
  let state: CalibrationState = startCalibration();
  let downAt: number | null = null;
  let tryText = "";
  let tryGlyph = "";
  let tickTimer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const paintTry = (): void => {
    tryBox.textContent = tryText + tryGlyph || "\u00A0";
  };
  const tryDecoder = new Decoder(() => keyingValues(settings.get()), (symbol) => {
    if (symbol === "." || symbol === "-") tryGlyph += symbol;
    else if (symbol === " " && tryGlyph) {
      tryText += readGlyph(tryGlyph);
      tryGlyph = "";
    } else if (symbol === "/") tryText += " ";
    paintTry();
  });

  const scheduleTick = (): void => {
    clearTimeout(tickTimer);
    const deadline = tryDecoder.nextDeadline();
    if (deadline === null) return;
    tickTimer = setTimeout(() => {
      tryDecoder.tick(performance.now());
      scheduleTick();
    }, Math.max(0, deadline - performance.now()));
  };

  // The key leaves the DOM on each render, so a render happens only after a release, never while it is held.
  const onEdge = (edge: KeyEdge): void => {
    if (closed || state.step === "fail") return;
    if (edge.down) {
      tone.down();
      downAt = edge.ts;
      if (state.step === "result") tryDecoder.keyDown(edge.ts);
      scheduleTick();
      return;
    }
    tone.up();
    const pressedAt = downAt;
    downAt = null;
    if (state.step === "result") {
      tryDecoder.keyUp(edge.ts);
      scheduleTick();
      return;
    }
    if (pressedAt === null) return;
    state = recordPress(state, edge.ts - pressedAt);
    // Calibration clears the manual override, so automatic adjustment continues from these values (spec 12.5).
    if (state.step === "result" && state.values && !settings.set({ ...state.values, keyingManual: false }).ok) {
      state = { ...state, step: "fail" };
    }
    render();
  };

  const sources = [
    screenKey(key),
    keyboardKey({ binding: () => settings.get().keyBinding, enabled: () => state.step !== "fail", keyEl: () => key }),
  ];
  for (const source of sources) source.start(onEdge);

  function restart(): void {
    state = startCalibration();
    // A press still held from before the restart must not count as the first dit.
    downAt = null;
    clearTimeout(tickTimer);
    tryDecoder.reset();
    tryText = "";
    tryGlyph = "";
    paintTry();
    render();
  }

  function render(): void {
    clear(body);
    const idx = { dits: 0, dahs: 1, result: 2, fail: 1 }[state.step];
    body.append(h("div", { class: "cal-progress" }, [0, 1, 2].map((i) => h("i", { class: i <= idx ? "on" : "" }))));
    if (state.step === "dits" || state.step === "dahs") {
      const count = state.step === "dits" ? state.dits.length : state.dahs.length;
      body.append(
        h("p", { class: "cal-text", style: { margin: "0" } },
          state.step === "dits" ? `Key ${CALIBRATION_PRESSES} short dits at your normal pace.` : `Now key ${CALIBRATION_PRESSES} long dahs.`),
        h("div", { class: "cal-count" }, Array.from({ length: CALIBRATION_PRESSES }, (_, i) => lamp(i < count ? "amber" : ""))),
        key);
    } else if (state.step === "fail") {
      body.append(
        h("p", { class: "cal-text", style: { margin: "0" } },
          "These dits and dahs did not give usable keying values. Hold each dah about three times as long as a dit, then try again."),
        h("button", { type: "button", class: "btn btn--ivory", onclick: restart }, "TRY AGAIN"));
    } else {
      const v = settings.get();
      const cells: Array<[string, number]> = [["DIT", v.ditMs], ["CUTOFF", v.cutoffMs], ["LETTER", v.letterPauseMs], ["WORD", v.wordPauseMs]];
      body.append(
        h("p", { class: "cal-text", style: { margin: "0" } }, "Done. These keying values are now in use."),
        h("div", { class: "kv-grid" }, cells.map(([label, n]) =>
          h("div", { class: "kv" }, h("label", null, label), h("span", { style: { font: "700 15px var(--font-type)", color: "var(--ink)" } }, `${n} ms`)))),
        section("TRY IT"),
        tryBox,
        key,
        h("div", { class: "btn-row" },
          h("button", { type: "button", class: "btn btn--ivory", onclick: restart }, "RUN AGAIN"),
          h("button", { type: "button", class: "btn btn--dark", onclick: opts.close }, "DONE")));
    }
  }

  sheet.append(sheetHead("CALIBRATE", opts.close), body);
  render();
  document.body.append(ov);

  return () => {
    // Stopping a source releases a held key, and that release must not finish a calibration the member closed.
    closed = true;
    for (const source of sources) source.stop();
    clearTimeout(tickTimer);
    tryDecoder.reset();
    tone.dispose();
    cleanup();
    ov.remove();
  };
}

const PROSIGNS: Array<[string, string]> = [
  ["AR", "end of message"], ["AS", "wait"], ["BK", "break"], ["BT", "pause or new section"],
  ["CL", "closing down"], ["CT", "start of transmission"], ["KN", "go ahead (named station only)"],
  ["SK", "end of contact"], ["SN", "understood"], ["HH", "error"], ["SOS", "distress"],
];

export function openHelp(ctx: AppContext, opts: { close(): void }): () => void {
  const { ov, cleanup } = overlay(opts.close);
  const sheet = h("div", { class: "sheet" });
  ov.append(sheet);
  let heard = false;
  const hear = (code: string): void => {
    heard = true;
    const words: Words = [[{ code, text: null }]];
    play(ctx.audio, words, ctx.settings.get(), { onGlyph: () => {}, onStop: () => {} });
  };
  const chart = h("div", { class: "chart" });
  for (const [ch, code] of Object.entries(CHAR_TO_CODE)) {
    chart.append(h("button", { type: "button", onclick: () => hear(code), "aria-label": `${ch} ${code}` }, h("b", null, ch), h("span", null, code)));
  }
  const pros = h("div", { class: "prosign-list" });
  for (const [letters, meaning] of PROSIGNS) {
    const code = prosignCode(letters);
    pros.append(
      h("button", { type: "button", style: { textAlign: "left", color: "var(--label-brass)", font: "700 14px var(--font-type)" }, onclick: () => hear(code) }, `<${letters}>  ${code}`),
      h("span", null, meaning));
  }
  sheet.append(sheetHead("REFERENCE SHEET", opts.close),
    section(`CHARACTERS ${GLYPH.sep} TAP TO HEAR`), chart,
    section("PROSIGNS"), pros,
    h("p", { class: "hint-line", style: { margin: "6px 0 0" } }, "Type a prosign as <AR>, <SK> and so on. Keyed, it is one unbroken run."));
  document.body.append(ov);
  return () => {
    // A message playing in the view underneath keeps playing unless this sheet replaced it.
    if (heard) stopPlayback();
    cleanup();
    ov.remove();
  };
}
