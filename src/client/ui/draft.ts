import { CHAR_TO_CODE, MAX_GLYPHS, parseText, prosignCode } from "../../shared/morse";
import type { Glyph, ParseError, ParseResult, Words } from "../../shared/morse";
import { MAX_CODE_LENGTH, SK_CODE, endsWithSK, glyphCount, readGlyph, wordsToCode, wordsToText } from "../../shared/code";
import type { StreamSymbol } from "../keying/decoder";
import type { InputMode } from "../settings";

export type SkResult = "ended" | "empty" | "invalid" | "already" | "limit";
export type SwitchResult = { ok: true } | { ok: false; reason: "unreadable" };
export type TypedResult = "ok" | "unsupported" | "limit" | "pending";
export type DraftOptions = {
  streaming: boolean;
  onSymbols?(symbols: string): void;
  onChange?(): void;
};

const SK_TEXT = "<SK>";
const QUESTION_CODE = CHAR_TO_CODE["?"];
const OPEN_PROSIGN = /<([A-Za-z]*)$/;
const TRAILING_SPACE = /\s$/;
const GLYPH_GAP = " ";
const WORD_GAP = " / ";
// The <SK> control always starts a new word, so every glyph before it leaves room for " / ...-.-".
const SK_ROOM = `${WORD_GAP}${SK_CODE}`.length;

function isTrailingOpenProsign(text: string, error: ParseError): boolean {
  return error.reason === "prosign_unclosed" && /^<\S*$/.test(text.slice(error.index));
}

// Removes the last glyph of raw text, taking a whole prosign at once.
function dropLastToken(raw: string): string {
  const trimmed = raw.trimEnd();
  const prosign = /<[^<>\s]*>$/.exec(trimmed);
  return trimmed.slice(0, trimmed.length - (prosign ? prosign[0].length : 1));
}

export class Draft {
  private readonly options: DraftOptions;
  private typed = "";
  private parsed: ParseResult = parseText("");
  private keyed: Words = [];
  private continues = false;
  private pendingCode = "";
  private pendingSent = false;
  private currentMode: InputMode = "text";
  private isEnded = false;

  constructor(options: DraftOptions) {
    this.options = options;
  }

  get mode(): InputMode {
    return this.currentMode;
  }

  get ended(): boolean {
    return this.isEnded;
  }

  get pending(): string {
    return this.pendingCode;
  }

  get words(): Words {
    const typed = this.parsed.words.map((word) => [...word]);
    const keyed = this.keyed.map((word) => [...word]);
    const first = keyed[0];
    const last = typed[typed.length - 1];
    if (this.continues && first && first.length > 0 && last) {
      last.push(...first);
      keyed.shift();
    }
    return [...typed, ...keyed].filter((word) => word.length > 0);
  }

  get text(): string {
    const keyed = this.keyed.filter((word) => word.length > 0);
    if (keyed.length === 0) return this.typed;
    const joins = this.continues && (this.keyed[0]?.length ?? 0) > 0;
    const gap = joins || this.typed === "" || TRAILING_SPACE.test(this.typed) ? "" : " ";
    const closed = this.keyed[this.keyed.length - 1]?.length === 0;
    return this.typed + gap + wordsToText(keyed) + (closed ? " " : "");
  }

  get errors(): ParseError[] {
    const typedIsLast = !this.hasKeyed() && this.pendingCode === "";
    return this.validationErrors().filter((error) => !(typedIsLast && isTrailingOpenProsign(this.typed, error)));
  }

  count(): number {
    return glyphCount(this.words);
  }

  // Only text typed into the box can outgrow the code limit; keyed and streamed input stop short of it.
  tooLong(): boolean {
    return !this.isEnded && !this.skFits();
  }

  canEnd(): boolean {
    const count = this.count();
    return (
      !this.isEnded &&
      this.validationErrors().length === 0 &&
      (count > 0 || this.pendingCode !== "") &&
      count < MAX_GLYPHS &&
      this.skFits()
    );
  }

  setMode(mode: InputMode): SwitchResult {
    if (mode === this.currentMode) return { ok: true };
    if (mode === "cw") {
      this.keyed = [];
      this.currentMode = "cw";
      this.startKeying();
      this.changed();
      return { ok: true };
    }
    this.finishPending();
    const unreadable = this.keyed
      .flat()
      .some((glyph) => glyph.text === null && glyph.code !== QUESTION_CODE && readGlyph(glyph.code) === "?");
    if (unreadable) {
      this.changed();
      return { ok: false, reason: "unreadable" };
    }
    if (this.hasKeyed()) this.setTyped(this.text);
    this.keyed = [];
    this.continues = false;
    this.currentMode = "text";
    this.changed();
    return { ok: true };
  }

  setText(raw: string): void {
    if (this.options.streaming || this.isEnded || this.currentMode !== "text") return;
    this.setTyped(raw);
    if (
      endsWithSK(this.parsed.words) &&
      this.count() > 1 &&
      this.validationErrors().length === 0 &&
      this.codeLength() <= MAX_CODE_LENGTH
    ) {
      this.isEnded = true;
    }
    this.changed();
  }

