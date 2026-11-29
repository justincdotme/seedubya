import { describe, expect, it } from "vitest";
import { Decoder, type StreamSymbol } from "../../../src/client/keying/decoder";
import type { KeyingValues } from "../../../src/client/settings";

const VALUES: KeyingValues = { ditMs: 150, cutoffMs: 300, letterPauseMs: 450, wordPauseMs: 1050 };

function setup(values: () => KeyingValues = () => VALUES) {
  const emitted: StreamSymbol[] = [];
  const presses: [number, "." | "-"][] = [];
  const decoder = new Decoder(
    values,
    (symbol) => {
      emitted.push(symbol);
    },
    (durationMs, symbol) => {
      presses.push([durationMs, symbol]);
    },
  );
  return { decoder, emitted, presses };
}

describe("Decoder", () => {
  it.each<[string, number, "." | "-" | null]>([
    ["a key-up earlier than its key-down", -5, null],
    ["a zero-length press", 0, "."],
    ["a short press", 1, "."],
    ["a press equal to the cutoff", 300, "."],
    ["a press one millisecond over the cutoff", 301, "-"],
    ["a long press", 900, "-"],
  ])("classifies %s", (_name, durationMs, symbol) => {
    const { decoder, emitted, presses } = setup();
    decoder.keyDown(1000);
    decoder.keyUp(1000 + durationMs);
    expect(emitted).toEqual(symbol === null ? [] : [symbol]);
    expect(presses).toEqual(symbol === null ? [] : [[durationMs, symbol]]);
  });

  it("lets go of the key after a key-up earlier than its key-down", () => {
    const { decoder, emitted } = setup();
    decoder.keyDown(1000);
    decoder.keyUp(995);
    decoder.keyDown(2000);
    decoder.keyUp(2100);
    expect(emitted).toEqual(["."]);
  });

  it("measures from the first key-down when a second arrives while held", () => {
    const { decoder, emitted } = setup();
    decoder.keyDown(0);
    decoder.keyDown(200);
    decoder.keyUp(400);
    expect(emitted).toEqual(["-"]);
  });

  it("ignores a key-up with no key-down", () => {
    const { decoder, emitted } = setup();
    decoder.keyUp(100);
    expect(emitted).toEqual([]);
  });

  it("emits the glyph break and the word break once silence passes each pause", () => {
    const { decoder, emitted } = setup();
    decoder.keyDown(0);
    decoder.keyUp(100);
    decoder.tick(550);
    expect(emitted).toEqual(["."]);
    decoder.tick(551);
    expect(emitted).toEqual([".", " "]);
    decoder.tick(1150);
    expect(emitted).toEqual([".", " "]);
    decoder.tick(1151);
    expect(emitted).toEqual([".", " ", "/"]);
    decoder.tick(5000);
    expect(emitted).toEqual([".", " ", "/"]);
  });

  it("reports when the next tick is due", () => {
    const { decoder } = setup();
    expect(decoder.nextDeadline()).toBeNull();
    decoder.keyDown(0);
    expect(decoder.nextDeadline()).toBeNull();
    decoder.keyUp(100);
    expect(decoder.nextDeadline()).toBe(551);
    decoder.tick(551);
    expect(decoder.nextDeadline()).toBe(1151);
    decoder.tick(1151);
    expect(decoder.nextDeadline()).toBeNull();
  });

  it("emits both breaks in order from one late tick", () => {
    const { decoder, emitted } = setup();
    decoder.keyDown(0);
    decoder.keyUp(100);
    decoder.tick(5000);
    expect(emitted).toEqual([".", " ", "/"]);
  });

  it("keeps the glyph open when the key goes down before the letter pause", () => {
    const { decoder, emitted } = setup();
    decoder.keyDown(0);
    decoder.keyUp(100);
    decoder.keyDown(549);
    decoder.tick(10_000);
    decoder.keyUp(649);
    expect(emitted).toEqual([".", "."]);
    expect(decoder.nextDeadline()).toBe(1100);
    decoder.tick(1099);
    expect(emitted).toEqual([".", "."]);
    decoder.tick(1100);
    expect(emitted).toEqual([".", ".", " "]);
  });

  it("emits a break that is already due before starting the next press", () => {
    const { decoder, emitted } = setup();
    decoder.keyDown(0);
    decoder.keyUp(100);
    decoder.keyDown(600);
    expect(emitted).toEqual([".", " "]);
    decoder.keyUp(700);
    decoder.tick(1150);
    expect(emitted).toEqual([".", " ", "."]);
  });

  it("finishes a pending glyph on request and still waits for the word pause", () => {
    const { decoder, emitted } = setup();
    decoder.keyDown(0);
    decoder.keyUp(100);
    expect(decoder.hasPendingGlyph()).toBe(true);
    decoder.finishGlyph();
    expect(emitted).toEqual([".", " "]);
    expect(decoder.hasPendingGlyph()).toBe(false);
    decoder.finishGlyph();
    expect(emitted).toEqual([".", " "]);
    expect(decoder.nextDeadline()).toBe(1151);
    decoder.tick(1151);
    expect(emitted).toEqual([".", " ", "/"]);
  });

  it("reads the keying values on every press and tick", () => {
    let current = VALUES;
    const { decoder, emitted } = setup(() => current);
    decoder.keyDown(0);
    decoder.keyUp(200);
    current = { ditMs: 100, cutoffMs: 150, letterPauseMs: 1000, wordPauseMs: 2000 };
    decoder.tick(551);
    decoder.keyDown(600);
    decoder.keyUp(800);
    expect(emitted).toEqual([".", "-"]);
  });

  it("forgets everything on reset", () => {
    const { decoder, emitted } = setup();
    decoder.keyDown(0);
    decoder.keyUp(100);
    decoder.reset();
    decoder.tick(5000);
    expect(emitted).toEqual(["."]);
    expect(decoder.nextDeadline()).toBeNull();
    expect(decoder.hasPendingGlyph()).toBe(false);
  });
});
