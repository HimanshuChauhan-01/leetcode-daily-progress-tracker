/**
 * LeetCode daily cycle (00:00 UTC / 05:30 AM IST reset) and IST display helpers.
 */

const IST_TZ = "Asia/Kolkata";

export function getLeetCodeDateStr(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function getLeetCodeTodayStr(): string {
  return getLeetCodeDateStr(new Date());
}

export function getLeetCodeYear(date: Date = new Date()): number {
  return date.getUTCFullYear();
}

export function utcSecondsToLeetCodeDateStr(timestampSec: number): string {
  return getLeetCodeDateStr(new Date(timestampSec * 1000));
}

export function getLeetCodeDayBoundsUtc(lcDateStr: string): { startUtc: number; endUtc: number } {
  const startMs = Date.parse(`${lcDateStr}T00:00:00Z`);
  const startUtc = Math.floor(startMs / 1000);
  return { startUtc, endUtc: startUtc + 86400 };
}

export function getIstDateStr(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function getIstTodayStr(): string {
  return getIstDateStr(new Date());
}

export function getIstNowIso(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hour = map.hour === "24" ? "00" : map.hour;
  return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}:${map.second}+05:30`;
}

export function getIstYear(date: Date = new Date()): number {
  return Number(getIstDateStr(date).slice(0, 4));
}

export function utcSecondsToIstDateStr(timestampSec: number): string {
  return getIstDateStr(new Date(timestampSec * 1000));
}

export function utcSecondsToIstTimeStr(timestampSec: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TZ,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(timestampSec * 1000));
}

export function getIstDayBoundsUtc(istDateStr: string): { startUtc: number; endUtc: number } {
  const startMs = Date.parse(`${istDateStr}T00:00:00+05:30`);
  const startUtc = Math.floor(startMs / 1000);
  return { startUtc, endUtc: startUtc + 86400 };
}
