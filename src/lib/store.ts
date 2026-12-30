/**
 * Persistent storage and Today-only (IST) + Real-Time Contest Ranking aggregation using Netlify Blobs.
 * Supports dual LeetCode IDs per participant, selecting the best of the two for both daily solves and contest ranking.
 */

import {
  COHORT_KEY_MAP,
  DAILY_TARGET,
  FIXED_COHORT,
  getMemberUsernames,
  type CohortMember,
} from "./cohort.ts";
import {
  fetchCodeforcesLeaderboards,
  type CodeforcesAcceptedSubmission,
  type CodeforcesContestLeaderboard,
  type FetchCodeforcesResult,
} from "./codeforces.ts";
import {
  getIstNowIso,
  getLeetCodeDayBoundsUtc,
  getLeetCodeTodayStr,
  utcSecondsToIstDateStr,
  utcSecondsToIstTimeStr,
  utcSecondsToLeetCodeDateStr,
} from "./date.ts";
import {
  getCohortStateCache,
  getTrackerStore,
  invalidateCohortStateCache,
  setCohortStateCache,
} from "./kv-store.ts";
import {
  RECENT_AC_LIMIT,
  fetchRecentContestsMeta,
  type ContestHistoryEntry,
  type ContestRankingInfo,
  type FetchUserResult,
  type PastContestMeta,
  type RecentSubmissionRaw,
} from "./leetcode.ts";

export interface StoredSubmission {
  submission_id: string;
  title: string;
  title_slug: string;
  timestamp_utc: number;
  ist_date: string;
  ist_time: string;
  is_repeat?: boolean;
}

export interface SolvedProblem {
  title: string;
  title_slug: string;
  url: string;
  timestamp_utc: number;
  ist_time: string;
  accepted_attempts: number;
  platform?: "leetcode" | "codeforces";
}

export interface StoredContestProfile {
  username_key: string;
  fetched: boolean;
  rated: boolean;
  rating: number | null;
  global_ranking: number | null;
  total_participants: number | null;
  top_percentage: number | null;
  attended_contests: number;
  badge: string | null;
  recent_contests?: ContestHistoryEntry[];
  last_updated_ist: string;
}

export interface DailySnapshot {
  username_key: string;
  ist_date: string;
  username_display: string;
  distinct_count: number | null;
  target: number;
  status: "Completed" | "Pending" | "Data Unavailable";
  fetch_status: "ok" | "incomplete" | "error" | "invalid_user";
  is_incomplete: boolean;
  error_message: string | null;
  solved_problems: SolvedProblem[];
  last_updated_ist: string | null;
  last_attempt_ist: string;
}

export interface CfDailySnapshot {
  handle_key: string;
  ist_date: string;
  handle_display: string;
  distinct_count: number | null;
  fetch_status: "ok" | "error" | "invalid_user";
  error_message: string | null;
  solved_problems: SolvedProblem[];
  last_updated_ist: string | null;
  last_attempt_ist: string;
}

export function trackerStore() {
  return getTrackerStore();
}

export async function getLastGlobalRefresh(): Promise<string | null> {
  const raw = (await trackerStore().get("meta_today", { type: "json" })) as {
    last_global_refresh_ist?: string | null;
  } | null;
  return raw?.last_global_refresh_ist ?? null;
}

export async function setLastGlobalRefresh(isoTs: string = getIstNowIso()): Promise<string> {
  await trackerStore().setJSON("meta_today", { last_global_refresh_ist: isoTs });
  return isoTs;
}

export async function getSnapshot(
  usernameKey: string,
  istDate: string
): Promise<DailySnapshot | null> {
  const key = `snapshot/${istDate}/${usernameKey.toLowerCase()}`;
  return (await trackerStore().get(key, { type: "json" })) as DailySnapshot | null;
}

async function saveSnapshot(snapshot: DailySnapshot): Promise<void> {
  const key = `snapshot/${snapshot.ist_date}/${snapshot.username_key}`;
  await trackerStore().setJSON(key, snapshot);
}

export async function getCfSnapshot(
  handleKey: string,
  istDate: string
): Promise<CfDailySnapshot | null> {
  const key = `cf_snap/${istDate}/${handleKey.toLowerCase()}`;
  return (await trackerStore().get(key, { type: "json" })) as CfDailySnapshot | null;
}

async function saveCfSnapshot(snapshot: CfDailySnapshot): Promise<void> {
  const key = `cf_snap/${snapshot.ist_date}/${snapshot.handle_key}`;
  await trackerStore().setJSON(key, snapshot);
}

export async function getContestProfile(
  usernameKey: string
): Promise<StoredContestProfile | null> {
  const key = `contest/${usernameKey.toLowerCase()}`;
  return (await trackerStore().get(key, { type: "json" })) as StoredContestProfile | null;
}

async function saveContestProfile(
  usernameKey: string,
  contest: ContestRankingInfo | null,
  recentContests: ContestHistoryEntry[],
  nowIso: string
): Promise<StoredContestProfile> {
  const profile: StoredContestProfile = contest
    ? {
        username_key: usernameKey,
        fetched: true,
        rated: true,
        rating: contest.rating,
        global_ranking: contest.global_ranking,
        total_participants: contest.total_participants,
        top_percentage: contest.top_percentage,
        attended_contests: contest.attended_contests,
        badge: contest.badge,
        recent_contests: recentContests,
        last_updated_ist: nowIso,
      }
    : {
        username_key: usernameKey,
        fetched: true,
        rated: false,
        rating: null,
        global_ranking: null,
        total_participants: null,
        top_percentage: null,
        attended_contests: 0,
        badge: null,
        recent_contests: recentContests,
        last_updated_ist: nowIso,
      };
  await trackerStore().setJSON(`contest/${usernameKey}`, profile);
  return profile;
}

function deduplicateDaySubmissions(subs: StoredSubmission[]): SolvedProblem[] {
  const sorted = [...subs].sort((a, b) => b.timestamp_utc - a.timestamp_utc);
  const bySlug = new Map<string, SolvedProblem>();

  for (const s of sorted) {
    const existing = bySlug.get(s.title_slug);
    if (!existing) {
      bySlug.set(s.title_slug, {
        title: s.title,
        title_slug: s.title_slug,
        url: `https://leetcode.com/problems/${s.title_slug}/`,
        timestamp_utc: s.timestamp_utc,
        ist_time: s.ist_time,
        accepted_attempts: 1,
      });
    } else {
      existing.accepted_attempts += 1;
    }
  }
  return Array.from(bySlug.values());
}

