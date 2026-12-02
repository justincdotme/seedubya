// test/unit/client/bundle.test.ts looks for this string; the production bundle must never contain it.
const MARKER = "SEEDUBYA_MOCK_CLOCK";

export const BASE = Date.UTC(2026, 10, 28, 10, 0, 0); // Sat 28 Nov 2026, 10:00 UTC

const started = performance.now();

export function now(): number {
  return BASE + Math.round(performance.now() - started);
}
// The exports are bare functions, so the marker rides on one of them, where tree shaking keeps it.
Object.defineProperty(now, "name", { value: MARKER });

export const utc = true;

export function backoffRandom(): number {
  return 0.5;
}
