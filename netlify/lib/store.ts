/**
 * Persistent storage and Today-only (IST) + Real-Time Contest Ranking aggregation using Netlify Blobs.
 * Supports dual LeetCode IDs per participant, selecting the best of the two for both daily solves and contest ranking.
 */

import { getStore } from "@netlify/blobs";
import {
  COHORT_KEY_MAP,
  DAILY_TARGET,
  FIXED_COHORT,
  getMemberUsernames,
  type CohortMember,
} from "./cohort.ts";
import {
  fetchCodeforcesLeaderboards,
  type CodeforcesContestLeaderboard,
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
  RECENT_AC_LIMIT,
  fetchRecentContestsMeta,
  type ContestHistoryEntry,
  type ContestRankingInfo,
  type FetchUserResult,
  type PastContestMeta,
  type RecentSubmissionRaw,
} from "./leetcode.ts";

const STORE_NAME = "leetcode-tracker-v1";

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

function trackerStore() {
  return getStore({ name: STORE_NAME, consistency: "strong" });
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
  const [storedMapRaw, storedAllRaw, prevLifetimeRaw] = await Promise.all([
    store.get(subsKey, { type: "json" }),
    store.get(allSubsKey, { type: "json" }),
    store.get(lifetimeKey, { type: "json" }),
  ]);
  const storedMap = (storedMapRaw as Record<string, StoredSubmission> | null) ?? {};
  const storedAllMap = (storedAllRaw as Record<string, RecentSubmissionRaw> | null) ?? {};
  const prevLifetime = prevLifetimeRaw as {
    last_total?: number | null;
    last_checked_utc?: number;
  } | null;

  const noLifetimeIncrease =
    result.lifetime_solved !== null &&
    typeof prevLifetime?.last_total === "number" &&
    result.lifetime_solved <= prevLifetime.last_total;

  for (const s of result.recent_ac_submissions) {
    const existing = storedMap[s.submission_id];
    const isNewSincePrevCheck =
      !existing &&
      typeof prevLifetime?.last_checked_utc === "number" &&
      s.timestamp_utc > prevLifetime.last_checked_utc;

    storedMap[s.submission_id] = {
      submission_id: s.submission_id,
      title: s.title,
      title_slug: s.title_slug,
      timestamp_utc: s.timestamp_utc,
      ist_date: utcSecondsToLeetCodeDateStr(s.timestamp_utc),
      ist_time: utcSecondsToIstTimeStr(s.timestamp_utc),
      is_repeat: existing?.is_repeat || (noLifetimeIncrease && isNewSincePrevCheck ? true : undefined),
    };
  }
  for (const s of result.recent_submissions ?? []) {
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

  await Promise.all([
    store.setJSON(subsKey, storedMap),
    store.setJSON(allSubsKey, prunedAllMap),
    result.lifetime_solved !== null
      ? store.setJSON(lifetimeKey, {
          last_total: result.lifetime_solved,
          last_checked_utc: Math.max(prevLifetime?.last_checked_utc ?? 0, latestTs),
        })
      : Promise.resolve(),
    saveContestProfile(ukey, result.contest_ranking, result.recent_contests ?? [], nowIso),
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

export async function getTodayCohortProgress() {
  const todayStr = getLeetCodeTodayStr();
  const allIds = Array.from(
    new Set(FIXED_COHORT.flatMap((m) => getMemberUsernames(m).map((u) => u.toLowerCase())))
  );

  const store = trackerStore();
  const [
    lastGlobalRefresh,
    pastContestsMeta,
    codeforcesLeaderboards,
    rawSnapshots,
    rawContests,
    rawAcSubs,
    rawAllSubs,
  ] = await Promise.all([
    getLastGlobalRefresh(),
    getRecentContestsMetaCached(),
    getCodeforcesContestsCached(FIXED_COHORT),
    Promise.all(allIds.map((k) => getSnapshot(k, todayStr))),
    Promise.all(allIds.map((k) => getContestProfile(k))),
    Promise.all(
      allIds.map(
        (k) =>
          store.get(`user_subs/${k}`, { type: "json" }) as Promise<Record<
            string,
            StoredSubmission
          > | null>
      )
    ),
    Promise.all(
      allIds.map(
        (k) =>
          store.get(`user_all_subs/${k}`, { type: "json" }) as Promise<Record<
            string,
            RecentSubmissionRaw
          > | null>
      )
    ),
  ]);

  const snapsByKey = new Map<string, DailySnapshot | null>();
  const contestByKey = new Map<string, StoredContestProfile | null>();
  const acSubsByKey = new Map<string, Record<string, StoredSubmission> | null>();
  const allSubsByKey = new Map<string, Record<string, RecentSubmissionRaw> | null>();
  allIds.forEach((k, idx) => {
    snapsByKey.set(k, rawSnapshots[idx]);
    contestByKey.set(k, rawContests[idx]);
    acSubsByKey.set(k, rawAcSubs[idx]);
    allSubsByKey.set(k, rawAllSubs[idx]);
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

    const ukey = member.username.toLowerCase();
    if (!snap || snap.distinct_count === null) {
      unavailableCount += 1;
      return {
        name: member.name,
        username: bestDaily.username,
        primary_username: member.username,
        alt_usernames: member.alt_usernames ?? [],
        username_key: ukey,
        questions_solved: null as number | null,
        target: DAILY_TARGET,
        status: "Data Unavailable" as const,
        fetch_status: snap?.fetch_status ?? "unfetched",
        is_incomplete: false,
        solved_problems: [] as SolvedProblem[],
        last_updated_ist: snap?.last_updated_ist ?? null,
        last_attempt_ist: snap?.last_attempt_ist ?? null,
        error_message:
          snap?.error_message ??
          `Not yet fetched for ${todayStr}. Fetching live data...`,
        ...contestFields,
      };
    }

    const status: "Completed" | "Pending" =
      snap.distinct_count >= DAILY_TARGET ? "Completed" : "Pending";

    if (status === "Completed") completedCount += 1;
    else pendingCount += 1;

    if (snap.is_incomplete) incompleteCount += 1;

    return {
      name: member.name,
      username: bestDaily.username,
      primary_username: member.username,
      alt_usernames: member.alt_usernames ?? [],
      username_key: ukey,
      questions_solved: snap.distinct_count,
      target: DAILY_TARGET,
      status,
      fetch_status: snap.fetch_status,
      is_incomplete: snap.is_incomplete,
      solved_problems: snap.solved_problems ?? [],
      last_updated_ist: snap.last_updated_ist,
      last_attempt_ist: snap.last_attempt_ist,
      error_message: snap.error_message,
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
