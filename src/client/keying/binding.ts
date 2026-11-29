export type KeyBinding = { code: string; ctrl: boolean; alt: boolean; shift: boolean; meta: boolean };
export type KeyEventLike = {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  repeat: boolean;
};

export const DEFAULT_BINDING: KeyBinding = { code: "Space", ctrl: true, alt: false, shift: false, meta: false };

// The `key` value is the same for the left and right copy of a modifier, so one entry covers both.
const MODIFIERS = [
  { flag: "ctrl", label: "Ctrl", key: "Control" },
  { flag: "alt", label: "Alt", key: "Alt" },
  { flag: "shift", label: "Shift", key: "Shift" },
  { flag: "meta", label: "Meta", key: "Meta" },
] as const;

export function isKeyDown(e: KeyEventLike, b: KeyBinding): boolean {
  return (
    !e.repeat &&
    e.code === b.code &&
    e.ctrlKey === b.ctrl &&
    e.altKey === b.alt &&
    e.shiftKey === b.shift &&
    e.metaKey === b.meta
  );
}

export function isKeyUp(e: { code: string; key: string }, b: KeyBinding): boolean {
  return e.code === b.code || MODIFIERS.some((modifier) => b[modifier.flag] && e.key === modifier.key);
}

export function formatBinding(b: KeyBinding): string {
  const parts: string[] = MODIFIERS.filter((modifier) => b[modifier.flag]).map((modifier) => modifier.label);
  parts.push(b.code.replace(/^(Key|Digit)/, ""));
  return parts.join("+");
}
