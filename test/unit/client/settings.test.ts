import { describe, expect, it, vi } from "vitest";
import { DEFAULT_BINDING } from "../../../src/client/keying/binding";
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  createSettingsStore,
  loadSettings,
  type Settings,
  type StorageLike,
} from "../../../src/client/settings";

function memoryStorage(initial: string | null = null): { storage: StorageLike; saved: { value: string | null; writes: number } } {
  const saved = { value: initial, writes: 0 };
  const storage: StorageLike = {
    getItem: (key) => (key === SETTINGS_KEY ? saved.value : null),
    setItem: (key, value) => {
      if (key !== SETTINGS_KEY) return;
      saved.value = value;
      saved.writes += 1;
    },
  };
  return { storage, saved };
}

const THROWING: StorageLike = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

const STORED: Settings = {
  ditMs: 100,
  cutoffMs: 200,
  letterPauseMs: 300,
  wordPauseMs: 700,
  charWpm: 25,
  overallWpm: 15,
  toneHz: 700,
  keyBinding: { code: "KeyK", ctrl: false, alt: true, shift: false, meta: false },
  muteOwn: true,
  muteIncoming: true,
  livePreview: false,
  keyingManual: true,
  deviceNickname: "Phone",
  rxTape: false,
  rxCode: false,
  rxText: true,
  msgTape: false,
  showCode: false,
  showText: false,
  composeMode: "cw",
  liveMode: "text",
};

function loadFrom(stored: Record<string, unknown>): Settings {
  return loadSettings(memoryStorage(JSON.stringify(stored)).storage);
}

describe("loadSettings", () => {
  it("uses the defaults when nothing is stored", () => {
    expect(loadSettings(null)).toEqual({
      charWpm: 20,
      overallWpm: 10,
      toneHz: 600,
      keyBinding: { code: "Space", ctrl: true, alt: false, shift: false, meta: false },
      muteOwn: false,
      muteIncoming: false,
      livePreview: true,
      ditMs: 150,
      cutoffMs: 300,
      letterPauseMs: 450,
      wordPauseMs: 1050,
      keyingManual: false,
      deviceNickname: "",
      rxTape: true,
      rxCode: true,
      rxText: false,
      msgTape: true,
      showCode: true,
      showText: true,
      composeMode: "text",
      liveMode: "cw",
    });
  });

  it.each<[string, StorageLike | null]>([
    ["no storage", null],
    ["nothing stored", memoryStorage(null).storage],
    ["storage that throws", THROWING],
    ["invalid JSON", memoryStorage("{not json").storage],
    ["JSON that is an array", memoryStorage("[1,2]").storage],
    ["JSON null", memoryStorage("null").storage],
  ])("falls back to the defaults with %s", (_name, storage) => {
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
  });

  it("loads a valid stored object unchanged", () => {
    expect(loadFrom(STORED)).toEqual(STORED);
  });

  it.each<[string, Record<string, unknown>, Partial<Settings>]>([
    ["a character speed above 40", { charWpm: 41 }, { charWpm: 20 }],
    ["a character speed that is not whole", { charWpm: 20.5 }, { charWpm: 20 }],
    ["a character speed stored as text", { charWpm: "25" }, { charWpm: 20 }],
    ["an overall speed above the character speed", { overallWpm: 30 }, { overallWpm: 10 }],
    ["a tone below 300", { toneHz: 299 }, { toneHz: 600 }],
    ["a binding with no key", { keyBinding: { code: "", ctrl: true, alt: false, shift: false, meta: false } }, { keyBinding: DEFAULT_BINDING }],
    ["a binding missing its modifiers", { keyBinding: { code: "KeyK" } }, { keyBinding: DEFAULT_BINDING }],
    ["a switch that is not a boolean", { muteOwn: "yes" }, { muteOwn: false }],
    ["a nickname with a symbol", { deviceNickname: "Phone!" }, { deviceNickname: "" }],
    ["a nickname over 16 characters", { deviceNickname: "A".repeat(17) }, { deviceNickname: "" }],
    ["an unknown input mode", { composeMode: "morse" }, { composeMode: "text" }],
    ["a dit above 600", { ditMs: 601 }, { ditMs: 150 }],
    ["a word pause above 20000", { wordPauseMs: 20_001 }, { wordPauseMs: 1050 }],
  ])("replaces %s with its default and keeps the rest", (_name, override, expected) => {
    expect(loadFrom({ ...STORED, ...override })).toEqual({ ...STORED, ...expected });
  });

  it("lowers the default overall speed to a stored character speed below it", () => {
    const loaded = loadFrom({ ...STORED, charWpm: 8, overallWpm: 15 });
    expect(loaded.charWpm).toBe(8);
    expect(loaded.overallWpm).toBe(8);
  });

  it("falls back to all four default keying values when the stored ones are out of order", () => {
    const loaded = loadFrom({ ...STORED, cutoffMs: 90 });
    expect(loaded).toEqual({ ...STORED, ditMs: 150, cutoffMs: 300, letterPauseMs: 450, wordPauseMs: 1050 });
  });
});

