import { describe, expect, it } from "vitest";
import {
  CALIBRATION_PRESSES, captureBinding, keyingEdit, recordPress, speedPatch, startCalibration,
} from "../../../src/client/views/settings-model";

const values = { ditMs: 150, cutoffMs: 300, letterPauseMs: 450, wordPauseMs: 1050 };

describe("keyingEdit", () => {
  it.each([
    { name: "a valid edit keeps the order", key: "cutoffMs", raw: "320", ok: true },
    { name: "cutoff at or below the dit is refused", key: "cutoffMs", raw: "150", ok: false },
    { name: "letter pause below the cutoff is refused", key: "letterPauseMs", raw: "299", ok: false },
    { name: "dit below 30 is refused", key: "ditMs", raw: "29", ok: false },
    { name: "dit above 600 is refused", key: "ditMs", raw: "601", ok: false },
    { name: "word pause above 20000 is refused", key: "wordPauseMs", raw: "20001", ok: false },
    { name: "fractions are refused, not rounded", key: "ditMs", raw: "150.5", ok: false },
    { name: "an empty field is refused", key: "ditMs", raw: "", ok: false },
  ] as const)("$name", ({ key, raw, ok }) => {
    expect(keyingEdit(values, key, raw).ok).toBe(ok);
  });

  const wide = { ditMs: 150, cutoffMs: 300, letterPauseMs: 6000, wordPauseMs: 15000 };
  it.each([
    { name: "cutoff at 5000 is accepted", key: "cutoffMs", raw: "5000", ok: true },
    { name: "cutoff above 5000 is refused", key: "cutoffMs", raw: "5001", ok: false },
    { name: "letter pause at 10000 is accepted", key: "letterPauseMs", raw: "10000", ok: true },
    { name: "letter pause above 10000 is refused", key: "letterPauseMs", raw: "10001", ok: false },
  ] as const)("$name while the order still holds", ({ key, raw, ok }) => {
    expect(keyingEdit(wide, key, raw).ok).toBe(ok);
  });

  it("returns the whole set with the edited value", () => {
    expect(keyingEdit(values, "wordPauseMs", " 1200 ")).toEqual({ ok: true, values: { ...values, wordPauseMs: 1200 } });
  });
});

describe("speedPatch", () => {
  it.each([
    { name: "lowering character speed below overall lowers overall to match, not to a default", field: "charWpm", value: 8, want: { charWpm: 8, overallWpm: 8 } },
    { name: "raising character speed leaves overall alone", field: "charWpm", value: 25, want: { charWpm: 25, overallWpm: 10 } },
    { name: "overall cannot pass character speed", field: "overallWpm", value: 30, want: { charWpm: 20, overallWpm: 20 } },
    { name: "overall below character speed is kept", field: "overallWpm", value: 12, want: { charWpm: 20, overallWpm: 12 } },
  ] as const)("$name", ({ field, value, want }) => {
    expect(speedPatch({ charWpm: 20, overallWpm: 10 }, field, value)).toEqual(want);
  });
});

describe("captureBinding", () => {
  const ev = (key: string, code: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) =>
    ({ key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });
  it.each([
    { name: "a modifier alone keeps waiting for the main key", e: ev("Control", "ControlLeft", { ctrlKey: true }), want: { kind: "wait" } },
    { name: "Escape cancels", e: ev("Escape", "Escape"), want: { kind: "cancel" } },
    { name: "main key with its modifiers", e: ev("k", "KeyK", { altKey: true }), want: { kind: "binding", binding: { code: "KeyK", ctrl: false, alt: true, shift: false, meta: false } } },
  ])("$name", ({ e, want }) => {
    expect(captureBinding(e)).toEqual(want);
  });
});

describe("recordPress", () => {
  const run = (dits: number[], dahs: number[]) => [...dits, ...dahs].reduce(recordPress, startCalibration());
  const tens = (ms: number): number[] => Array.from({ length: CALIBRATION_PRESSES }, () => ms);

  it.each([
    { name: "after ten dits it asks for dahs", dits: tens(100), dahs: [], step: "dahs" },
    { name: "clearly longer dahs give a result", dits: tens(100), dahs: tens(300), step: "result" },
    { name: "dahs not clearly longer ask to repeat", dits: tens(100), dahs: tens(120), step: "fail" },
  ])("$name", ({ dits, dahs, step }) => {
    expect(run(dits, dahs).step).toBe(step);
  });

  it("ignores presses once the result is in", () => {
    const done = run(tens(100), tens(300));
    expect(recordPress(done, 999)).toBe(done);
  });
});
