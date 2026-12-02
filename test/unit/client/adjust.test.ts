import { describe, expect, it } from "vitest";
import { adjust, createAutoAdjust, seedAverages, type Averages } from "../../../src/client/keying/adjust";
import { createSettingsStore, keyingValues, type KeyingValues } from "../../../src/client/settings";

const DEFAULTS: KeyingValues = { ditMs: 150, cutoffMs: 300, letterPauseMs: 450, wordPauseMs: 1050 };

describe("seedAverages", () => {
  it.each<[KeyingValues, Averages]>([
    [DEFAULTS, { dit: 150, dah: 450 }],
    [{ ditMs: 200, cutoffMs: 320, letterPauseMs: 600, wordPauseMs: 1400 }, { dit: 200, dah: 440 }],
  ])("puts the cutoff of %j midway between the averages", (values, averages) => {
    expect(seedAverages(values)).toEqual(averages);
  });
});

describe("adjust", () => {
  it.each<[string, KeyingValues, Averages, number, "." | "-", KeyingValues, Averages]>([
    [
      "a short dit moves both values a quarter of the way",
      DEFAULTS, { dit: 150, dah: 450 }, 100, ".",
      { ditMs: 138, cutoffMs: 294, letterPauseMs: 414, wordPauseMs: 966 }, { dit: 137.5, dah: 450 },
    ],
    [
      "a very long dit moves ditMs by at most 20 percent",
      DEFAULTS, { dit: 150, dah: 450 }, 600, ".",
      { ditMs: 180, cutoffMs: 356, letterPauseMs: 540, wordPauseMs: 1260 }, { dit: 262.5, dah: 450 },
    ],
    [
      "a long dah moves only the cutoff",
      DEFAULTS, { dit: 150, dah: 450 }, 900, "-",
      { ditMs: 150, cutoffMs: 356, letterPauseMs: 450, wordPauseMs: 1050 }, { dit: 150, dah: 562.5 },
    ],
    [
      "a very long dah moves the cutoff by at most 20 percent",
      DEFAULTS, { dit: 150, dah: 450 }, 3000, "-",
      { ditMs: 150, cutoffMs: 360, letterPauseMs: 450, wordPauseMs: 1050 }, { dit: 150, dah: 1087.5 },
    ],
    [
      "the cutoff holds while dahs are not 1.5 times dits",
      { ditMs: 200, cutoffMs: 320, letterPauseMs: 600, wordPauseMs: 1400 }, { dit: 200, dah: 280 }, 200, ".",
      { ditMs: 200, cutoffMs: 320, letterPauseMs: 600, wordPauseMs: 1400 }, { dit: 200, dah: 280 },
    ],
    [
      "the cutoff is raised to 1.5 times ditMs",
      { ditMs: 200, cutoffMs: 310, letterPauseMs: 600, wordPauseMs: 1400 }, { dit: 200, dah: 290 }, 260, ".",
      { ditMs: 215, cutoffMs: 323, letterPauseMs: 645, wordPauseMs: 1505 }, { dit: 215, dah: 290 },
    ],
    [
      "ditMs stops at 30",
      { ditMs: 32, cutoffMs: 64, letterPauseMs: 96, wordPauseMs: 224 }, { dit: 32, dah: 96 }, 10, ".",
      { ditMs: 30, cutoffMs: 61, letterPauseMs: 90, wordPauseMs: 210 }, { dit: 26.5, dah: 96 },
    ],
    [
      "ditMs stops at 600",
      { ditMs: 590, cutoffMs: 1180, letterPauseMs: 1770, wordPauseMs: 4130 }, { dit: 590, dah: 1770 }, 1000, ".",
      { ditMs: 600, cutoffMs: 1231, letterPauseMs: 1800, wordPauseMs: 4200 }, { dit: 692.5, dah: 1770 },
    ],
    [
      "the cutoff stays below the letter pause",
      { ditMs: 100, cutoffMs: 290, letterPauseMs: 300, wordPauseMs: 700 }, { dit: 100, dah: 900 }, 900, "-",
      { ditMs: 100, cutoffMs: 299, letterPauseMs: 300, wordPauseMs: 700 }, { dit: 100, dah: 900 },
    ],
  ])("%s", (_name, values, averages, pressMs, symbol, expectedValues, expectedAverages) => {
    expect(adjust(values, averages, pressMs, symbol)).toEqual({ values: expectedValues, averages: expectedAverages });
  });
});

describe("createAutoAdjust", () => {
  function setup() {
    let clock = 0;
    const store = createSettingsStore(null);
    const auto = createAutoAdjust(store, () => clock);
    return { store, auto, at: (ms: number) => { clock = ms; } };
  }

  it("saves the first press at once and holds later ones for two seconds", () => {
    const { store, auto, at } = setup();
    auto.press(100, ".");
    expect(keyingValues(store.get())).toEqual({ ditMs: 138, cutoffMs: 294, letterPauseMs: 414, wordPauseMs: 966 });
    at(1000);
    auto.press(100, ".");
    expect(store.get().ditMs).toBe(138);
    expect(auto.values()).toEqual({ ditMs: 128, cutoffMs: 289, letterPauseMs: 384, wordPauseMs: 896 });
    auto.flush();
    expect(keyingValues(store.get())).toEqual({ ditMs: 128, cutoffMs: 289, letterPauseMs: 384, wordPauseMs: 896 });
    expect(store.get().keyingManual).toBe(false);
  });

  it("saves again once two seconds have passed", () => {
    const { store, auto, at } = setup();
    auto.press(100, ".");
    at(2000);
    auto.press(100, ".");
    expect(store.get().ditMs).toBe(128);
  });

  it("changes nothing under manual override", () => {
    const { store, auto } = setup();
    store.set({ ditMs: 200 });
    auto.press(100, ".");
    expect(keyingValues(store.get())).toEqual({ ditMs: 200, cutoffMs: 300, letterPauseMs: 450, wordPauseMs: 1050 });
    expect(auto.values()).toEqual({ ditMs: 200, cutoffMs: 300, letterPauseMs: 450, wordPauseMs: 1050 });
  });

  it("restarts the averages from values changed outside it", () => {
    const { store, auto, at } = setup();
    auto.press(100, ".");
    store.set({ ditMs: 200, cutoffMs: 300, letterPauseMs: 600, wordPauseMs: 1400, keyingManual: false });
    at(5000);
    auto.press(200, ".");
    expect(keyingValues(store.get())).toEqual({ ditMs: 200, cutoffMs: 300, letterPauseMs: 600, wordPauseMs: 1400 });
  });

  it("keeps a manual edit made while a save is held", () => {
    const { store, auto, at } = setup();
    auto.press(100, ".");
    at(1000);
    auto.press(100, ".");
    store.set({ ditMs: 200 });
    expect(auto.values()).toEqual(keyingValues(store.get()));
    auto.flush();
    expect(store.get().ditMs).toBe(200);
    expect(store.get().keyingManual).toBe(true);
  });

  it("uses calibrated values set while a save is held", () => {
    const calibrated = { ditMs: 200, cutoffMs: 300, letterPauseMs: 600, wordPauseMs: 1400 };
    const { store, auto, at } = setup();
    auto.press(100, ".");
    at(1000);
    auto.press(100, ".");
    store.set({ ...calibrated, keyingManual: false });
    expect(auto.values()).toEqual(calibrated);
    at(5000);
    auto.press(200, ".");
    expect(keyingValues(store.get())).toEqual(calibrated);
  });
});
