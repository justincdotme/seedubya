import type { KeyingValues } from "../settings";

export type StreamSymbol = "." | "-" | " " | "/";

export class Decoder {
  private readonly values: () => KeyingValues;
  private readonly emit: (symbol: StreamSymbol) => void;
  private readonly onPress: ((durationMs: number, symbol: "." | "-") => void) | undefined;
  private downAt: number | null = null;
  private upAt: number | null = null;
  private glyphOpen = false;
  private wordOpen = false;

  constructor(
    values: () => KeyingValues,
    emit: (symbol: StreamSymbol) => void,
    onPress?: (durationMs: number, symbol: "." | "-") => void,
  ) {
    this.values = values;
    this.emit = emit;
    this.onPress = onPress;
  }

  keyDown(ts: number): void {
    if (this.downAt !== null) return;
    // A browser timer can fire late; breaks already due must go out before this press joins the glyph.
    this.tick(ts);
    this.downAt = ts;
  }

  keyUp(ts: number): void {
    if (this.downAt === null) return;
    const durationMs = ts - this.downAt;
    // A negative length is a bad timestamp, not a press, and counting it would drag the averages toward zero.
    if (durationMs < 0) {
      this.downAt = null;
      return;
    }
    const symbol = durationMs > this.values().cutoffMs ? "-" : ".";
    this.downAt = null;
    this.upAt = ts;
    this.glyphOpen = true;
    this.wordOpen = true;
    this.emit(symbol);
    this.onPress?.(durationMs, symbol);
  }

  tick(now: number): void {
    if (this.downAt !== null || this.upAt === null) return;
    const silence = now - this.upAt;
    const values = this.values();
    if (this.glyphOpen && silence > values.letterPauseMs) {
      this.glyphOpen = false;
      this.emit(" ");
    }
    if (this.wordOpen && silence > values.wordPauseMs) {
      this.wordOpen = false;
      this.upAt = null;
      this.emit("/");
    }
  }

  nextDeadline(): number | null {
    if (this.downAt !== null || this.upAt === null) return null;
    const values = this.values();
    // A break needs silence longer than the pause, so one millisecond past it.
    return this.upAt + (this.glyphOpen ? values.letterPauseMs : values.wordPauseMs) + 1;
  }

  finishGlyph(): void {
    if (!this.glyphOpen) return;
    this.glyphOpen = false;
    this.emit(" ");
  }

  hasPendingGlyph(): boolean {
    return this.glyphOpen;
  }

  reset(): void {
    this.downAt = null;
    this.upAt = null;
    this.glyphOpen = false;
    this.wordOpen = false;
  }
}
