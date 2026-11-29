export const BASE = Date.UTC(2026, 10, 28, 10, 0, 0); // Sat 28 Nov 2026, 10:00 UTC

const started = performance.now();

export function now(): number {
  return BASE + Math.round(performance.now() - started);
}

export const utc = true;

export function backoffRandom(): number {
  return 0.5;
}
