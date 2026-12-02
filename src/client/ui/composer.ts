import { wordsToCode, SK_CODE } from "../../shared/code";
import { formatBinding } from "../keying/binding";
import { Decoder } from "../keying/decoder";
import { keyboardKey, screenKey, type KeyEdge, type KeySource } from "../keying/key-source";
import { createKeyedTone, type KeyedTone } from "../audio/keyed-tone";
import { createSymbolPlayer, type SymbolPlayer } from "../audio/symbol-player";
import type { AppContext } from "../context";
import type { InputMode, Settings } from "../settings";
import { errorText, glyphCounter, glyphsToSound, shortcutAllowed, visibleErrors } from "./composer-text";
import { GLYPH, h, keyButton, overlayOpen, seg, setSeg, toggle } from "./dom";
import { Draft, type SkResult } from "./draft";
import { play, stopPlayback } from "./play";

export type ComposerPlace = "messages" | "live";

export type ComposerOptions = {
  ctx: AppContext;
  place: ComposerPlace;
  streaming: boolean;
  fillToggle?: boolean;
  raised?: boolean;
  onSymbols?(symbols: string): void;
  onEnd(message: { code: string; text: string | null }): void;
  onChange?(): void;
};

export type ComposerEls = {
  modeSeg: HTMLDivElement;
  showCode: HTMLButtonElement;
  showText: HTMLButtonElement;
  last: HTMLButtonElement;
  code: HTMLDivElement;
  text: HTMLTextAreaElement;
  counter: HTMLSpanElement;
  err: HTMLDivElement;
  key: HTMLButtonElement;
  sk: HTMLButtonElement;
  hear: HTMLButtonElement;
};

const SK_NOTES: Record<Exclude<SkResult, "ended">, string> = {
  empty: "Nothing to send yet.",
  invalid: "Fix the marked text first.",
  already: "",
  limit: "This message is at its length limit.",
};

export class Composer {
  readonly els: ComposerEls;
  private readonly opts: ComposerOptions;
  private readonly draft: Draft;
  private readonly decoder: Decoder;
  private readonly sources: KeySource[];
  private readonly keyed: KeyedTone;
  private readonly typedTone: SymbolPlayer;
  private readonly unsubscribe: () => void;
  private tickTimer: ReturnType<typeof setTimeout> | undefined;
  private note = "";
  private endFired = false;
  private hearing = false;
  private ready = false;

  constructor(opts: ComposerOptions) {
    this.opts = opts;
    const { ctx } = opts;
    const s = ctx.settings.get();
    this.draft = new Draft({ streaming: opts.streaming, onSymbols: opts.onSymbols, onChange: () => this.changed() });
    this.draft.setMode(opts.place === "messages" ? s.composeMode : s.liveMode);
    this.els = this.build(s);
    this.decoder = new Decoder(ctx.autoAdjust.values, (symbol) => this.draft.addSymbol(symbol), (ms, symbol) => ctx.autoAdjust.press(ms, symbol));
    this.keyed = createKeyedTone(ctx.audio, () => ctx.settings.get().toneHz);
    this.typedTone = createSymbolPlayer(ctx.audio, "own", {
      speeds: () => ({ charWpm: ctx.settings.get().charWpm, overallWpm: ctx.settings.get().overallWpm }),
      toneHz: () => ctx.settings.get().toneHz,
      onReveal: () => {},
      onIdle: () => {},
    });
    this.sources = [
      screenKey(this.els.key),
      keyboardKey({ binding: () => ctx.settings.get().keyBinding, enabled: () => this.keyActive(), keyEl: () => this.els.key }),
    ];
    for (const source of this.sources) source.start((edge) => this.edge(edge));
    window.addEventListener("keydown", this.onShortcut);
    this.unsubscribe = ctx.settings.subscribe((next) => this.settingsChanged(next));
    this.ready = true;
    this.render();
  }

  mode(): InputMode {
    return this.draft.mode;
  }

  hasContent(): boolean {
    return this.draft.count() > 0 || this.draft.pending !== "";
  }

