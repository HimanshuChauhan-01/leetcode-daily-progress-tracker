import type { Config } from "@netlify/functions";
import { DAILY_TARGET, FIXED_COHORT, getMemberUsernames } from "../lib/cohort.ts";
import { getIstNowIso, getLeetCodeTodayStr } from "../lib/date.ts";
import { fetchUserSubmissions, type RecentSubmissionRaw } from "../lib/leetcode.ts";
import {
  pushDailyProgressToSheet,
  type SheetCodeforcesRow,
  type SheetContestRow,
  type SheetSyncRow,
  type SheetThirtyDayRow,
} from "../lib/sheets_sync.ts";
import {
  THIRTY_DAY_START_DATE,
  THIRTY_DAY_WINDOW_DAYS,
  applyFetchResult,
  buildRecentContestLeaderboards,
  buildThirtyDayUniqueLeaderboard,
  getCodeforcesContestsCached,
  getContestProfile,
  getRecentContestsMetaCached,
  getSnapshot,
  pickBestSnapshot,
  setLastGlobalRefresh,
  type StoredSubmission,
} from "../lib/store.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatFinishSeconds(sec: number): string {
  if (!sec || sec <= 0) return "—";
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}m ${String(rem).padStart(2, "0")}s`;
}

export default async () => {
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

  const nowIso = getIstNowIso();
  await setLastGlobalRefresh(nowIso);

  const [pastContestsMeta, snaps, contests] = await Promise.all([
    getRecentContestsMetaCached(),
    Promise.all(allIds.map((u) => getSnapshot(u.toLowerCase(), todayStr))),
    Promise.all(allIds.map((u) => getContestProfile(u.toLowerCase()))),
  ]);

  const snapMap = new Map(allIds.map((u, idx) => [u.toLowerCase(), snaps[idx]]));
  const contestMap = new Map(allIds.map((u, idx) => [u.toLowerCase(), contests[idx]]));

  // Also load persisted submissions for live provisional contest scoring
  const { getStore } = await import("@netlify/blobs");
  const store = getStore({ name: "leetcode-tracker-v1", consistency: "strong" });
  const [rawAcSubs, rawAllSubs] = await Promise.all([
    Promise.all(
      allIds.map(
        (u) =>
          store.get(`user_subs/${u.toLowerCase()}`, { type: "json" }) as Promise<Record<
            string,
            StoredSubmission
          > | null>
      )
    ),
    Promise.all(
      allIds.map(
        (u) =>
          store.get(`user_all_subs/${u.toLowerCase()}`, { type: "json" }) as Promise<Record<
            string,
            RecentSubmissionRaw
          > | null>
      )
    ),
  ]);
  const acSubsByKey = new Map(allIds.map((u, idx) => [u.toLowerCase(), rawAcSubs[idx]]));
  const allSubsByKey = new Map(allIds.map((u, idx) => [u.toLowerCase(), rawAllSubs[idx]]));

  const sheetRows: SheetSyncRow[] = FIXED_COHORT.map((member) => {
    const bestDaily = pickBestSnapshot(member, snapMap);
    const ids = getMemberUsernames(member);
    return {
      name: member.name,
      username: member.username,
      id_label: ids.join(" / "),
      count: bestDaily.snapshot?.distinct_count ?? null,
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
    last_updated_ist: nowIso,
    rows: sheetRows,
    contest_title: latestBoard?.title ?? null,
    contest_rows: contestRows,
    thirty_day_rows: thirtyDayRows,
    cf_rows: cfRows,
  });
};

// Runs every 15 minutes (UTC) automatically in production
export const config: Config = {
  schedule: "*/15 * * * *",
};