  typeChar(ch: string): TypedResult {
    if (!this.options.streaming || this.currentMode !== "text" || ch.length !== 1) return "unsupported";
    if (this.isEnded) return "limit";
    const open = OPEN_PROSIGN.exec(this.typed);
    if (open) return this.typeInProsign(ch, open[1] ?? "");
    if (/^\s$/.test(ch)) {
      if (this.wordOpen()) this.send("/");
      this.setTyped(`${this.typed} `);
      this.changed();
      return "ok";
    }
    if (ch === "<") {
      if (this.count() >= MAX_GLYPHS) return "limit";
      this.setTyped(`${this.typed}<`);
      this.changed();
      return "pending";
    }
    // Only ASCII letters are uppercased, so look-alikes from other alphabets stay unsupported.
    const upper = /^[a-z]$/.test(ch) ? ch.toUpperCase() : ch;
    const code: string | undefined = CHAR_TO_CODE[upper];
    if (code === undefined) return "unsupported";
    return this.acceptTyped(upper, code);
  }

  addSymbol(symbol: StreamSymbol): void {
    if (this.currentMode !== "cw" || this.isEnded) return;
    if (symbol === "." || symbol === "-") {
      // Where only <SK> may follow, its symbols wait until the glyph is known: at 499 glyphs, or with no room left for a whole <SK>.
      if (this.pendingCode === "") this.pendingSent = this.count() < MAX_GLYPHS - 1 && this.glyphRoom() >= SK_CODE.length;
      // Listeners hear a sent glyph as it is keyed, so symbols past the room are dropped rather than refusing a glyph they heard.
      if (this.pendingSent && this.pendingCode.length >= this.glyphRoom()) return;
      this.pendingCode += symbol;
      if (this.pendingSent) this.send(symbol);
    } else {
      this.finishPending();
      if (symbol === "/" && !this.isEnded && this.closeWord()) this.send("/");
    }
    this.changed();
  }

  removeLast(): void {
    if (this.options.streaming || this.isEnded) return;
    if (this.pendingCode !== "") {
      this.pendingCode = "";
      this.pendingSent = false;
    } else if (this.hasKeyed()) {
      this.popKeyed();
    } else if (this.typed.trim() !== "") {
      this.setTyped(dropLastToken(this.typed));
      if (this.currentMode === "cw") this.startKeying();
    }
    this.changed();
  }

  pressSK(): SkResult {
    if (this.isEnded) return "already";
    const typed = this.typed;
    const pending = this.pendingCode;
    this.finishPending();
    if (this.isEnded) {
      this.changed();
      return "ended";
    }
    if (this.options.streaming) this.dropOpenProsign();
    if (this.validationErrors().length > 0) {
      this.changed();
      return "invalid";
    }
    const count = this.count();
    if (count === 0 || count >= MAX_GLYPHS || !this.skFits()) {
      // Nothing ends, but a pending glyph or an open prosign may have been dropped on the way here.
      if (this.typed !== typed || this.pendingCode !== pending) this.changed();
      return count === 0 ? "empty" : "limit";
    }
    this.send(`${this.wordOpen() ? "/" : ""}${SK_CODE} `);
    if (this.hasKeyed()) {
      this.closeWord();
      this.addKeyedGlyph({ code: SK_CODE, text: SK_TEXT });
    } else {
      this.setTyped(`${this.typed.trimEnd()} ${SK_TEXT}`);
      this.keyed = [];
    }
    this.isEnded = true;
    this.changed();
    return "ended";
  }

  message(): { code: string; text: string | null } {
    const words = this.words;
    const allTyped = words.every((word) => word.every((glyph) => glyph.text !== null));
    return { code: wordsToCode(words), text: allTyped ? wordsToText(words) : null };
  }

  reopen(): void {
    if (!this.isEnded) return;
    this.isEnded = false;
    if (this.hasKeyed()) this.popKeyed();
    else this.setTyped(dropLastToken(this.typed).trimEnd());
    this.changed();
  }

  reset(): void {
    this.setTyped("");
    this.keyed = [];
    this.continues = false;
    this.pendingCode = "";
    this.pendingSent = false;
    this.isEnded = false;
    this.changed();
  }

  private changed(): void {
    this.options.onChange?.();
  }

  private send(symbols: string): void {
    if (this.options.streaming && symbols !== "") this.options.onSymbols?.(symbols);
  }

  private setTyped(raw: string): void {
    this.typed = raw;
    this.parsed = parseText(raw);
  }

  private validationErrors(): ParseError[] {
    return this.parsed.errors.filter((error) => error.reason !== "empty");
  }

  private codeLength(): number {
    return wordsToCode(this.words).length;
  }

  private skFits(): boolean {
    return this.codeLength() + SK_ROOM <= MAX_CODE_LENGTH;
  }