  private build(s: Settings): ComposerEls {
    const togOpts = { fill: Boolean(this.opts.fillToggle), raised: Boolean(this.opts.raised) };
    const els: ComposerEls = {
      modeSeg: seg<InputMode>([["cw", "CW"], ["text", "TEXT"]], this.draft.mode, (m) => this.setMode(m)),
      showCode: toggle("SHOW CODE", s.showCode, (v) => { this.opts.ctx.settings.set({ showCode: v }); }, togOpts),
      showText: toggle("SHOW TEXT", s.showText, (v) => { this.opts.ctx.settings.set({ showText: v }); }, togOpts),
      last: h("button", { type: "button", class: "btn btn--ivory btn--small", onclick: () => this.removeLast() }, `${GLYPH.backspace} LAST LETTER`),
      code: h("div", { class: "paper paper--code compose-code", "aria-label": "Code", "aria-live": "polite" }),
      text: h("textarea", {
        class: "paper paper--ruled compose-text", rows: "4", spellcheck: "false", autocapitalize: "characters",
        autocomplete: "off", autocorrect: "off", placeholder: "Type your message", "aria-label": "Text",
      }),
      counter: h("span", { class: "counter" }),
      err: h("div", { class: "err-line", role: "alert" }),
      key: keyButton(`or use ${formatBinding(s.keyBinding)}`),
      sk: h("button", { type: "button", class: "btn btn--dark btn--sk", onclick: () => this.pressSK() }, "<SK>"),
      hear: h("button", { type: "button", class: "btn btn--ivory", onclick: () => this.hear() }, `${GLYPH.play} HEAR IT`),
    };
    els.text.addEventListener("beforeinput", (e) => this.onBeforeInput(e));
    els.text.addEventListener("input", () => this.onInput());
    return els;
  }

  private keyActive(): boolean {
    return this.draft.mode === "cw" && !this.els.key.hidden && document.body.contains(this.els.key) && !overlayOpen();
  }

  // A release always goes through, so a key held while the draft ends cannot leave the tone or the decoder stuck down.
  private edge(edge: KeyEdge): void {
    if (edge.down) {
      if (this.draft.ended) return;
      this.keyed.down();
      this.decoder.keyDown(edge.ts);
    } else {
      this.keyed.up();
      this.decoder.keyUp(edge.ts);
    }
    this.scheduleTick();
    this.render();
  }

  private scheduleTick(): void {
    clearTimeout(this.tickTimer);
    const deadline = this.decoder.nextDeadline();
    if (deadline === null) return;
    this.tickTimer = setTimeout(() => {
      this.decoder.tick(performance.now());
      this.scheduleTick();
    }, Math.max(0, deadline - performance.now()));
  }

  private settingsChanged(s: Settings): void {
    const hint = this.els.key.querySelector(".key-hint");
    if (hint) hint.textContent = `or use ${formatBinding(s.keyBinding)}`;
    this.render();
  }

  private onInput(): void {
    if (this.opts.streaming) {
      this.els.text.value = this.draft.text;
      return;
    }
    const before = this.draft.text;
    this.draft.setText(this.els.text.value);
    this.sidetoneFrom(before);
  }

  private onBeforeInput(e: InputEvent): void {
    if (!this.opts.streaming || this.draft.mode !== "text") return;
    e.preventDefault();
    const breaks = e.inputType === "insertLineBreak" || e.inputType === "insertParagraph";
    if (!breaks && e.inputType !== "insertText" && e.inputType !== "insertFromPaste") return;
    const chars = breaks ? " " : e.data ?? e.dataTransfer?.getData("text/plain") ?? "";
    for (const ch of chars) {
      if (this.draft.ended) break;
      const before = this.draft.text;
      const typed = this.draft.typeChar(ch);
      if (typed === "unsupported") this.showNote(`Not a Morse character: ${ch}`);
      else if (typed === "limit") {
        this.showNote("This message is full. Only <SK> fits now.");
        break;
      } else if (typed === "ok") this.sidetoneFrom(before);
    }
    this.render();
  }

  private sidetoneFrom(before: string): void {
    const glyphs = glyphsToSound(before, this.draft.text);
    if (glyphs.length > 0) this.typedTone.feed(glyphs.map((g) => `${g.code} `).join(""));
  }

