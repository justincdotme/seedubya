const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const EMAIL_MAX_LENGTH = 254;
const CALLSIGN_PATTERN = /^[A-Za-z0-9/]{3,10}$/;
const NICKNAME_PATTERN = /^[A-Za-z0-9 -]{1,16}$/;

export type NicknameResult = { ok: true; value: string | null } | { ok: false };

export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  return email.length <= EMAIL_MAX_LENGTH && EMAIL_PATTERN.test(email) ? email : null;
}

export function normalizeCallsign(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const callsign = input.trim();
  // Matching before uppercasing refuses look-alikes such as a dotless i, which uppercases to I.
  return CALLSIGN_PATTERN.test(callsign) ? callsign.toUpperCase() : null;
}

function trimSpaces(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === " ") start += 1;
  while (end > start && value[end - 1] === " ") end -= 1;
  return value.slice(start, end);
}

export function parseNickname(input: unknown): NicknameResult {
  if (input === null) return { ok: true, value: null };
  if (typeof input !== "string") return { ok: false };
  const nickname = trimSpaces(input);
  if (nickname === "") return { ok: true, value: null };
  return NICKNAME_PATTERN.test(nickname) ? { ok: true, value: nickname } : { ok: false };
}
