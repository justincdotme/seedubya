import { describe, expect, it } from "vitest";
import { calibrate, type CalibrationResult } from "../../../src/client/keying/calibration";

describe("calibrate", () => {
  it.each<[string, number[], number[], CalibrationResult]>([
    [
      "ten of each, using the medians",
      [90, 95, 100, 100, 100, 105, 110, 100, 98, 102],
      [300, 310, 290, 305, 295, 300, 320, 280, 300, 300],
      { ok: true, values: { ditMs: 100, cutoffMs: 200, letterPauseMs: 300, wordPauseMs: 700 } },
    ],
    [
      "an odd number of samples",
      [120, 80, 100],
      [330, 290, 310],
      { ok: true, values: { ditMs: 100, cutoffMs: 205, letterPauseMs: 300, wordPauseMs: 700 } },
    ],
    [
      "a fast dit clamped to 30 before the cutoff is worked out",
      [20, 20, 20],
      [100, 100, 100],
      { ok: true, values: { ditMs: 30, cutoffMs: 65, letterPauseMs: 90, wordPauseMs: 210 } },
    ],
    [
      "a slow dit clamped to 600 before the cutoff is worked out",
      [700, 700, 700],
      [2400, 2400, 2400],
      { ok: true, values: { ditMs: 600, cutoffMs: 1500, letterPauseMs: 1800, wordPauseMs: 4200 } },
    ],
    [
      "a dah just over 1.6 times the dit, cutoff rounded",
      [100],
      [161],
      { ok: true, values: { ditMs: 100, cutoffMs: 131, letterPauseMs: 300, wordPauseMs: 700 } },
    ],
    ["a dah exactly 1.6 times the dit", [100], [160], { ok: false }],
    ["dahs shorter than dits", [300, 300], [100, 100], { ok: false }],
    ["a cutoff that would reach the letter pause", [100], [600], { ok: false }],
    ["a cutoff that would fall below the clamped dit", [10], [20], { ok: false }],
    ["no dits", [], [300], { ok: false }],
    ["no dahs", [100], [], { ok: false }],
  ])("%s", (_name, dits, dahs, expected) => {
    expect(calibrate(dits, dahs)).toEqual(expected);
  });
});
