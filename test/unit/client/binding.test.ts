import { describe, expect, it } from "vitest";
import {
  DEFAULT_BINDING,
  formatBinding,
  isKeyDown,
  isKeyUp,
  type KeyBinding,
  type KeyEventLike,
} from "../../../src/client/keying/binding";

type Mods = Partial<Pick<KeyEventLike, "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "repeat">>;

function press(code: string, mods: Mods = {}): KeyEventLike {
  return { code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, repeat: false, ...mods };
}

const PLAIN_K: KeyBinding = { code: "KeyK", ctrl: false, alt: false, shift: false, meta: false };
const ALT_SHIFT_K: KeyBinding = { code: "KeyK", ctrl: false, alt: true, shift: true, meta: false };

describe("isKeyDown", () => {
  it.each<[string, KeyEventLike, KeyBinding, boolean]>([
    ["Ctrl+Space on the default binding", press("Space", { ctrlKey: true }), DEFAULT_BINDING, true],
    ["Space without Ctrl", press("Space"), DEFAULT_BINDING, false],
    ["an extra Shift", press("Space", { ctrlKey: true, shiftKey: true }), DEFAULT_BINDING, false],
    ["auto-repeat", press("Space", { ctrlKey: true, repeat: true }), DEFAULT_BINDING, false],
    ["the wrong main key", press("KeyA", { ctrlKey: true }), DEFAULT_BINDING, false],
    ["a binding with no modifiers", press("KeyK"), PLAIN_K, true],
    ["a modifier on a binding with none", press("KeyK", { shiftKey: true }), PLAIN_K, false],
    ["two required modifiers held", press("KeyK", { altKey: true, shiftKey: true }), ALT_SHIFT_K, true],
    ["one of two required modifiers missing", press("KeyK", { altKey: true }), ALT_SHIFT_K, false],
  ])("%s", (_name, event, binding, expected) => {
    expect(isKeyDown(event, binding)).toBe(expected);
  });
});

describe("isKeyUp", () => {
  it.each<[string, { code: string; key: string }, KeyBinding, boolean]>([
    ["the main key released", { code: "Space", key: " " }, DEFAULT_BINDING, true],
    ["the left Ctrl released", { code: "ControlLeft", key: "Control" }, DEFAULT_BINDING, true],
    ["the right Ctrl released", { code: "ControlRight", key: "Control" }, DEFAULT_BINDING, true],
    ["a modifier the binding does not need", { code: "ShiftLeft", key: "Shift" }, DEFAULT_BINDING, false],
    ["an unrelated key", { code: "KeyA", key: "a" }, DEFAULT_BINDING, false],
    ["Alt on a binding that needs Alt", { code: "AltLeft", key: "Alt" }, ALT_SHIFT_K, true],
    ["Ctrl on a binding with no modifiers", { code: "ControlLeft", key: "Control" }, PLAIN_K, false],
  ])("%s", (_name, event, binding, expected) => {
    expect(isKeyUp(event, binding)).toBe(expected);
  });
});

describe("formatBinding", () => {
  it.each<[KeyBinding, string]>([
    [DEFAULT_BINDING, "Ctrl+Space"],
    [ALT_SHIFT_K, "Alt+Shift+K"],
    [{ code: "Digit5", ctrl: false, alt: false, shift: false, meta: true }, "Meta+5"],
    [{ code: "Period", ctrl: true, alt: true, shift: true, meta: true }, "Ctrl+Alt+Shift+Meta+Period"],
    [{ code: "F2", ctrl: false, alt: false, shift: false, meta: false }, "F2"],
  ])("formats %j as %s", (binding, expected) => {
    expect(formatBinding(binding)).toBe(expected);
  });
});