describe("SettingsStore.set", () => {
  it.each<[string, Partial<Settings>, keyof Settings]>([
    ["a character speed below 5", { charWpm: 4 }, "charWpm"],
    ["a character speed above 40", { charWpm: 41 }, "charWpm"],
    ["a character speed that is not whole", { charWpm: 20.5 }, "charWpm"],
    ["an overall speed above the character speed", { overallWpm: 21 }, "overallWpm"],
    ["an overall speed above a new character speed", { charWpm: 8, overallWpm: 9 }, "overallWpm"],
    ["a tone above 1000", { toneHz: 1001 }, "toneHz"],
    ["a tone that is not a number", { toneHz: Number.NaN }, "toneHz"],
    ["a dit below 30", { ditMs: 29 }, "ditMs"],
    ["a cutoff above 5000", { cutoffMs: 5001 }, "cutoffMs"],
    ["a letter pause above 10000", { letterPauseMs: 10_001 }, "letterPauseMs"],
    ["a word pause above 20000", { wordPauseMs: 20_001 }, "wordPauseMs"],
    ["a cutoff not above the dit", { cutoffMs: 150 }, "cutoffMs"],
    ["a dit not below the cutoff", { ditMs: 300 }, "ditMs"],
    ["a letter pause not above the cutoff", { letterPauseMs: 300 }, "letterPauseMs"],
    ["a word pause not above the letter pause", { wordPauseMs: 450 }, "wordPauseMs"],
    ["a nickname with an underscore", { deviceNickname: "Phone_1" }, "deviceNickname"],
    ["a binding with no key", { keyBinding: { ...DEFAULT_BINDING, code: "" } }, "keyBinding"],
  ])("refuses %s and names the field", (_name, patch, field) => {
    const { storage, saved } = memoryStorage();
    const store = createSettingsStore(storage);
    expect(store.set(patch)).toEqual({ ok: false, field });
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(saved.writes).toBe(0);
  });

  it.each<[number, number]>([
    [8, 8],
    [15, 10],
  ])("sets the character speed to %i and leaves the overall speed at %i", (charWpm, overallWpm) => {
    const store = createSettingsStore(null);
    expect(store.set({ charWpm })).toEqual({ ok: true });
    expect(store.get().overallWpm).toBe(overallWpm);
  });

  it.each<[string, Partial<Settings>, boolean]>([
    ["editing a keying value", { cutoffMs: 400 }, true],
    ["a keying patch that says automatic", { ditMs: 100, cutoffMs: 200, letterPauseMs: 300, wordPauseMs: 700, keyingManual: false }, false],
    ["editing something else", { toneHz: 700 }, false],
  ])("sets keyingManual for %s", (_name, patch, manual) => {
    const store = createSettingsStore(null);
    expect(store.set(patch)).toEqual({ ok: true });
    expect(store.get().keyingManual).toBe(manual);
  });

  it("returns to automatic when the box is unchecked and keeps the edited value", () => {
    const store = createSettingsStore(null);
    store.set({ cutoffMs: 400 });
    expect(store.set({ keyingManual: false })).toEqual({ ok: true });
    expect(store.get().keyingManual).toBe(false);
    expect(store.get().cutoffMs).toBe(400);
  });

  it.each<[string, string]>([
    ["  Phone 2  ", "Phone 2"],
    ["   ", ""],
    ["", ""],
  ])("stores the nickname %j as %j", (input, expected) => {
    const store = createSettingsStore(null);
    expect(store.set({ deviceNickname: input })).toEqual({ ok: true });
    expect(store.get().deviceNickname).toBe(expected);
  });

  it("calls subscribers on a change and not on a refusal or after unsubscribing", () => {
    const store = createSettingsStore(null);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.set({ toneHz: 700 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ toneHz: 700 }));
    store.set({ toneHz: 5 });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.set({ toneHz: 800 });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps a change in memory when the write fails", () => {
    const store = createSettingsStore(THROWING);
    expect(store.set({ toneHz: 700 })).toEqual({ ok: true });
    expect(store.get().toneHz).toBe(700);
  });

  it("hands out a key binding that a caller cannot use to change the defaults or the store", () => {
    const store = createSettingsStore(null);
    const listener = vi.fn();
    store.subscribe(listener);
    store.get().keyBinding.code = "KeyX";
    store.set({ toneHz: 700 });
    (listener.mock.calls[0]?.[0] as Settings).keyBinding.code = "KeyY";
    loadSettings(null).keyBinding.code = "KeyZ";
    expect(DEFAULT_SETTINGS.keyBinding).toEqual({ code: "Space", ctrl: true, alt: false, shift: false, meta: false });
    expect(DEFAULT_BINDING.code).toBe("Space");
    expect(store.get().keyBinding.code).toBe("Space");
    expect(loadSettings(null).keyBinding.code).toBe("Space");
  });

  it("writes a value that loads back the same", () => {
    const { storage } = memoryStorage();
    const store = createSettingsStore(storage);
    store.set({ toneHz: 700, deviceNickname: "Phone", composeMode: "cw" });
    expect(loadSettings(storage)).toEqual(store.get());
  });
});
