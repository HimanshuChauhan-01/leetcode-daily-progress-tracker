/**
 * Shared scheduled cohort sync logic used by both Netlify Cron and Vercel Schedules.
 */

import { DAILY_TARGET, FIXED_COHORT, getMemberUsernames } from "./cohort.ts";
import { fetchCodeforcesUserSubmissions } from "./codeforces.ts";
import { getIstNowIso, getLeetCodeTodayStr } from "./date.ts";
import { fetchUserSubmissions, type RecentSubmissionRaw } from "./leetcode.ts";
import {
  pushDailyProgressToSheet,
  type SheetCodeforcesRow,
  type SheetContestRow,
  type SheetSyncRow,
  type SheetThirtyDayRow,
} from "./sheets_sync.ts";
import {
  THIRTY_DAY_START_DATE,
  THIRTY_DAY_WINDOW_DAYS,
  applyCodeforcesFetchResult,
  applyFetchResult,
  buildRecentContestLeaderboards,
  buildThirtyDayUniqueLeaderboard,
  combinePlatformDailyCounts,
  getCfSnapshot,
  getCodeforcesContestsCached,
  getRecentContestsMetaCached,
  pickBestSnapshot,
  publishTodayCohortSnapshot,
  setLastGlobalRefresh,
  trackerStore,
  type CfDailySnapshot,
  type DailySnapshot,
  type StoredContestProfile,
  type StoredSubmission,
} from "./store.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatFinishSeconds(sec: number): string {
  if (!sec || sec <= 0) return "—";
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}m ${String(rem).padStart(2, "0")}s`;
}

export async function runScheduledCohortSync(): Promise<{
  todayStr: string;
  lcSyncedCount: number;
  cfSyncedCount: number;
}> {
  const todayStr = getLeetCodeTodayStr();
  const allIds = Array.from(
    new Set(FIXED_COHORT.flatMap((m) => getMemberUsernames(m)))
  );
  const batchSize = 6;

  for (let i = 0; i < allIds.length; i += batchSize) {
    const batch = allIds.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (uid) => {
        const res = await fetchUserSubmissions(uid);
        await applyFetchResult(uid, res, todayStr);
      })
    );
    if (i + batchSize < allIds.length) {
      await sleep(150);
    }
  }

  // Sequentially refresh all Codeforces handles (500ms apart) so every cohort member
  // updates once per 15-minute cycle without exceeding Codeforces rate limits.
  const allCfHandles = Array.from(
    new Set(
      FIXED_COHORT.map((m) => m.cf_handle?.trim()).filter((h): h is string => Boolean(h))
    )
  );
  const existingCfSnaps = await Promise.all(
    allCfHandles.map((h) => getCfSnapshot(h.toLowerCase(), todayStr))
  );
  const prioritizedCfHandles = allCfHandles
    .map((handle, idx) => ({ handle, snap: existingCfSnaps[idx] }))
    .sort((a, b) => {
      if (!a.snap && b.snap) return -1;
      if (a.snap && !b.snap) return 1;
      const aMs = a.snap?.last_attempt_ist ? Date.parse(a.snap.last_attempt_ist) : 0;
      const bMs = b.snap?.last_attempt_ist ? Date.parse(b.snap.last_attempt_ist) : 0;
      return (Number.isFinite(aMs) ? aMs : 0) - (Number.isFinite(bMs) ? bMs : 0);
    });

  for (let i = 0; i < prioritizedCfHandles.length; i++) {
    const cfRes = await fetchCodeforcesUserSubmissions(prioritizedCfHandles[i].handle);
    await applyCodeforcesFetchResult(prioritizedCfHandles[i].handle, cfRes, todayStr);
    if (i < prioritizedCfHandles.length - 1) {
      await sleep(500);
    }
  }

  const publishedAtIso = getIstNowIso();
  await setLastGlobalRefresh(publishedAtIso);
  await publishTodayCohortSnapshot(todayStr);

  const store = trackerStore();
  const lcKeys = allIds.map((u) => u.toLowerCase());
  const cfKeys = allCfHandles.map((h) => h.toLowerCase());

  const [pastContestsMeta, prefetched] = await Promise.all([
    getRecentContestsMetaCached(),
    store.getManyJson([
      ...lcKeys.map((k) => `snapshot/${todayStr}/${k}`),
      ...cfKeys.map((h) => `cf_snap/${todayStr}/${h}`),
      ...lcKeys.map((k) => `contest/${k}`),
      ...lcKeys.map((k) => `user_subs/${k}`),
      ...lcKeys.map((k) => `user_all_subs/${k}`),
    ]),
  ]);

  const snapMap = new Map(
    lcKeys.map((k) => [k, (prefetched.get(`snapshot/${todayStr}/${k}`) as DailySnapshot | null) ?? null])
  );
  const cfSnapMap = new Map(
    cfKeys.map((h) => [h, (prefetched.get(`cf_snap/${todayStr}/${h}`) as CfDailySnapshot | null) ?? null])
  );
  const contestMap = new Map(
    lcKeys.map((k) => [k, (prefetched.get(`contest/${k}`) as StoredContestProfile | null) ?? null])
  );
  const acSubsByKey = new Map(
    lcKeys.map((k) => [k, (prefetched.get(`user_subs/${k}`) as Record<string, StoredSubmission> | null) ?? null])
  );
  const allSubsByKey = new Map(
    lcKeys.map((k) => [k, (prefetched.get(`user_all_subs/${k}`) as Record<string, RecentSubmissionRaw> | null) ?? null])
  );

  const sheetRows: SheetSyncRow[] = FIXED_COHORT.map((member) => {
    const bestDaily = pickBestSnapshot(member, snapMap);
    const cfHandle = member.cf_handle?.trim() || null;
    const cfSnap = cfHandle ? (cfSnapMap.get(cfHandle.toLowerCase()) ?? null) : null;
    const combined = combinePlatformDailyCounts({
      lcCount: bestDaily.snapshot?.distinct_count ?? null,
      cfCount: cfSnap?.distinct_count ?? null,
      hasCfHandle: Boolean(cfHandle),
      target: DAILY_TARGET,
    });
    const ids = getMemberUsernames(member);
    return {
      name: member.name,
      username: member.username,
      id_label: ids.join(" / "),
      count: combined.questions_solved,
    };
  });

  const boards = buildRecentContestLeaderboards(
    FIXED_COHORT,
    contestMap,
    1,
    pastContestsMeta,
    acSubsByKey,
    allSubsByKey
  );
  const latestBoard = boards[0] ?? null;
  const contestRows: SheetContestRow[] = latestBoard
    ? [
        ...latestBoard.entries.map((e) => {
          const scoreOrRank =
            e.global_rank !== null
              ? `#${e.global_rank}`
              : `${e.score ?? 0}/${e.max_score ?? 19} pts`;
          const penNote = e.penalties > 0 ? ` (${e.penalties} wrong)` : "";
          return {
            cohort_rank: e.cohort_rank,
            name: e.name,
            username: e.username,
            contest_title: latestBoard.title,
            problems_solved_label: `${e.problems_solved}/${e.total_problems}`,
            score_or_rank_label: scoreOrRank,
            finish_time_label: `${formatFinishSeconds(e.finish_time_seconds)}${penNote}`,
            attendance_status: "Attended" as const,
          };
        }),
        ...latestBoard.not_attended.map((m) => ({
          cohort_rank: null,
          name: m.name,
          username: m.username,
          contest_title: latestBoard.title,
          problems_solved_label: "0/4",
          score_or_rank_label: "—",
          finish_time_label: "—",
          attendance_status: "Did Not Attend" as const,
        })),
      ]
    : [];

  const thirtyDay = buildThirtyDayUniqueLeaderboard(
    FIXED_COHORT,
    acSubsByKey,
    THIRTY_DAY_START_DATE,
    THIRTY_DAY_WINDOW_DAYS,
    todayStr
  );
  const thirtyDayRows: SheetThirtyDayRow[] = thirtyDay.entries.map((e) => ({
    rank: e.rank,
    name: e.name,
    id_label: e.id_label,
    start_date: thirtyDay.start_date,
    end_date: thirtyDay.end_date,
    unique_count: e.unique_count,
    active_days: e.active_days,
    today_unique_count: e.today_unique_count,
    problems_preview: e.problems.slice(0, 15).map((p) => p.title).join(", "),
  }));

  const cfBoards = await getCodeforcesContestsCached(FIXED_COHORT);
  const latestCf = cfBoards[0] ?? null;
  const cfRows: SheetCodeforcesRow[] = latestCf
    ? [
        ...latestCf.entries.map((e) => ({
          cohort_rank: e.cohort_rank,
          name: e.name,
          handle: e.handle,
          contest_title: latestCf.title,
          problems_solved_label: `${e.problems_solved}/${e.total_problems}`,
          global_rank_label: `#${e.global_rank}`,
          points_label: `${e.points}`,
          attendance_status: "Attended" as const,
        })),
        ...latestCf.not_attended.map((m) => ({
          cohort_rank: null,
          name: m.name,
          handle: m.handle,
          contest_title: latestCf.title,
          problems_solved_label: "0",
          global_rank_label: "—",
          points_label: "—",
          attendance_status: "Did Not Attend" as const,
        })),
      ]
    : [];

  await pushDailyProgressToSheet({
    ist_date: todayStr,
    target: DAILY_TARGET,
    last_updated_ist: publishedAtIso,
    rows: sheetRows,
    contest_title: latestBoard?.title ?? null,
    contest_rows: contestRows,
    thirty_day_rows: thirtyDayRows,
    cf_rows: cfRows,
  });

  return {
    todayStr,
    lcSyncedCount: allIds.length,
    cfSyncedCount: prioritizedCfHandles.length,
  };
}