  // The code length once a keyed glyph joins the draft, where it either continues the open word or starts a new one.
  private keyedLength(code: string): number {
    const current = this.codeLength();
    if (current === 0) return code.length;
    return current + (this.wordOpen() ? GLYPH_GAP : WORD_GAP).length + code.length;
  }

  // The longest keyed glyph that still leaves room for <SK>.
  private glyphRoom(): number {
    return MAX_CODE_LENGTH - SK_ROOM - this.keyedLength("");
  }

  private hasKeyed(): boolean {
    return this.keyed.some((word) => word.length > 0);
  }

  // A keyed glyph joins the last typed word only where re-reading the text would, so a switch back to TEXT keeps the code.
  // Text ending in an unclosed < would read as open here, but every caller has cut it off or refused it first.
  private typedWordOpen(): boolean {
    const words = this.parsed.words.length;
    return words > 0 && parseText(`${this.typed}E`).words.length === words;
  }

  // An unclosed < reads everything after it as one error, so keyed glyphs after it would vanish on a switch back to TEXT.
  private startKeying(): void {
    const unclosed = this.parsed.errors.find((error) => error.reason === "prosign_unclosed");
    if (unclosed) this.setTyped(this.typed.slice(0, unclosed.index));
    this.continues = this.typedWordOpen();
  }

  private wordOpen(): boolean {
    const last = this.keyed[this.keyed.length - 1];
    if (last && last.length > 0) return true;
    // A trailing empty word after keyed glyphs records a word break already taken.
    if (this.keyed.length > 1) return false;
    if (this.currentMode === "cw" && !this.continues) return false;
    return this.typedWordOpen();
  }

  private closeWord(): boolean {
    if (!this.wordOpen()) return false;
    const last = this.keyed[this.keyed.length - 1];
    if (last && last.length > 0) {
      this.keyed.push([]);
    } else {
      // The break closes the last typed word, and only the typed text can carry it into a switch back to TEXT.
      this.setTyped(`${this.typed} `);
      this.keyed = [];
      this.continues = false;
    }
    return true;
  }

  private addKeyedGlyph(glyph: Glyph): void {
    const last = this.keyed[this.keyed.length - 1];
    if (last) last.push(glyph);
    else this.keyed.push([glyph]);
  }

  private popKeyed(): void {
    let index = this.keyed.length - 1;
    while (index >= 0 && (this.keyed[index]?.length ?? 0) === 0) index -= 1;
    const word = this.keyed[index];
    if (!word) return;
    word.pop();
    this.keyed = this.keyed.slice(0, index + 1);
  }

  private keyedFits(code: string): boolean {
    const count = this.count();
    const length = this.keyedLength(code);
    if (code !== SK_CODE) return count < MAX_GLYPHS - 1 && length + SK_ROOM <= MAX_CODE_LENGTH;
    return count > 0 && count < MAX_GLYPHS && length <= MAX_CODE_LENGTH && this.validationErrors().length === 0;
  }

  private finishPending(): void {
    const code = this.pendingCode;
    if (code === "") return;
    const sent = this.pendingSent;
    this.pendingCode = "";
    this.pendingSent = false;
    if (!this.keyedFits(code)) {
      // Listeners already heard these symbols; closing the glyph keeps their next one apart.
      if (sent) this.send(" ");
      return;
    }
    this.send(sent ? " " : `${code} `);
    this.addKeyedGlyph({ code, text: null });
    if (code === SK_CODE) this.isEnded = true;
  }

  private typedVerdict(chars: string, code: string): TypedResult {
    const count = this.count();
    const length = wordsToCode(parseText(this.typed + chars).words).length;
    if (code === SK_CODE) {
      if (count === 0) return "unsupported";
      return count >= MAX_GLYPHS || length > MAX_CODE_LENGTH ? "limit" : "ok";
    }
    return count >= MAX_GLYPHS - 1 || length + SK_ROOM > MAX_CODE_LENGTH ? "limit" : "ok";
  }

  private acceptTyped(chars: string, code: string): TypedResult {
    const verdict = this.typedVerdict(chars, code);
    if (verdict !== "ok") {
      this.dropOpenProsign();
      this.changed();
      return verdict;
    }
    this.setTyped(this.typed + chars);
    this.send(`${code} `);
    if (code === SK_CODE) this.isEnded = true;
    this.changed();
    return "ok";
  }

  private typeInProsign(ch: string, letters: string): TypedResult {
    if (ch === ">" && letters.length >= 2) return this.acceptTyped(">", prosignCode(letters));
    if (/^[A-Za-z]$/.test(ch) && letters.length < 8) {
      this.setTyped(this.typed + ch.toUpperCase());
      this.changed();
      return "pending";
    }
    // Nothing of a prosign is sent before its >, so dropping it takes nothing back.
    this.dropOpenProsign();
    this.changed();
    return "unsupported";
  }

  private dropOpenProsign(): void {
    if (OPEN_PROSIGN.test(this.typed)) this.setTyped(this.typed.replace(OPEN_PROSIGN, ""));
  }
}
