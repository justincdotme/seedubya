import type { KeyBinding } from "../keying/binding";
import { calibrate } from "../keying/calibration";
import type { KeyingValues } from "../settings";

export type KeyingKey = keyof KeyingValues;
export type KeyingEdit = { ok: true; values: KeyingValues } | { ok: false; message: string };

// Spec 12.4 and 14: refuse an out-of-order or out-of-range value where it is entered, never replace it silently.
export function keyingEdit(current: KeyingValues, key: KeyingKey, raw: string): KeyingEdit {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return { ok: false, message: "Whole milliseconds only." };
  const next: KeyingValues = { ...current, [key]: Number(trimmed) };
  if (next.ditMs < 30 || next.ditMs > 600) return { ok: false, message: "Dit is 30 to 600 ms." };
  if (next.cutoffMs > 5000 || next.letterPauseMs > 10000 || next.wordPauseMs > 20000) {
    return { ok: false, message: "Too large. Cutoff goes up to 5000, letter up to 10000, word up to 20000 ms." };
  }
  if (!(next.ditMs < next.cutoffMs && next.cutoffMs < next.letterPauseMs && next.letterPauseMs < next.wordPauseMs)) {
    return { ok: false, message: "Each value must be larger than the one before it." };
  }
  return { ok: true, values: next };
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.round(v)));

// Both speeds go into one patch, so the store never sees overall above character and never falls back to a default (spec 4.5).
export function speedPatch(
  current: { charWpm: number; overallWpm: number },
  field: "charWpm" | "overallWpm",
  value: number,
): { charWpm: number; overallWpm: number } {
  if (field === "charWpm") {
    const charWpm = clamp(value, 5, 40);
    return { charWpm, overallWpm: Math.min(current.overallWpm, charWpm) };
  }
  return { charWpm: current.charWpm, overallWpm: clamp(value, 5, current.charWpm) };
}

export type Capture = { kind: "binding"; binding: KeyBinding } | { kind: "cancel" } | { kind: "wait" };

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta"]);

export function captureBinding(e: { key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }): Capture {
  if (MODIFIER_KEYS.has(e.key)) return { kind: "wait" };
  if (e.key === "Escape") return { kind: "cancel" };
  return { kind: "binding", binding: { code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey } };
}

export const CALIBRATION_PRESSES = 10;

export type CalibrationState = { step: "dits" | "dahs" | "result" | "fail"; dits: number[]; dahs: number[]; values: KeyingValues | null };

export function startCalibration(): CalibrationState {
  return { step: "dits", dits: [], dahs: [], values: null };
}

export function recordPress(state: CalibrationState, ms: number): CalibrationState {
  if (state.step === "dits") {
    const dits = [...state.dits, ms];
    return { ...state, dits, step: dits.length >= CALIBRATION_PRESSES ? "dahs" : "dits" };
  }
  if (state.step === "dahs") {
    const dahs = [...state.dahs, ms];
    if (dahs.length < CALIBRATION_PRESSES) return { ...state, dahs };
    const result = calibrate(state.dits, dahs);
    return result.ok ? { ...state, dahs, step: "result", values: result.values } : { ...state, dahs, step: "fail" };
  }
  return state;
}
