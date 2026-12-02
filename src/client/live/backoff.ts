const BASE_MS = 1000;
const CAP_MS = 60_000;

export function backoffDelay(attempt: number, random: number): number {
  return Math.floor(random * Math.min(CAP_MS, BASE_MS * 2 ** attempt));
}
