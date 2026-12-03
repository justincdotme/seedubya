import { describe, expect, it } from "vitest";
import { backoffDelay } from "../../../src/client/live/backoff";

describe("backoffDelay", () => {
  it.each<[number, number]>([
    [0, 1000],
    [1, 2000],
    [2, 4000],
    [3, 8000],
    [4, 16_000],
    [5, 32_000],
    [6, 60_000],
    [7, 60_000],
    [8, 60_000],
    [9, 60_000],
    [10, 60_000],
  ])("keeps attempt %i between 0 and %i ms", (attempt, bound) => {
    expect(backoffDelay(attempt, 0)).toBe(0);
    expect(backoffDelay(attempt, 0.5)).toBe(bound / 2);
    expect(backoffDelay(attempt, 0.999999)).toBe(bound - 1);
  });

  it.each([30, 1100])("caps attempt %i at 60 seconds", (attempt) => {
    expect(backoffDelay(attempt, 0.5)).toBe(30_000);
  });
});
