export function now(): number {
  return Date.now();
}

export const utc = false;

export function backoffRandom(): number {
  return Math.random();
}

export type ClockView = { now: number; utc: boolean };

const DAY = 86_400_000;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number): string => String(n).padStart(2, "0");

function fields(ts: number, utcZone: boolean) {
  const d = new Date(ts);
  const offset = utcZone ? 0 : d.getTimezoneOffset() * 60_000;
  return {
    hours: utcZone ? d.getUTCHours() : d.getHours(),
    minutes: utcZone ? d.getUTCMinutes() : d.getMinutes(),
    weekday: utcZone ? d.getUTCDay() : d.getDay(),
    date: utcZone ? d.getUTCDate() : d.getDate(),
    month: utcZone ? d.getUTCMonth() : d.getMonth(),
    day: Math.floor((ts - offset) / DAY),
  };
}

export function formatClock(ts: number, at: ClockView): string {
  const f = fields(ts, at.utc);
  return `${pad(f.hours)}:${pad(f.minutes)}`;
}

export function formatTime(ts: number, at: ClockView): string {
  const f = fields(ts, at.utc);
  const diff = fields(at.now, at.utc).day - f.day;
  if (diff <= 0) return `${pad(f.hours)}:${pad(f.minutes)}`;
  if (diff === 1) return "yesterday";
  if (diff < 7) return DAYS[f.weekday] ?? "";
  return `${f.date} ${MONTHS[f.month] ?? ""}`;
}

export function formatAgo(ts: number | null, nowMs: number): string {
  if (ts === null) return "never active";
  const minutes = Math.max(0, Math.round((nowMs - ts) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}