export async function applyFetchResult(
  username: string,
  result: FetchUserResult,
  istDate: string = getLeetCodeTodayStr()
): Promise<{
  username: string;
  ok: boolean;
  preserved_cache: boolean;
  distinct_count: number | null;
  status: DailySnapshot["status"];
  is_incomplete: boolean;
  error_message: string | null;
  contest_ranking: ContestRankingInfo | null;
}> {
  const cleaned = username.trim();
  const ukey = cleaned.toLowerCase();
  const displayFallback = COHORT_KEY_MAP.get(ukey) ?? cleaned;
  const nowIso = getIstNowIso();
  const store = trackerStore();

  if (!result.ok) {
    const existing = await getSnapshot(ukey, istDate);
    if (
      existing &&
      existing.distinct_count !== null &&
      (existing.fetch_status === "ok" || existing.fetch_status === "incomplete")
    ) {
      const updated: DailySnapshot = {
        ...existing,
        error_message: `Latest refresh failed (${result.error_message}); showing cached data from ${existing.last_updated_ist}.`,
        last_attempt_ist: nowIso,
      };
      await saveSnapshot(updated);
      return {
        username: existing.username_display,
        ok: false,
        preserved_cache: true,
        distinct_count: existing.distinct_count,
        status: existing.distinct_count >= DAILY_TARGET ? "Completed" : "Pending",
        is_incomplete: existing.is_incomplete,
        error_message: result.error_message,
        contest_ranking: null,
      };
    }

    const failedSnap: DailySnapshot = {
      username_key: ukey,
      ist_date: istDate,
      username_display: displayFallback,
      distinct_count: null,
      target: DAILY_TARGET,
      status: "Data Unavailable",
      fetch_status: result.error_type === "invalid_user" ? "invalid_user" : "error",
      is_incomplete: false,
      error_message: result.error_message ?? "API fetch failed.",
      solved_problems: [],
      last_updated_ist: null,
      last_attempt_ist: nowIso,
    };
    await saveSnapshot(failedSnap);
    return {
      username: displayFallback,
      ok: false,
      preserved_cache: false,
      distinct_count: null,
      status: "Data Unavailable",
      is_incomplete: false,
      error_message: result.error_message,
      contest_ranking: null,
    };
  }

  const canonical = result.canonical_username || displayFallback;
  const subsKey = `user_subs/${ukey}`;
  const allSubsKey = `user_all_subs/${ukey}`;
  const lifetimeKey = `user_lifetime/${ukey}`;
  const contestKey = `contest/${ukey}`;
  const loaded = await store.getManyJson([subsKey, allSubsKey, lifetimeKey, contestKey]);
  const storedMap = { ...((loaded.get(subsKey) as Record<string, StoredSubmission> | null) ?? {}) };
  const storedAllMap = {
    ...((loaded.get(allSubsKey) as Record<string, RecentSubmissionRaw> | null) ?? {}),
  };
  const prevLifetime = loaded.get(lifetimeKey) as {
    last_total?: number | null;
    last_checked_utc?: number;
  } | null;
  const prevContest = loaded.get(contestKey) as StoredContestProfile | null;

  const noLifetimeIncrease =
    result.lifetime_solved !== null &&
    typeof prevLifetime?.last_total === "number" &&
    result.lifetime_solved <= prevLifetime.last_total;

  let subsChanged = false;
  for (const s of result.recent_ac_submissions) {
    const existing = storedMap[s.submission_id];
    const isNewSincePrevCheck =
      !existing &&
      typeof prevLifetime?.last_checked_utc === "number" &&
      s.timestamp_utc > prevLifetime.last_checked_utc;
    const nextRepeat =
      existing?.is_repeat || (noLifetimeIncrease && isNewSincePrevCheck ? true : undefined);
    if (!existing || existing.is_repeat !== nextRepeat) {
      subsChanged = true;
    }

    storedMap[s.submission_id] = {
      submission_id: s.submission_id,
      title: s.title,
      title_slug: s.title_slug,
      timestamp_utc: s.timestamp_utc,
      ist_date: utcSecondsToLeetCodeDateStr(s.timestamp_utc),
      ist_time: utcSecondsToIstTimeStr(s.timestamp_utc),
      is_repeat: nextRepeat,
    };
  }

  let allSubsChanged = false;
  for (const s of result.recent_submissions ?? []) {
    if (!storedAllMap[s.submission_id]) {
      allSubsChanged = true;
    }
    storedAllMap[s.submission_id] = s;
  }
  // Keep latest 120 raw submissions to cap blob size
  const prunedAllEntries = Object.values(storedAllMap)
    .sort((a, b) => b.timestamp_utc - a.timestamp_utc)
    .slice(0, 120);
  const prunedAllMap = Object.fromEntries(prunedAllEntries.map((s) => [s.submission_id, s]));

  const latestTs =
    result.recent_ac_submissions.length > 0
      ? Math.max(...result.recent_ac_submissions.map((s) => s.timestamp_utc))
      : Math.floor(Date.now() / 1000);
  const nextCheckedUtc = Math.max(prevLifetime?.last_checked_utc ?? 0, latestTs);
  const lifetimeChanged =
    result.lifetime_solved !== null &&
    (!prevLifetime ||
      prevLifetime.last_total !== result.lifetime_solved ||
      nextCheckedUtc !== (prevLifetime.last_checked_utc ?? 0));

  const recentList = result.recent_contests ?? [];
  const cInfo = result.contest_ranking;
  const contestChanged =
    !prevContest ||
    !prevContest.fetched ||
    prevContest.rating !== (cInfo?.rating ?? null) ||
    prevContest.attended_contests !== (cInfo?.attended_contests ?? 0) ||
    prevContest.global_ranking !== (cInfo?.global_ranking ?? null) ||
    (prevContest.recent_contests?.length ?? 0) !== recentList.length ||
    (prevContest.recent_contests?.[0]?.title ?? null) !==
      (recentList[0]?.title ?? null);

  await Promise.all([
    subsChanged ? store.setJSON(subsKey, storedMap) : Promise.resolve(),
    allSubsChanged ? store.setJSON(allSubsKey, prunedAllMap) : Promise.resolve(),
    lifetimeChanged
      ? store.setJSON(lifetimeKey, {
          last_total: result.lifetime_solved,
          last_checked_utc: nextCheckedUtc,
        })
      : Promise.resolve(),
    contestChanged
      ? saveContestProfile(ukey, cInfo, recentList, nowIso)
      : Promise.resolve(),
  ]);

  const daySubs = Object.values(storedMap).filter(
    (s) => utcSecondsToLeetCodeDateStr(s.timestamp_utc) === istDate
  );
  const solvedProblems = deduplicateDaySubmissions(daySubs);
  const distinctCount = solvedProblems.length;

  const { startUtc } = getLeetCodeDayBoundsUtc(istDate);
  let isIncomplete = false;
  let incompleteNote: string | null = null;
  if (result.recent_ac_submissions.length >= RECENT_AC_LIMIT) {
    const oldestTs = Math.min(...result.recent_ac_submissions.map((s) => s.timestamp_utc));
    if (oldestTs >= startUtc) {
      isIncomplete = true;
      incompleteNote = `API returned ${RECENT_AC_LIMIT}/${RECENT_AC_LIMIT} accepted submissions, all within today's LeetCode cycle; earlier solves today may be truncated.`;
    }
  }

  const status: DailySnapshot["status"] = distinctCount >= DAILY_TARGET ? "Completed" : "Pending";
  const snap: DailySnapshot = {
    username_key: ukey,
    ist_date: istDate,
    username_display: canonical,
    distinct_count: distinctCount,
    target: DAILY_TARGET,
    status,
    fetch_status: isIncomplete ? "incomplete" : "ok",
    is_incomplete: isIncomplete,
    error_message: incompleteNote,
    solved_problems: solvedProblems,
    last_updated_ist: nowIso,
    last_attempt_ist: nowIso,
  };
  await saveSnapshot(snap);

  return {
    username: canonical,
    ok: true,
    preserved_cache: false,
    distinct_count: distinctCount,
    status,
    is_incomplete: isIncomplete,
    error_message: incompleteNote,
    contest_ranking: result.contest_ranking,
  };
}

