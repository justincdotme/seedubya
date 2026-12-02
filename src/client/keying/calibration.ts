import type { KeyingValues } from "../settings";
import { MAX_DIT_MS, MIN_DIT_MS } from "./adjust";

export type CalibrationResult = { ok: true; values: KeyingValues } | { ok: false };

const DAH_RATIO = 1.6;

function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

export function calibrate(dits: number[], dahs: number[]): CalibrationResult {
  if (dits.length === 0 || dahs.length === 0) return { ok: false };
  const dit = median(dits);
  const dah = median(dahs);
  if (!(dah > DAH_RATIO * dit)) return { ok: false };
  const ditMs = Math.round(Math.min(Math.max(dit, MIN_DIT_MS), MAX_DIT_MS));
  const cutoffMs = Math.round((ditMs + dah) / 2);
  const values: KeyingValues = { ditMs, cutoffMs, letterPauseMs: 3 * ditMs, wordPauseMs: 7 * ditMs };
  // Settings refuse values out of order, so such a run is treated as one to repeat.
  if (cutoffMs <= ditMs || cutoffMs >= values.letterPauseMs) return { ok: false };
  return { ok: true, values };
}
