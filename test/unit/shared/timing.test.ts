import { describe, expect, it } from "vitest";
import { parseText } from "../../../src/shared/morse";
import type { Words } from "../../../src/shared/morse";
import { buildTimeline, timing } from "../../../src/shared/timing";
import type { Timeline, Timing } from "../../../src/shared/timing";

function round(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function roundTiming(values: Timing): Timing {
  return {
    unit: round(values.unit, 4),
    dit: round(values.dit, 4),
    dah: round(values.dah, 4),
    elementGap: round(values.elementGap, 4),
    glyphGap: round(values.glyphGap, 4),
    wordGap: round(values.wordGap, 4),
  };
}

function roundTimeline(timeline: Timeline): Timeline {
  return {
    elements: timeline.elements.map(({ on, off }) => ({ on: round(on, 6), off: round(off, 6) })),
    glyphs: timeline.glyphs.map((span) => ({ ...span, start: round(span.start, 6), end: round(span.end, 6) })),
    duration: round(timeline.duration, 6),
  };
}

const twelve = { charWpm: 12, overallWpm: 12 };

describe("timing", () => {
  it.each([
    {
      name: "standard 20/20",
      speeds: { charWpm: 20, overallWpm: 20 },
      expected: { unit: 0.06, dit: 0.06, dah: 0.18, elementGap: 0.06, glyphGap: 0.18, wordGap: 0.42 },
    },
    {
      name: "standard 12/12",
      speeds: twelve,
      expected: { unit: 0.1, dit: 0.1, dah: 0.3, elementGap: 0.1, glyphGap: 0.3, wordGap: 0.7 },
    },
    {
      name: "Farnsworth 20/10, the PARIS check values",
      speeds: { charWpm: 20, overallWpm: 10 },
      expected: { unit: 0.06, dit: 0.06, dah: 0.18, elementGap: 0.06, glyphGap: 0.6537, wordGap: 1.5253 },
    },
    {
      name: "Farnsworth 15/5",
      speeds: { charWpm: 15, overallWpm: 5 },
      expected: { unit: 0.08, dit: 0.08, dah: 0.24, elementGap: 0.08, glyphGap: 1.5032, wordGap: 3.5074 },
    },
    {
      name: "overall above character speed clamps to standard 20/20",
      speeds: { charWpm: 20, overallWpm: 30 },
      expected: { unit: 0.06, dit: 0.06, dah: 0.18, elementGap: 0.06, glyphGap: 0.18, wordGap: 0.42 },
    },
  ])("gives $name", ({ speeds, expected }) => {
    expect(roundTiming(timing(speeds))).toEqual(expected);
  });
});

describe("buildTimeline", () => {
  it.each([
    { name: "PARIS at 20/10 lasts 6.0 seconds", speeds: { charWpm: 20, overallWpm: 10 }, seconds: 6 },
    { name: "PARIS at 20/20 lasts 50 units, 3.0 seconds", speeds: { charWpm: 20, overallWpm: 20 }, seconds: 3 },
  ])("$name with its trailing word gap", ({ speeds, seconds }) => {
    const duration = buildTimeline(parseText("PARIS").words, speeds).duration + timing(speeds).wordGap;
    expect(duration).toBeCloseTo(seconds, 9);
  });

  it("places every element and glyph of a short message", () => {
    expect(roundTimeline(buildTimeline(parseText("EN T").words, twelve))).toEqual({
      elements: [
        { on: 0, off: 0.1 },
        { on: 0.4, off: 0.7 },
        { on: 0.8, off: 0.9 },
        { on: 1.6, off: 1.9 },
      ],
      glyphs: [
        { start: 0, end: 0.1, word: 0, index: 0, flat: 0 },
        { start: 0.4, end: 0.9, word: 0, index: 1, flat: 1 },
        { start: 1.6, end: 1.9, word: 1, index: 0, flat: 2 },
      ],
      duration: 1.9,
    });
  });

  it.each([
    { name: "a prosign plays as one glyph with no glyph gaps", input: "<SK>", glyphs: 1, duration: 1.5 },
    { name: "the same letters as two glyphs take longer", input: "SK", glyphs: 2, duration: 1.7 },
  ])("$name", ({ input, glyphs, duration }) => {
    const timeline = buildTimeline(parseText(input).words, twelve);
    expect(timeline.glyphs).toHaveLength(glyphs);
    expect(timeline.elements).toHaveLength(6);
    expect(round(timeline.duration, 6)).toBe(duration);
  });

  it("separates the words around an empty word with one word gap", () => {
    const words: Words = [[{ code: ".", text: "E" }], [], [{ code: ".", text: "E" }]];
    expect(roundTimeline(buildTimeline(words, twelve))).toEqual({
      elements: [
        { on: 0, off: 0.1 },
        { on: 0.8, off: 0.9 },
      ],
      glyphs: [
        { start: 0, end: 0.1, word: 0, index: 0, flat: 0 },
        { start: 0.8, end: 0.9, word: 2, index: 0, flat: 1 },
      ],
      duration: 0.9,
    });
  });

  it("is empty for no words", () => {
    expect(buildTimeline([], twelve)).toEqual({ elements: [], glyphs: [], duration: 0 });
  });
});
