import { describe, expect, it } from "vitest";

describe("unit project", () => {
  it("runs TypeScript in plain Node with no DOM", () => {
    const add = (a: number, b: number): number => a + b;
    expect(add(2, 3)).toBe(5);
    expect("document" in globalThis).toBe(false);
  });
});