function deduplicateCfDaySubmissions(
  subs: CodeforcesAcceptedSubmission[]
): SolvedProblem[] {
  const grouped = new Map<
    string,
    {
      title: string;
      problem_key: string;
      url: string;
      latestTs: number;
      ist_time: string;
      count: number;
    }
  >();

  for (const s of subs) {
    const existing = grouped.get(s.problem_key);
    if (!existing) {
      grouped.set(s.problem_key, {
        title: s.title,
        problem_key: s.problem_key,
        url: s.url,
        latestTs: s.timestamp_utc,
        ist_time: utcSecondsToIstTimeStr(s.timestamp_utc),
        count: 1,
      });
    } else {
      existing.count += 1;
      if (s.timestamp_utc > existing.latestTs) {
        existing.latestTs = s.timestamp_utc;
        existing.ist_time = utcSecondsToIstTimeStr(s.timestamp_utc);
      }
    }
  }

  return Array.from(grouped.values())
    .sort((a, b) => b.latestTs - a.latestTs)
    .map((g) => ({
      title: g.title,
      title_slug: g.problem_key,
      url: g.url,
      timestamp_utc: g.latestTs,
      ist_time: g.ist_time,
      accepted_attempts: g.count,
      platform: "codeforces" as const,
    }));
}

export async function applyCodeforcesFetchResult(
  handle: string,
  result: FetchCodeforcesResult,
  istDate: string = getLeetCodeTodayStr()
): Promise<{
  handle: string;
  ok: boolean;
  preserved_cache: boolean;
  distinct_count: number | null;
  error_message: string | null;
}> {
  const cleaned = handle.trim();
  const hkey = cleaned.toLowerCase();
  const nowIso = getIstNowIso();

  if (!result.ok) {
    const existing = await getCfSnapshot(hkey, istDate);
    if (existing && existing.distinct_count !== null && existing.fetch_status === "ok") {
      const updated: CfDailySnapshot = {
        ...existing,
        error_message: `CF refresh failed (${result.error_message}); using cached CF data from ${existing.last_updated_ist}.`,
        last_attempt_ist: nowIso,
      };
      await saveCfSnapshot(updated);
      return {
        handle: existing.handle_display,
        ok: false,
        preserved_cache: true,
        distinct_count: existing.distinct_count,
        error_message: result.error_message,
      };
    }

    const failedSnap: CfDailySnapshot = {
      handle_key: hkey,
      ist_date: istDate,
      handle_display: cleaned,
      distinct_count: null,
      fetch_status: result.error_type === "invalid_user" ? "invalid_user" : "error",
      error_message: result.error_message ?? "Codeforces API fetch failed.",
      solved_problems: [],
      last_updated_ist: null,
      last_attempt_ist: nowIso,
    };
    await saveCfSnapshot(failedSnap);
    return {
      handle: cleaned,
      ok: false,
      preserved_cache: false,
      distinct_count: null,
      error_message: result.error_message,
    };
  }

  const daySubs = result.accepted_submissions.filter(
    (s) => utcSecondsToLeetCodeDateStr(s.timestamp_utc) === istDate
  );
  const solvedProblems = deduplicateCfDaySubmissions(daySubs);
  const distinctCount = solvedProblems.length;

  const snap: CfDailySnapshot = {
    handle_key: hkey,
    ist_date: istDate,
    handle_display: result.handle || cleaned,
    distinct_count: distinctCount,
    fetch_status: "ok",
    error_message: null,
    solved_problems: solvedProblems,
    last_updated_ist: nowIso,
    last_attempt_ist: nowIso,
  };
  await saveCfSnapshot(snap);

  return {
    handle: snap.handle_display,
    ok: true,
    preserved_cache: false,
    distinct_count: distinctCount,
    error_message: null,
  };
}

