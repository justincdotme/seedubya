import { describe, expect, it } from "vitest";
import {
  INITIAL_SYMBOL_STATE,
  scheduleSymbols,
  shiftTimeline,
  tonesFrom,
  type SymbolState,
} from "../../../src/client/audio/schedule";
import type { Timeline, Timing, ToneSpan } from "../../../src/shared/timing";

const T: Timing = { unit: 1, dit: 1, dah: 3, elementGap: 1, glyphGap: 3, wordGap: 7 };
const NOW = 100;
const LEAD = 0.5;

const starts = (tones: ToneSpan[]): number[] => tones.map((tone) => tone.on);

describe("scheduleSymbols", () => {
  it("places the first element at now plus the lead", () => {
    expect(scheduleSymbols(".", NOW, INITIAL_SYMBOL_STATE, T, LEAD)).toEqual({
      tones: [{ on: 100.5, off: 101.5 }],
      glyphEnds: [],
      state: { nextTime: 102.5, pending: "none", started: true },
    });
  });

  it.each<[string, string, number[]]>([
    ["an element gap inside a glyph", ".-", [100.5, 102.5]],
    ["a glyph gap after a glyph break", ". .", [100.5, 104.5]],
    ["a word gap after a glyph break and a word break", ". /.", [100.5, 108.5]],
    ["a word gap from a word break with no glyph break", "./.", [100.5, 108.5]],
    ["no extra time for repeated breaks", ".  / /  .", [100.5, 108.5]],
    ["a glyph gap for repeated glyph breaks", ".   .", [100.5, 104.5]],
    ["no time for breaks before the first element", " / .", [100.5]],
  ])("leaves %s", (_name, symbols, expected) => {
    expect(starts(scheduleSymbols(symbols, NOW, INITIAL_SYMBOL_STATE, T, LEAD).tones)).toEqual(expected);
  });

  it("gives each break the time the sound before it ends", () => {
    const scheduled = scheduleSymbols(".- -. /.", NOW, INITIAL_SYMBOL_STATE, T, LEAD);
    expect(scheduled.tones).toEqual([
      { on: 100.5, off: 101.5 },
      { on: 102.5, off: 105.5 },
      { on: 108.5, off: 111.5 },
      { on: 112.5, off: 113.5 },
      { on: 120.5, off: 121.5 },
    ]);
    expect(scheduled.glyphEnds).toEqual([105.5, 113.5, 113.5]);
  });

  it("gives breaks before any element the current time", () => {
    expect(scheduleSymbols(" .", NOW, INITIAL_SYMBOL_STATE, T, LEAD).glyphEnds).toEqual([100]);
  });

  it.each<[string, SymbolState, string, number[], number[], SymbolState]>([
    [
      "a glyph break that closes the previous chunk's glyph",
      { nextTime: 102.5, pending: "none", started: true },
      " .",
      [101.5],
      [104.5],
      { nextTime: 106.5, pending: "none", started: true },
    ],
    [
      "a word break after a glyph break from the previous chunk",
      { nextTime: 104.5, pending: "glyph", started: true },
      "/.",
      [101.5],
      [108.5],
      { nextTime: 110.5, pending: "none", started: true },
    ],
  ])("continues from the state for %s", (_name, state, symbols, glyphEnds, tones, next) => {
    const scheduled = scheduleSymbols(symbols, 101, state, T, LEAD);
    expect(scheduled.glyphEnds).toEqual(glyphEnds);
    expect(starts(scheduled.tones)).toEqual(tones);
    expect(scheduled.state).toEqual(next);
  });

  it("plays a backlog in order after what is already queued", () => {
    const first = scheduleSymbols("-.-", NOW, INITIAL_SYMBOL_STATE, T, LEAD);
    expect(starts(first.tones)).toEqual([100.5, 104.5, 106.5]);
    const second = scheduleSymbols(". ", 101, first.state, T, LEAD);
    expect(second.tones).toEqual([{ on: 110.5, off: 111.5 }]);
    expect(second.glyphEnds).toEqual([111.5]);
  });

  it("starts at now plus the lead again after a silence", () => {
    const first = scheduleSymbols(". ", NOW, INITIAL_SYMBOL_STATE, T, LEAD);
    const later = scheduleSymbols(".", 200, first.state, T, LEAD);
    expect(starts(later.tones)).toEqual([200.5]);
  });
});

describe("shiftTimeline", () => {
  it("moves every span by the start time and leaves the rest alone", () => {
    const timeline: Timeline = {
      elements: [
        { on: 0, off: 0.25 },
        { on: 0.5, off: 1.25 },
      ],
      glyphs: [{ start: 0, end: 1.25, word: 0, index: 0, flat: 0 }],
      duration: 2,
    };
    expect(shiftTimeline(timeline, 10)).toEqual({
      elements: [
        { on: 10, off: 10.25 },
        { on: 10.5, off: 11.25 },
      ],
      glyphs: [{ start: 10, end: 11.25, word: 0, index: 0, flat: 0 }],
      duration: 2,
    });
    expect(timeline.elements[0]).toEqual({ on: 0, off: 0.25 });
  });
});

describe("tonesFrom", () => {
  const timeline: Timeline = {
    elements: [
      { on: 0, off: 1 },
      { on: 2, off: 5 },
      { on: 6, off: 7 },
    ],
    glyphs: [],
    duration: 7,
  };

  it.each<[string, number, ToneSpan[]]>([
    [
      "keeps every tone when the clock is still in the lead",
      9.5,
      [
        { on: 10, off: 11 },
        { on: 12, off: 15 },
        { on: 16, off: 17 },
      ],
    ],
    [
      "keeps a tone that starts at the handover",
      12,
      [
        { on: 12, off: 15 },
        { on: 16, off: 17 },
      ],
    ],
    ["drops a tone already sounding at the handover", 13, [{ on: 16, off: 17 }]],
    ["drops a tone that has ended", 15.5, [{ on: 16, off: 17 }]],
    ["drops everything after the last tone starts", 16.5, []],
  ])("%s", (_name, now, expected) => {
    expect(tonesFrom(timeline, 10, now)).toEqual(expected);
  });
});
