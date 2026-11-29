import type { Timeline, Timing, ToneSpan } from "../../shared/timing";

export const LEAD = 0.1;
export const RAMP = 0.005;

export type SymbolState = { nextTime: number; pending: "none" | "glyph" | "word"; started: boolean };
export const INITIAL_SYMBOL_STATE: SymbolState = { nextTime: 0, pending: "none", started: false };
export type Scheduled = { tones: ToneSpan[]; glyphEnds: number[]; state: SymbolState };

const RANK = { none: 0, glyph: 1, word: 2 } as const;

function gapAfter(pending: SymbolState["pending"], t: Timing): number {
  if (pending === "word") return t.wordGap;
  if (pending === "glyph") return t.glyphGap;
  return t.elementGap;
}

export function scheduleSymbols(symbols: string, now: number, state: SymbolState, t: Timing, lead: number): Scheduled {
  let { nextTime, pending, started } = state;
  const tones: ToneSpan[] = [];
  const glyphEnds: number[] = [];
  // nextTime already holds the gap owed after the last element, so that element ended one gap earlier.
  let lastOff = started ? nextTime - gapAfter(pending, t) : now;
  for (const symbol of symbols) {
    if (symbol === "." || symbol === "-") {
      const on = Math.max(now + lead, nextTime);
      const off = on + (symbol === "." ? t.dit : t.dah);
      tones.push({ on, off });
      lastOff = off;
      nextTime = off + t.elementGap;
      pending = "none";
      started = true;
    } else if (symbol === " " || symbol === "/") {
      glyphEnds.push(lastOff);
      const brk = symbol === "/" ? "word" : "glyph";
      // The gap depends on the strongest break since the last element; leading and repeated breaks add nothing.
      if (started && RANK[brk] > RANK[pending]) {
        nextTime += gapAfter(brk, t) - gapAfter(pending, t);
        pending = brk;
      }
    }
  }
  return { tones, glyphEnds, state: { nextTime, pending, started } };
}

export function shiftTimeline(timeline: Timeline, startAt: number): Timeline {
  return {
    elements: timeline.elements.map((tone) => ({ on: tone.on + startAt, off: tone.off + startAt })),
    glyphs: timeline.glyphs.map((glyph) => ({ ...glyph, start: glyph.start + startAt, end: glyph.end + startAt })),
    duration: timeline.duration,
  };
}

// A tone already sounding at the handover would jump straight to full gain, a click, so it is skipped.
export function tonesFrom(timeline: Timeline, startAt: number, now: number): ToneSpan[] {
  return shiftTimeline(timeline, startAt).elements.filter((tone) => tone.on >= now);
}