export function combinePlatformDailyCounts(params: {
  lcCount: number | null;
  cfCount: number | null;
  hasCfHandle: boolean;
  lcProblems?: SolvedProblem[];
  cfProblems?: SolvedProblem[];
  target?: number;
}): {
  questions_solved: number | null;
  lc_solved: number | null;
  cf_solved: number | null;
  status: "Completed" | "Pending" | "Data Unavailable";
  solved_problems: SolvedProblem[];
} {
  const {
    lcCount,
    cfCount,
    hasCfHandle,
    lcProblems = [],
    cfProblems = [],
    target = DAILY_TARGET,
  } = params;

  const normalizedLc = lcProblems.map((p) => ({
    ...p,
    platform: p.platform ?? ("leetcode" as const),
  }));
  const normalizedCf = cfProblems.map((p) => ({
    ...p,
    platform: "codeforces" as const,
  }));

  if (lcCount === null && (!hasCfHandle || cfCount === null)) {
    return {
      questions_solved: null,
      lc_solved: null,
      cf_solved: hasCfHandle ? cfCount : 0,
      status: "Data Unavailable",
      solved_problems: [],
    };
  }

  const resolvedLc = lcCount ?? 0;
  const resolvedCf = hasCfHandle ? (cfCount ?? 0) : 0;
  const total = resolvedLc + resolvedCf;
  const solvedProblems = [...normalizedLc, ...normalizedCf].sort(
    (a, b) => b.timestamp_utc - a.timestamp_utc
  );

  return {
    questions_solved: total,
    lc_solved: lcCount,
    cf_solved: hasCfHandle ? cfCount : 0,
    status: total >= target ? "Completed" : "Pending",
    solved_problems: solvedProblems,
  };
}

function latestIsoString(...values: Array<string | null | undefined>): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const v of values) {
    if (!v) continue;
    const ms = Date.parse(v);
    if (Number.isFinite(ms) && ms > bestMs) {
      bestMs = ms;
      best = v;
    }
  }
  return best;
}

export function pickBestSnapshot(
  member: CohortMember,
  snapsByKey: Map<string, DailySnapshot | null>
): { username: string; snapshot: DailySnapshot | null; anyUnfetched: boolean } {
  const ids = getMemberUsernames(member);
  let anyUnfetched = false;
  let bestUsername = member.username;
  let bestSnap: DailySnapshot | null = null;

  for (const id of ids) {
    const snap = snapsByKey.get(id.toLowerCase()) ?? null;
    if (!snap) {
      anyUnfetched = true;
      continue;
    }
    if (snap.distinct_count === null) {
      if (!bestSnap) {
        bestSnap = snap;
        bestUsername = snap.username_display || id;
      }
      continue;
    }
    if (
      !bestSnap ||
      bestSnap.distinct_count === null ||
      snap.distinct_count > bestSnap.distinct_count
    ) {
      bestSnap = snap;
      bestUsername = snap.username_display || id;
    }
  }

  return { username: bestUsername, snapshot: bestSnap, anyUnfetched };
}

export function pickBestContestProfile(
  member: CohortMember,
  contestByKey: Map<string, StoredContestProfile | null>
): { username: string; profile: StoredContestProfile | null; allFetched: boolean } {
  const ids = getMemberUsernames(member);
  let allFetched = true;
  let bestUsername = member.username;
  let bestProfile: StoredContestProfile | null = null;

  for (const id of ids) {
    const profile = contestByKey.get(id.toLowerCase()) ?? null;
    if (!profile || !profile.fetched || !Array.isArray(profile.recent_contests)) {
      allFetched = false;
      if (!profile || !profile.fetched) continue;
    }
    if (!bestProfile) {
      bestProfile = profile;
      bestUsername = id;
      continue;
    }
    if (profile.rated && !bestProfile.rated) {
      bestProfile = profile;
      bestUsername = id;
      continue;
    }
    if (profile.rated && bestProfile.rated) {
      const rA = profile.rating ?? -1;
      const rB = bestProfile.rating ?? -1;
      if (
        rA > rB ||
        (rA === rB &&
          (profile.global_ranking ?? 99999999) < (bestProfile.global_ranking ?? 99999999))
      ) {
        bestProfile = profile;
        bestUsername = id;
      }
    }
  }

  return { username: bestUsername, profile: bestProfile, allFetched };
}

export interface RecentContestLeaderboardEntry {
  cohort_rank: number;
  name: string;
  username: string;
  global_rank: number | null;
  score: number | null;
  max_score: number | null;
  penalties: number;
  problems_solved: number;
  total_problems: number;
  finish_time_seconds: number;
  rating: number | null;
  trend: string | null;
}

export interface RecentContestLeaderboard {
  title: string;
  start_time: number;
  ist_date: string;
  is_provisional: boolean;
  total_cohort: number;
  attended_count: number;
  entries: RecentContestLeaderboardEntry[];
  not_attended: Array<{ name: string; username: string }>;
}

export const THIRTY_DAY_START_DATE = "2026-12-10";
export const THIRTY_DAY_WINDOW_DAYS = 30;

export interface ThirtyDayUniqueEntry {
  rank: number;
  name: string;
  username: string;
  id_label: string;
  unique_count: number;
  active_days: number;
  today_unique_count: number;
  problems: Array<{ title: string; title_slug: string; url: string; lc_date: string }>;
}

export interface ThirtyDayUniqueSummary {
  start_date: string;
  end_date: string;
  window_days: number;
  days_elapsed: number;
  days_remaining: number;
  entries: ThirtyDayUniqueEntry[];
}