  private readonly onShortcut = (e: KeyboardEvent): void => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
    if (overlayOpen() || !document.body.contains(this.els.sk)) return;
    const focus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const inside = focus !== null && Object.values(this.els).some((el) => el.contains(focus));
    if (!shortcutAllowed(focus, inside)) return;
    e.preventDefault();
    if (e.repeat || this.els.sk.disabled) return;
    this.pressSK();
  };

  private pressSK(): void {
    this.decoder.finishGlyph();
    if (this.draft.ended) {
      this.decoder.reset();
      return;
    }
    const pressed = this.draft.pressSK();
    this.decoder.reset();
    if (pressed === "ended") {
      this.typedTone.feed(`${SK_CODE} `);
      return;
    }
    this.showNote(SK_NOTES[pressed]);
  }

  private changed(): void {
    if (!this.ready) return;
    this.note = "";
    if (this.draft.ended && !this.endFired) {
      this.endFired = true;
      this.render();
      this.opts.onEnd(this.draft.message());
    } else {
      this.render();
    }
    this.opts.onChange?.();
  }

  // The key press that ended the draft still reaches the decoder, which would otherwise key it into the reopened draft.
  sendFailed(text: string): void {
    this.decoder.reset();
    this.draft.reopen();
    this.endFired = false;
    this.showNote(text);
  }

  sendSucceeded(): void {
    this.decoder.reset();
    this.draft.reset();
    this.endFired = false;
    this.showNote("");
  }

  private showNote(text: string): void {
    this.note = text;
    this.render();
  }

  private setMode(mode: InputMode): boolean {
    this.decoder.finishGlyph();
    const switched = this.draft.setMode(mode);
    this.decoder.reset();
    if (!switched.ok) {
      this.showNote("Remove the ? glyphs first. Their code cannot be typed as text.");
      return false;
    }
    if (this.opts.place === "messages") this.opts.ctx.settings.set({ composeMode: mode });
    else this.opts.ctx.settings.set({ liveMode: mode });
    this.render();
    this.opts.onChange?.();
    if (mode === "text") this.els.text.focus();
    return true;
  }

  private removeLast(): void {
    if (this.decoder.hasPendingGlyph()) this.decoder.reset();
    this.draft.removeLast();
  }

  private hear(): void {
    if (this.hearing) {
      stopPlayback();
      return;
    }
    if (this.draft.count() === 0) return;
    this.hearing = true;
    this.els.hear.textContent = `${GLYPH.stop} STOP`;
    play(this.opts.ctx.audio, this.draft.words, this.opts.ctx.settings.get(), {
      onGlyph: () => {},
      onStop: () => {
        this.hearing = false;
        this.els.hear.textContent = `${GLYPH.play} HEAR IT`;
      },
    });
  }

  private render(): void {
    if (!this.ready) return;
    const s = this.opts.ctx.settings.get();
    const d = this.draft;
    const e = this.els;
    const cw = d.mode === "cw";
    setSeg(e.modeSeg, d.mode);

    const code = wordsToCode(d.words);
    e.code.replaceChildren();
    if (code) e.code.append(code);
    if (d.pending) e.code.append(code ? " " : "", h("span", { class: "pending" }, d.pending));
    if (cw) e.code.append(h("span", { class: "caret" }));
    else if (!code) e.code.append(h("span", { class: "pending" }, GLYPH.empty));

    e.text.readOnly = cw || d.ended;
    if (e.text.value !== d.text) e.text.value = d.text;
    e.text.placeholder = cw ? "Decoded text appears here" : "Type your message";

    e.showCode.hidden = cw;
    e.showText.hidden = !cw;
    e.code.hidden = !cw && !s.showCode;
    e.text.hidden = cw && !s.showText;
    e.key.hidden = !cw;
    e.last.hidden = !cw || this.opts.streaming;
    e.hear.hidden = this.opts.streaming;

    e.counter.textContent = glyphCounter(d.count());
    const errors = visibleErrors(d.errors, d.text);
    // Long codes such as $ can fill the message before the counter reaches 500, and a disabled <SK> needs a reason.
    const lengthNote = d.tooLong() ? "Too long to send. Remove some characters." : this.note;
    e.err.textContent = errors.length ? errors.map((x) => errorText(x, d.text)).join(` ${GLYPH.sep} `) : lengthNote;
    e.sk.disabled = !d.canEnd();
  }

  destroy(): void {
    this.opts.ctx.autoAdjust.flush();
    clearTimeout(this.tickTimer);
    for (const source of this.sources) source.stop();
    window.removeEventListener("keydown", this.onShortcut);
    this.unsubscribe();
    this.decoder.reset();
    this.keyed.dispose();
    this.typedTone.dispose();
    if (this.hearing) stopPlayback();
  }
}
