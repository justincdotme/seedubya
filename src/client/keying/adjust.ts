import { keyingValues, type KeyingValues, type SettingsStore } from "../settings";

export type Averages = { dit: number; dah: number };

export const MIN_DIT_MS = 30;
export const MAX_DIT_MS = 600;

const RATE = 0.25;
const MAX_STEP = 0.2;
const SPREAD = 1.5;
const SAVE_INTERVAL_MS = 2000;

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

function stepToward(current: number, target: number): number {
  const limit = current * MAX_STEP;
  return current + clamp(target - current, -limit, limit);
}

export function seedAverages(values: KeyingValues): Averages {
  return { dit: values.ditMs, dah: 2 * values.cutoffMs - values.ditMs };
}

export function adjust(
  values: KeyingValues,
  averages: Averages,
  pressMs: number,
  symbol: "." | "-",
): { values: KeyingValues; averages: Averages } {
  const next: Averages =
    symbol === "."
      ? { dit: averages.dit + RATE * (pressMs - averages.dit), dah: averages.dah }
      : { dit: averages.dit, dah: averages.dah + RATE * (pressMs - averages.dah) };
  const ditMs = Math.round(clamp(stepToward(values.ditMs, next.dit), MIN_DIT_MS, MAX_DIT_MS));
  const cutoff = next.dah > SPREAD * next.dit ? stepToward(values.cutoffMs, (next.dit + next.dah) / 2) : values.cutoffMs;
  // The upper cap keeps the order settings require, so a saved result is never refused.
  const cutoffMs = Math.min(Math.max(Math.round(cutoff), Math.ceil(SPREAD * ditMs)), 3 * ditMs - 1);
  return {
    values: { ditMs, cutoffMs, letterPauseMs: 3 * ditMs, wordPauseMs: 7 * ditMs },
    averages: next,
  };
}

export type AutoAdjust = {
  values(): KeyingValues;
  press(durationMs: number, symbol: "." | "-"): void;
  flush(): void;
};

function sameValues(a: KeyingValues, b: KeyingValues): boolean {
  return a.ditMs === b.ditMs && a.cutoffMs === b.cutoffMs && a.letterPauseMs === b.letterPauseMs && a.wordPauseMs === b.wordPauseMs;
}

export function createAutoAdjust(store: SettingsStore, now: () => number): AutoAdjust {
  let averages: Averages | null = null;
  let basis: KeyingValues | null = null;
  // `from` is what the store held when the unsaved values were worked out.
  let pending: { values: KeyingValues; from: KeyingValues } | null = null;
  let savedAt = Number.NEGATIVE_INFINITY;

  // A manual edit or calibration made while a save is held wins over the unsaved values.
  function held(): KeyingValues | null {
    const settings = store.get();
    if (pending && (settings.keyingManual || !sameValues(pending.from, keyingValues(settings)))) pending = null;
    return pending?.values ?? null;
  }

  const values = (): KeyingValues => held() ?? keyingValues(store.get());

  function flush(): void {
    const unsaved = held();
    if (!unsaved) return;
    store.set({ ...unsaved, keyingManual: false });
    pending = null;
    savedAt = now();
  }

  return {
    values,
    flush,
    press(durationMs, symbol) {
      if (store.get().keyingManual) {
        pending = null;
        return;
      }
      const current = values();
      // Values that changed outside this loop (calibration, an unchecked override) restart the averages.
      if (!averages || !basis || !sameValues(basis, current)) averages = seedAverages(current);
      const next = adjust(current, averages, durationMs, symbol);
      averages = next.averages;
      basis = next.values;
      pending = { values: next.values, from: keyingValues(store.get()) };
      if (now() - savedAt >= SAVE_INTERVAL_MS) flush();
    },
  };
}