function addDaysToUtcDate(dateStr: string, days: number): string {
  const ms = Date.parse(`${dateStr}T00:00:00Z`) + days * 86400 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function buildThirtyDayUniqueLeaderboard(
  cohort: readonly CohortMember[],
  acSubsByKey: Map<string, Record<string, StoredSubmission> | null>,
  startDate: string = THIRTY_DAY_START_DATE,
  windowDays: number = THIRTY_DAY_WINDOW_DAYS,
  todayDate: string = getLeetCodeTodayStr()
): ThirtyDayUniqueSummary {
  const endDate = addDaysToUtcDate(startDate, windowDays - 1);
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayDate}T00:00:00Z`);
  const rawElapsed = Math.floor((todayMs - startMs) / (86400 * 1000)) + 1;
  const daysElapsed = Math.max(1, Math.min(windowDays, rawElapsed));
  const daysRemaining = Math.max(0, windowDays - daysElapsed);

  const rawRows: Array<Omit<ThirtyDayUniqueEntry, "rank">> = [];

  for (const member of cohort) {
    const ids = getMemberUsernames(member);
    const priorSlugs = new Set<string>();

    // Pass 1: exclude any problem already solved before the 30-day window or flagged as a repeat
    for (const id of ids) {
      const subs = acSubsByKey.get(id.toLowerCase());
      if (!subs) continue;
      for (const s of Object.values(subs)) {
        const lcDate = utcSecondsToLeetCodeDateStr(s.timestamp_utc);
        if (lcDate < startDate || s.is_repeat) {
          priorSlugs.add(s.title_slug);
        }
      }
    }

    const seenSlugs = new Map<
      string,
      { title: string; title_slug: string; url: string; lc_date: string; ts: number }
    >();

    // Pass 2: keep only the earliest first-time solve for each distinct problem in [startDate .. endDate]
    for (const id of ids) {
      const subs = acSubsByKey.get(id.toLowerCase());
      if (!subs) continue;
      for (const s of Object.values(subs)) {
        if (s.is_repeat || priorSlugs.has(s.title_slug)) continue;
        const lcDate = utcSecondsToLeetCodeDateStr(s.timestamp_utc);
        if (lcDate < startDate || lcDate > endDate) continue;
        const existing = seenSlugs.get(s.title_slug);
        if (!existing || s.timestamp_utc < existing.ts) {
          seenSlugs.set(s.title_slug, {
            title: s.title,
            title_slug: s.title_slug,
            url: `https://leetcode.com/problems/${s.title_slug}/`,
            lc_date: lcDate,
            ts: s.timestamp_utc,
          });
        }
      }
    }

    const firstTimeProblems = Array.from(seenSlugs.values());
    const activeDays = new Set(firstTimeProblems.map((p) => p.lc_date));
    const todayCount = firstTimeProblems.filter((p) => p.lc_date === todayDate).length;

    const problems = firstTimeProblems
      .sort((a, b) => b.ts - a.ts)
      .map(({ title, title_slug, url, lc_date }) => ({ title, title_slug, url, lc_date }));

    rawRows.push({
      name: member.name,
      username: member.username,
      id_label: ids.join(" / "),
      unique_count: problems.length,
      active_days: activeDays.size,
      today_unique_count: todayCount,
      problems,
    });
  }

  rawRows.sort((a, b) => {
    if (b.unique_count !== a.unique_count) return b.unique_count - a.unique_count;
    if (b.active_days !== a.active_days) return b.active_days - a.active_days;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });

  return {
    start_date: startDate,
    end_date: endDate,
    window_days: windowDays,
    days_elapsed: daysElapsed,
    days_remaining: daysRemaining,
    entries: rawRows.map((row, idx) => ({ rank: idx + 1, ...row })),
  };
}

export async function getCodeforcesContestsCached(
  cohort: readonly CohortMember[]
): Promise<CodeforcesContestLeaderboard[]> {
  const store = trackerStore();
  const cached = (await store.get("codeforces_contests_meta", { type: "json" })) as {
    updated_at_ms?: number;
    boards?: CodeforcesContestLeaderboard[];
  } | null;

  const ageMs = Date.now() - (cached?.updated_at_ms ?? 0);
  if (cached?.boards && Array.isArray(cached.boards) && ageMs >= 0 && ageMs < 15 * 60 * 1000) {
    return cached.boards;
  }

  const fresh = await fetchCodeforcesLeaderboards(cohort, 4);
  if (fresh.length > 0) {
    await store.setJSON("codeforces_contests_meta", {
      updated_at_ms: Date.now(),
      boards: fresh,
    });
    return fresh;
  }
  return cached?.boards ?? [];
}

export async function getRecentContestsMetaCached(): Promise<PastContestMeta[]> {
  const store = trackerStore();
  const cached = (await store.get("past_contests_meta", { type: "json" })) as {
    updated_at_ms?: number;
    contests?: PastContestMeta[];
  } | null;

  const ageMs = Date.now() - (cached?.updated_at_ms ?? 0);
  if (cached?.contests && Array.isArray(cached.contests) && ageMs >= 0 && ageMs < 15 * 60 * 1000) {
    return cached.contests;
  }

  const fresh = await fetchRecentContestsMeta(4);
  if (fresh.length > 0) {
    await store.setJSON("past_contests_meta", {
      updated_at_ms: Date.now(),
      contests: fresh,
    });
    return fresh;
  }
  return cached?.contests ?? [];
}

function evaluateIdInContest(
  contest: PastContestMeta,
  acSubs: Record<string, StoredSubmission> | null,
  allSubs: Record<string, RecentSubmissionRaw> | null
): {
  score: number;
  problems_solved: number;
  penalties: number;
  finish_time_seconds: number;
} | null {
  const start = contest.start_time;
  const end = start + contest.duration;
  const creditBySlug = new Map(contest.questions.map((q) => [q.title_slug, q.credit]));
  const firstAcBySlug = new Map<string, number>();

  for (const s of Object.values(acSubs ?? {})) {
    if (s.timestamp_utc >= start && s.timestamp_utc <= end && creditBySlug.has(s.title_slug)) {
      const prev = firstAcBySlug.get(s.title_slug);
      if (prev === undefined || s.timestamp_utc < prev) {
        firstAcBySlug.set(s.title_slug, s.timestamp_utc);
      }
    }
  }
  for (const s of Object.values(allSubs ?? {})) {
    if (
      s.status_display === "Accepted" &&
      s.timestamp_utc >= start &&
      s.timestamp_utc <= end &&
      creditBySlug.has(s.title_slug)
    ) {
      const prev = firstAcBySlug.get(s.title_slug);
      if (prev === undefined || s.timestamp_utc < prev) {
        firstAcBySlug.set(s.title_slug, s.timestamp_utc);
      }
    }
  }

  if (firstAcBySlug.size === 0) return null;

  let penalties = 0;
  for (const s of Object.values(allSubs ?? {})) {
    const firstAc = firstAcBySlug.get(s.title_slug);
    if (
      firstAc !== undefined &&
      s.timestamp_utc >= start &&
      s.timestamp_utc < firstAc &&
      s.status_display !== "Accepted"
    ) {
      penalties += 1;
    }
  }

  let score = 0;
  let maxAc = start;
  for (const [slug, acTs] of firstAcBySlug.entries()) {
    score += creditBySlug.get(slug) ?? 0;
    if (acTs > maxAc) maxAc = acTs;
  }

  return {
    score,
    problems_solved: firstAcBySlug.size,
    penalties,
    finish_time_seconds: maxAc - start + penalties * 300,
  };
}

