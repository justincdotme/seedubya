import type { Words } from "./morse";

export type Speeds = { charWpm: number; overallWpm: number };
export type Timing = { unit: number; dit: number; dah: number; elementGap: number; glyphGap: number; wordGap: number };

export type ToneSpan = { on: number; off: number };
export type GlyphSpan = { start: number; end: number; word: number; index: number; flat: number };
export type Timeline = { elements: ToneSpan[]; glyphs: GlyphSpan[]; duration: number };

export function timing(speeds: Speeds): Timing {
  const char = speeds.charWpm;
  const overall = Math.min(speeds.overallWpm, char);
  const unit = 1.2 / char;
  const elements = { unit, dit: unit, dah: 3 * unit, elementGap: unit };
  if (overall >= char) return { ...elements, glyphGap: 3 * unit, wordGap: 7 * unit };
  // ARRL Farnsworth: glyphs keep the character speed and the extra time goes into the gaps.
  const added = (60 * char - 37.2 * overall) / (overall * char);
  return { ...elements, glyphGap: (3 * added) / 19, wordGap: (7 * added) / 19 };
}

export function buildTimeline(words: Words, speeds: Speeds): Timeline {
  const spacing = timing(speeds);
  const elements: ToneSpan[] = [];
  const glyphs: GlyphSpan[] = [];
  let now = 0;
  words.forEach((word, wordIndex) => {
    word.forEach((glyph, index) => {
      if (glyphs.length > 0) now += index === 0 ? spacing.wordGap : spacing.glyphGap;
      const start = now;
      [...glyph.code].forEach((symbol, position) => {
        if (position > 0) now += spacing.elementGap;
        const length = symbol === "-" ? spacing.dah : spacing.dit;
        elements.push({ on: now, off: now + length });
        now += length;
      });
      glyphs.push({ start, end: now, word: wordIndex, index, flat: glyphs.length });
    });
  });
  return { elements, glyphs, duration: now };
}
