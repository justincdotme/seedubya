import { describe, expect, it } from "vitest";
import { newTx, resendTx, txKey } from "../../../src/client/live/transmissions";
import { isValidTx } from "../../../src/shared/protocol";

// mulberry32, so each case gets a repeatable sequence.
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("newTx", () => {
  it.each([1, 2, 42])("makes a valid 12 character id from seed %i", (seed) => {
    const tx = newTx(seeded(seed));
    expect(tx).toMatch(/^[a-z0-9]{12}$/);
    expect(isValidTx(tx)).toBe(true);
  });

  it.each<[string, number, string]>([
    ["the bottom of the range", 0, "aaaaaaaaaaaa"],
    ["the top of the range", 0.999999, "999999999999"],
  ])("maps %s to the end of the alphabet", (_name, value, expected) => {
    expect(newTx(() => value)).toBe(expected);
  });

  it("draws a new id from each call", () => {
    const random = seeded(7);
    expect(newTx(random)).not.toBe(newTx(random));
  });
});

describe("txKey", () => {
  it("keeps two connections that chose the same tx apart", () => {
    const cards = new Map<string, string>();
    cards.set(txKey("q7", "k3f9a1b2"), "first sender");
    cards.set(txKey("m2", "k3f9a1b2"), "second sender");
    expect(cards.size).toBe(2);
    expect(cards.get(txKey("q7", "k3f9a1b2"))).toBe("first sender");
    expect(cards.get(txKey("m2", "k3f9a1b2"))).toBe("second sender");
  });

  it("does not let a connection id run into the tx", () => {
    expect(txKey("q7a", "bc12def3")).not.toBe(txKey("q7", "abc12def3"));
  });
});

describe("resendTx", () => {
  const SENT = { to: 9, code: ".... .. / ...-.-", text: "HI <SK>", device: "Phone", tx: "k3f9a1b2c4d5" };
  const next = { to: 9, code: SENT.code, text: SENT.text };

  it.each([
    { name: "an unchanged retry reuses the tx", kept: SENT, message: next, reused: true },
    { name: "a first attempt draws a tx", kept: null, message: next, reused: false },
    { name: "another recipient draws a tx", kept: SENT, message: { ...next, to: 11 }, reused: false },
    { name: "edited code draws a tx", kept: SENT, message: { ...next, code: "--. -- / ...-.-" }, reused: false },
    { name: "edited text draws a tx", kept: SENT, message: { ...next, text: null }, reused: false },
  ])("$name", ({ kept, message, reused }) => {
    expect(resendTx(kept, message, seeded(3)) === SENT.tx).toBe(reused);
  });
});