export function buildRecentContestLeaderboards(
  cohort: readonly CohortMember[],
  contestByKey: Map<string, StoredContestProfile | null>,
  maxContests: number = 6,
  pastContestsMeta: PastContestMeta[] = [],
  acSubsByKey: Map<string, Record<string, StoredSubmission> | null> = new Map(),
  allSubsByKey: Map<string, Record<string, RecentSubmissionRaw> | null> = new Map()
): RecentContestLeaderboard[] {
  const contestMeta = new Map<string, { title: string; start_time: number }>();
  const contestMembers = new Map<
    string,
    Array<Omit<RecentContestLeaderboardEntry, "cohort_rank">>
  >();

  for (const member of cohort) {
    const bestPerContest = new Map<
      string,
      ContestHistoryEntry & { usedUsername: string }
    >();

    for (const id of getMemberUsernames(member)) {
      const profile = contestByKey.get(id.toLowerCase());
      for (const h of profile?.recent_contests ?? []) {
        contestMeta.set(h.title, { title: h.title, start_time: h.start_time });
        const cur = bestPerContest.get(h.title);
        if (!cur || h.ranking < cur.ranking) {
          bestPerContest.set(h.title, { ...h, usedUsername: id });
        }
      }
    }

    for (const [title, best] of bestPerContest.entries()) {
      const list = contestMembers.get(title) ?? [];
      list.push({
        name: member.name,
        username: best.usedUsername,
        global_rank: best.ranking,
        score: null,
        max_score: null,
        penalties: 0,
        problems_solved: best.problems_solved,
        total_problems: best.total_problems,
        finish_time_seconds: best.finish_time_seconds,
        rating: best.rating,
        trend: best.trend,
      });
      contestMembers.set(title, list);
    }
  }

  const officialLeaderboards: RecentContestLeaderboard[] = Array.from(contestMeta.values()).map(
    (meta) => {
      const raw = contestMembers.get(meta.title) ?? [];
      raw.sort((a, b) => {
        if ((a.global_rank ?? 99999999) !== (b.global_rank ?? 99999999)) {
          return (a.global_rank ?? 99999999) - (b.global_rank ?? 99999999);
        }
        if (b.problems_solved !== a.problems_solved) return b.problems_solved - a.problems_solved;
        return a.finish_time_seconds - b.finish_time_seconds;
      });
      const entries: RecentContestLeaderboardEntry[] = raw.map((e, idx) => ({
        cohort_rank: idx + 1,
        ...e,
      }));
      const attendedNames = new Set(entries.map((e) => e.name));
      const notAttended = cohort
        .filter((m) => !attendedNames.has(m.name))
        .map((m) => ({ name: m.name, username: m.username }))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      return {
        title: meta.title,
        start_time: meta.start_time,
        ist_date: utcSecondsToIstDateStr(meta.start_time),
        is_provisional: false,
        total_cohort: cohort.length,
        attended_count: entries.length,
        entries,
        not_attended: notAttended,
      };
    }
  );

  // Add live calculated leaderboards for recently finished contests not yet finalized in userContestRankingHistory
  const officialTitles = new Set(officialLeaderboards.map((b) => b.title));
  const provisionalLeaderboards: RecentContestLeaderboard[] = [];

  for (const contest of pastContestsMeta) {
    if (officialTitles.has(contest.title)) continue;
    const maxScore = contest.questions.reduce((s, q) => s + q.credit, 0);
    const totalProblems = contest.questions.length || 4;
    const rawEntries: Array<Omit<RecentContestLeaderboardEntry, "cohort_rank">> = [];

    for (const member of cohort) {
      let bestId = member.username;
      let bestEval: ReturnType<typeof evaluateIdInContest> = null;

      for (const id of getMemberUsernames(member)) {
        const k = id.toLowerCase();
        const ev = evaluateIdInContest(
          contest,
          acSubsByKey.get(k) ?? null,
          allSubsByKey.get(k) ?? null
        );
        if (!ev) continue;
        if (
          !bestEval ||
          ev.score > bestEval.score ||
          (ev.score === bestEval.score && ev.problems_solved > bestEval.problems_solved) ||
          (ev.score === bestEval.score &&
            ev.problems_solved === bestEval.problems_solved &&
            ev.finish_time_seconds < bestEval.finish_time_seconds)
        ) {
          bestEval = ev;
          bestId = id;
        }
      }

      if (bestEval) {
        rawEntries.push({
          name: member.name,
          username: bestId,
          global_rank: null,
          score: bestEval.score,
          max_score: maxScore,
          penalties: bestEval.penalties,
          problems_solved: bestEval.problems_solved,
          total_problems: totalProblems,
          finish_time_seconds: bestEval.finish_time_seconds,
          rating: null,
          trend: null,
        });
      }
    }

    if (rawEntries.length > 0) {
      rawEntries.sort((a, b) => {
        if ((b.score ?? 0) !== (a.score ?? 0)) return (b.score ?? 0) - (a.score ?? 0);
        if (b.problems_solved !== a.problems_solved) return b.problems_solved - a.problems_solved;
        return a.finish_time_seconds - b.finish_time_seconds;
      });
      const entries = rawEntries.map((e, idx) => ({ cohort_rank: idx + 1, ...e }));
      const attendedNames = new Set(entries.map((e) => e.name));
      const notAttended = cohort
        .filter((m) => !attendedNames.has(m.name))
        .map((m) => ({ name: m.name, username: m.username }))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      provisionalLeaderboards.push({
        title: contest.title,
        start_time: contest.start_time,
        ist_date: utcSecondsToIstDateStr(contest.start_time),
        is_provisional: true,
        total_cohort: cohort.length,
        attended_count: entries.length,
        entries,
        not_attended: notAttended,
      });
    }
  }

  return [...provisionalLeaderboards, ...officialLeaderboards]
    .sort((a, b) => b.start_time - a.start_time)
    .slice(0, maxContests);
}

