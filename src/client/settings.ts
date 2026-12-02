import { parseNickname } from "../shared/validation";
import { DEFAULT_BINDING, type KeyBinding } from "./keying/binding";

export type InputMode = "cw" | "text";
export type KeyingValues = { ditMs: number; cutoffMs: number; letterPauseMs: number; wordPauseMs: number };
export type Settings = KeyingValues & {
  charWpm: number;
  overallWpm: number;
  toneHz: number;
  keyBinding: KeyBinding;
  muteOwn: boolean;
  muteIncoming: boolean;
  livePreview: boolean;
  keyingManual: boolean;
  deviceNickname: string;
  rxTape: boolean;
  rxCode: boolean;
  rxText: boolean;
  msgTape: boolean;
  showCode: boolean;
  showText: boolean;
  composeMode: InputMode;
  liveMode: InputMode;
};

export const SETTINGS_KEY = "seedubya.settings.v1";

export const DEFAULT_SETTINGS: Settings = {
  charWpm: 20,
  overallWpm: 10,
  toneHz: 600,
  keyBinding: DEFAULT_BINDING,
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
};

export type StorageLike = { getItem(key: string): string | null; setItem(key: string, value: string): void };
export type SetResult = { ok: true } | { ok: false; field: keyof Settings };
export type SettingsStore = {
  get(): Settings;
  set(patch: Partial<Settings>): SetResult;
  subscribe(listener: (settings: Settings) => void): () => void;
};

type Parser<T> = (value: unknown, settings: Settings) => T | undefined;

const whole =
  (min: number, max: number): Parser<number> =>
  (value) =>
    typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : undefined;

const flag: Parser<boolean> = (value) => (typeof value === "boolean" ? value : undefined);

const inputMode: Parser<InputMode> = (value) => (value === "cw" || value === "text" ? value : undefined);

const binding: Parser<KeyBinding> = (value) => {
  if (typeof value !== "object" || value === null) return undefined;
  const { code, ctrl, alt, shift, meta } = value as Record<string, unknown>;
  if (typeof code !== "string" || code === "") return undefined;
  if (typeof ctrl !== "boolean" || typeof alt !== "boolean") return undefined;
  if (typeof shift !== "boolean" || typeof meta !== "boolean") return undefined;
  return { code, ctrl, alt, shift, meta };
};

const nickname: Parser<string> = (value) => {
  if (typeof value !== "string") return undefined;
  const parsed = parseNickname(value);
  return parsed.ok ? (parsed.value ?? "") : undefined;
};

// Key order is the processing order: overallWpm is checked against the charWpm already in place.
const PARSERS: { [K in keyof Settings]: Parser<Settings[K]> } = {
  charWpm: whole(5, 40),
  overallWpm: (value, settings) => whole(5, settings.charWpm)(value, settings),
  toneHz: whole(300, 1000),
  keyBinding: binding,
  muteOwn: flag,
  muteIncoming: flag,
  livePreview: flag,
  ditMs: whole(30, 600),
  cutoffMs: whole(1, 5000),
  letterPauseMs: whole(1, 10_000),
  wordPauseMs: whole(1, 20_000),
  keyingManual: flag,
  deviceNickname: nickname,
  rxTape: flag,
  rxCode: flag,
  rxText: flag,
  msgTape: flag,
  showCode: flag,
  showText: flag,
  composeMode: inputMode,
  liveMode: inputMode,
};

const FIELDS = Object.keys(PARSERS) as (keyof Settings)[];
const KEYING_FIELDS = ["ditMs", "cutoffMs", "letterPauseMs", "wordPauseMs"] as const;
const ORDER = [
  ["ditMs", "cutoffMs"],
  ["cutoffMs", "letterPauseMs"],
  ["letterPauseMs", "wordPauseMs"],
] as const;

export function keyingValues(values: KeyingValues): KeyingValues {
  return {
    ditMs: values.ditMs,
    cutoffMs: values.cutoffMs,
    letterPauseMs: values.letterPauseMs,
    wordPauseMs: values.wordPauseMs,
  };
}

// Each copy gets its own binding, so a caller that edits one cannot reach the defaults or the store.
function copySettings(settings: Settings): Settings {
  return { ...settings, keyBinding: { ...settings.keyBinding } };
}

function assign<K extends keyof Settings>(settings: Settings, key: K, value: unknown): boolean {
  const parsed = PARSERS[key](value, settings);
  if (parsed === undefined) return false;
  settings[key] = parsed;
  return true;
}

function inOrder(values: KeyingValues): boolean {
  return ORDER.every(([low, high]) => values[low] < values[high]);
}

// Names the field the member edited, so the refusal shows next to the right input.
function orderBreak(settings: Settings, patch: Partial<Settings>): keyof KeyingValues | null {
  for (const [low, high] of ORDER) {
    if (settings[low] >= settings[high]) return patch[high] === undefined ? low : high;
  }
  return null;
}

function readStored(storage: StorageLike | null): Record<string, unknown> | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SETTINGS_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    // Blocked storage or a corrupt value: the device starts from the defaults.
    return null;
  }
}

export function loadSettings(storage: StorageLike | null): Settings {
  const settings = copySettings(DEFAULT_SETTINGS);
  const stored = readStored(storage);
  if (!stored) return settings;
  for (const key of FIELDS) assign(settings, key, stored[key]);
  settings.overallWpm = Math.min(settings.overallWpm, settings.charWpm);
  if (!inOrder(settings)) Object.assign(settings, keyingValues(DEFAULT_SETTINGS));
  return settings;
}

export function createSettingsStore(storage: StorageLike | null): SettingsStore {
  let current = loadSettings(storage);
  const listeners = new Set<(settings: Settings) => void>();

  function save(): void {
    try {
      storage?.setItem(SETTINGS_KEY, JSON.stringify(current));
    } catch {
      // Full or blocked storage keeps the change for this page only.
    }
  }

  return {
    get: () => copySettings(current),
    set(patch) {
      const next: Settings = { ...current };
      for (const key of FIELDS) {
        const value: unknown = patch[key];
        if (value === undefined) continue;
        if (!assign(next, key, value)) return { ok: false, field: key };
        if (key === "charWpm" && patch.overallWpm === undefined) {
          next.overallWpm = Math.min(next.overallWpm, next.charWpm);
        }
      }
      const broken = orderBreak(next, patch);
      if (broken) return { ok: false, field: broken };
      if (patch.keyingManual === undefined && KEYING_FIELDS.some((key) => patch[key] !== undefined)) {
        next.keyingManual = true;
      }
      current = next;
      save();
      for (const listener of listeners) listener(copySettings(current));
      return { ok: true };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
