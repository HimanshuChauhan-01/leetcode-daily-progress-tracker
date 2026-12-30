import type { CohortRecord } from "../types/cohort";

export function formatIstDisplay(isoStr: string | null | undefined): string {
  if (!isoStr) return "Syncing...";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(isoStr)) {
    return `${isoStr.slice(0, 10)} ${isoStr.slice(11, 19)} IST`;
  }
  return isoStr;
}

export function formatCompactTime(isoStr: string | null | undefined): string {
  if (!isoStr) return "Syncing...";
  const ms = Date.parse(isoStr);
  if (Number.isFinite(ms)) {
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return "Just now";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  }
  return formatIstDisplay(isoStr);
}

export function getResetCountdownText(): string {
  const now = new Date();
  const utcMinsNow = now.getUTCHours() * 60 + now.getUTCMinutes();
  const minsLeft = Math.max(0, 24 * 60 - utcMinsNow);
  const hrsLeft = Math.floor(minsLeft / 60);
  const remMins = minsLeft % 60;
  return `${hrsLeft}h ${remMins}m to reset`;
}

export function ordinalRank(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

export function formatFinishSeconds(sec: number): string {
  if (!sec || sec <= 0) return "—";
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}m ${String(rem).padStart(2, "0")}s`;
}

export function formatPlatformSplit(r: CohortRecord): string {
  if (r.questions_solved === null || (r.cf_solved ?? 0) <= 0) return "";
  return `${r.lc_solved ?? 0} LC + ${r.cf_solved} CF`;
}