async function computeTodayCohortProgress(todayStr: string) {
  const allIds = Array.from(
    new Set(FIXED_COHORT.flatMap((m) => getMemberUsernames(m).map((u) => u.toLowerCase())))
  );
  const allCfHandles = Array.from(
    new Set(
      FIXED_COHORT.map((m) => m.cf_handle?.trim().toLowerCase()).filter(
        (h): h is string => Boolean(h)
      )
    )
  );

  const store = trackerStore();
  const snapKeys = allIds.map((k) => `snapshot/${todayStr}/${k}`);
  const cfSnapKeys = allCfHandles.map((h) => `cf_snap/${todayStr}/${h}`);
  const contestKeys = allIds.map((k) => `contest/${k}`);
  const acSubKeys = allIds.map((k) => `user_subs/${k}`);
  const allSubKeys = allIds.map((k) => `user_all_subs/${k}`);

  const [prefetched, pastContestsMeta, codeforcesLeaderboards] = await Promise.all([
    store.getManyJson([
      "meta_today",
      ...snapKeys,
      ...cfSnapKeys,
      ...contestKeys,
      ...acSubKeys,
      ...allSubKeys,
    ]),
    getRecentContestsMetaCached(),
    getCodeforcesContestsCached(FIXED_COHORT),
  ]);

  const metaToday = prefetched.get("meta_today") as {
    last_global_refresh_ist?: string | null;
  } | null;
  const lastGlobalRefresh = metaToday?.last_global_refresh_ist ?? null;

  const snapsByKey = new Map<string, DailySnapshot | null>();
  const cfSnapsByKey = new Map<string, CfDailySnapshot | null>();
  const contestByKey = new Map<string, StoredContestProfile | null>();
  const acSubsByKey = new Map<string, Record<string, StoredSubmission> | null>();
  const allSubsByKey = new Map<string, Record<string, RecentSubmissionRaw> | null>();
  allIds.forEach((k) => {
    snapsByKey.set(k, (prefetched.get(`snapshot/${todayStr}/${k}`) as DailySnapshot | null) ?? null);
    contestByKey.set(
      k,
      (prefetched.get(`contest/${k}`) as StoredContestProfile | null) ?? null
    );
    acSubsByKey.set(
      k,
      (prefetched.get(`user_subs/${k}`) as Record<string, StoredSubmission> | null) ?? null
    );
    allSubsByKey.set(
      k,
      (prefetched.get(`user_all_subs/${k}`) as Record<string, RecentSubmissionRaw> | null) ?? null
    );
  });
  allCfHandles.forEach((h) => {
    cfSnapsByKey.set(
      h,
      (prefetched.get(`cf_snap/${todayStr}/${h}`) as CfDailySnapshot | null) ?? null
    );
  });

  let completedCount = 0;
  let pendingCount = 0;
  let unavailableCount = 0;
  let incompleteCount = 0;
  let unfetchedCount = 0;
  let contestUnfetchedCount = 0;

  const baseRecords = FIXED_COHORT.map((member) => {
    const bestDaily = pickBestSnapshot(member, snapsByKey);
    const bestContest = pickBestContestProfile(member, contestByKey);

    if (bestDaily.anyUnfetched) unfetchedCount += 1;
    if (!bestContest.allFetched) contestUnfetchedCount += 1;

    const snap = bestDaily.snapshot;
    const cfHandle = member.cf_handle?.trim() || null;
    const cfSnap = cfHandle ? (cfSnapsByKey.get(cfHandle.toLowerCase()) ?? null) : null;
    if (cfHandle && !cfSnap) unfetchedCount += 1;
    const contest = bestContest.profile;

    const contestFields = {
      contest_username: bestContest.username,
      contest_fetched: bestContest.allFetched,
      contest_rated: Boolean(contest?.rated),
      contest_rating: contest?.rating ?? null,
      contest_global_ranking: contest?.global_ranking ?? null,
      contest_total_participants: contest?.total_participants ?? null,
      contest_top_percentage: contest?.top_percentage ?? null,
      contest_attended: contest?.attended_contests ?? 0,
      contest_badge: contest?.badge ?? null,
      contest_updated_ist: contest?.last_updated_ist ?? null,
    };

    const combined = combinePlatformDailyCounts({
      lcCount: snap?.distinct_count ?? null,
      cfCount: cfSnap?.distinct_count ?? null,
      hasCfHandle: Boolean(cfHandle),
      lcProblems: snap?.solved_problems ?? [],
      cfProblems: cfSnap?.solved_problems ?? [],
      target: DAILY_TARGET,
    });

    const ukey = member.username.toLowerCase();
    const combinedUpdatedIso = latestIsoString(snap?.last_updated_ist, cfSnap?.last_updated_ist);
    const combinedAttemptIso = latestIsoString(snap?.last_attempt_ist, cfSnap?.last_attempt_ist);
    const combinedError = snap?.error_message ?? cfSnap?.error_message ?? null;

    if (combined.questions_solved === null) {
      unavailableCount += 1;
      return {
        name: member.name,
        username: bestDaily.username,
        primary_username: member.username,
        alt_usernames: member.alt_usernames ?? [],
        username_key: ukey,
        cf_handle: cfHandle,
        cf_fetched: cfHandle ? Boolean(cfSnap) : true,
        cf_last_attempt_ist: cfSnap?.last_attempt_ist ?? null,
        cf_last_updated_ist: cfSnap?.last_updated_ist ?? null,
        lc_solved: null as number | null,
        cf_solved: cfHandle ? null : 0,
        questions_solved: null as number | null,
        target: DAILY_TARGET,
        status: "Data Unavailable" as const,
        fetch_status: snap?.fetch_status ?? "unfetched",
        is_incomplete: false,
        solved_problems: [] as SolvedProblem[],
        last_updated_ist: combinedUpdatedIso,
        last_attempt_ist: combinedAttemptIso,
        error_message:
          combinedError ?? `Not yet fetched for ${todayStr}. Fetching live data...`,
        ...contestFields,
      };
    }

    const status = combined.status as "Completed" | "Pending";
    if (status === "Completed") completedCount += 1;
    else pendingCount += 1;

    if (snap?.is_incomplete) incompleteCount += 1;

    return {
      name: member.name,
      username: bestDaily.username,
      primary_username: member.username,
      alt_usernames: member.alt_usernames ?? [],
      username_key: ukey,
      cf_handle: cfHandle,
      cf_fetched: cfHandle ? Boolean(cfSnap) : true,
      cf_last_attempt_ist: cfSnap?.last_attempt_ist ?? null,
      cf_last_updated_ist: cfSnap?.last_updated_ist ?? null,
      lc_solved: combined.lc_solved,
      cf_solved: combined.cf_solved,
      questions_solved: combined.questions_solved,
      target: DAILY_TARGET,
      status,
      fetch_status: snap?.fetch_status ?? (cfSnap?.fetch_status === "ok" ? "ok" : "error"),
      is_incomplete: Boolean(snap?.is_incomplete),
      solved_problems: combined.solved_problems,
      last_updated_ist: combinedUpdatedIso,
      last_attempt_ist: combinedAttemptIso,
      error_message: combinedError,
      ...contestFields,
    };
  });

  const ratedSorted = baseRecords
    .filter((r) => r.contest_rated && r.contest_rating !== null)
    .sort((a, b) => {
      if ((b.contest_rating ?? 0) !== (a.contest_rating ?? 0)) {
        return (b.contest_rating ?? 0) - (a.contest_rating ?? 0);
      }
      if ((a.contest_global_ranking ?? 99999999) !== (b.contest_global_ranking ?? 99999999)) {
        return (a.contest_global_ranking ?? 99999999) - (b.contest_global_ranking ?? 99999999);
      }
      return b.contest_attended - a.contest_attended;
    });

  const cohortRankMap = new Map<string, number>();
  ratedSorted.forEach((r, i) => cohortRankMap.set(r.username_key, i + 1));

  const records = baseRecords.map((r) => ({
    ...r,
    cohort_contest_rank: cohortRankMap.get(r.username_key) ?? null,
  }));

  const ratedCount = ratedSorted.length;
  const topRating = ratedCount > 0 ? ratedSorted[0].contest_rating : null;
  const avgRating =
    ratedCount > 0
      ? Math.round(
          ratedSorted.reduce((sum, r) => sum + (r.contest_rating ?? 0), 0) / ratedCount
        )
      : null;
  const badgedCount = ratedSorted.filter((r) => Boolean(r.contest_badge)).length;

  const totalParticipants = records.length;
  const completionPct =
    totalParticipants > 0
      ? Math.round((completedCount / totalParticipants) * 1000) / 10
      : 0;

  const recentContestsLeaderboards = buildRecentContestLeaderboards(
    FIXED_COHORT,
    contestByKey,
    6,
    pastContestsMeta,
    acSubsByKey,
    allSubsByKey
  );

  const thirtyDayUnique = buildThirtyDayUniqueLeaderboard(
    FIXED_COHORT,
    acSubsByKey,
    THIRTY_DAY_START_DATE,
    THIRTY_DAY_WINDOW_DAYS,
    todayStr
  );

  const uniqueByName = new Map(thirtyDayUnique.entries.map((e) => [e.name, e]));
  const enrichedRecords = records.map((r) => {
    const u = uniqueByName.get(r.name);
    return {
      ...r,
      unique_30d_count: u?.unique_count ?? 0,
      unique_30d_active_days: u?.active_days ?? 0,
    };
  });

  return {
    ist_date: todayStr,
    target: DAILY_TARGET,
    last_global_refresh_ist: lastGlobalRefresh,
    unfetched_count: unfetchedCount,
    contest_unfetched_count: contestUnfetchedCount,
    summary: {
      total_participants: totalParticipants,
      completed_count: completedCount,
      pending_count: pendingCount,
      unavailable_count: unavailableCount,
      incomplete_count: incompleteCount,
      completion_percentage: completionPct,
    },
    contest_summary: {
      rated_count: ratedCount,
      unrated_count: totalParticipants - ratedCount,
      top_rating: topRating,
      avg_rating: avgRating,
      badged_count: badgedCount,
    },
    recent_contests_leaderboards: recentContestsLeaderboards,
    codeforces_contests_leaderboards: codeforcesLeaderboards,
    thirty_day_unique: thirtyDayUnique,
    records: enrichedRecords,
  };
}

const PUBLISHED_STATE_PREFIX = "published_state";

export async function publishTodayCohortSnapshot(
  todayStr: string = getLeetCodeTodayStr()
) {
  const snapshot = await computeTodayCohortProgress(todayStr);
  await trackerStore().setJSON(`${PUBLISHED_STATE_PREFIX}/${todayStr}`, snapshot);
  await invalidateCohortStateCache();
  await setCohortStateCache(todayStr, snapshot, 15 * 60);
  return snapshot;
}

export async function getTodayCohortProgress() {
  const todayStr = getLeetCodeTodayStr();
  const cached = await getCohortStateCache<Awaited<ReturnType<typeof computeTodayCohortProgress>>>(
    todayStr
  );
  if (cached) {
    return cached;
  }

  // Always serve the single shared 15-minute published snapshot when available
  // so every user sees identical data with zero mid-sync updates.
  const published = (await trackerStore().get(`${PUBLISHED_STATE_PREFIX}/${todayStr}`, {
    type: "json",
  })) as Awaited<ReturnType<typeof computeTodayCohortProgress>> | null;
  if (published) {
    await setCohortStateCache(todayStr, published, 15 * 60);
    return published;
  }

  // Initial UTC-day fallback before the first 15-minute cron publish completes
  const fresh = await computeTodayCohortProgress(todayStr);
  await setCohortStateCache(todayStr, fresh, 30);
  return fresh;
}
