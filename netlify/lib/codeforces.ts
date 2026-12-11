/**
 * Codeforces public REST API client for cohort contest standings (no ratings shown).
 */

import type { CohortMember } from "./cohort.ts";
import { utcSecondsToIstDateStr } from "./date.ts";

const CF_API_BASE = "https://codeforces.com/api";

export interface CodeforcesContestEntry {
  cohort_rank: number;
  name: string;
  handle: string;
  global_rank: number;
  points: number;
  penalty: number;
  problems_solved: number;
  total_problems: number;
}

export interface CodeforcesContestLeaderboard {
  contest_id: number;
  title: string;
  start_time: number;
  ist_date: string;
  total_with_handle: number;
  attended_count: number;
  entries: CodeforcesContestLeaderboardEntry[];
  not_attended: Array<{ name: string; handle: string }>;
}

export type CodeforcesContestLeaderboardEntry = CodeforcesContestEntry;

interface CfContestRaw {
  id?: number;
  name?: string;
  phase?: string;
  startTimeSeconds?: number;
}

interface CfStandingsRowRaw {
  rank?: number;
  points?: number;
  penalty?: number;
  party?: {
    members?: Array<{ handle?: string }>;
  };
  problemResults?: Array<{ points?: number }>;
}

export async function fetchRecentCodeforcesContests(limit: number = 6): Promise<CfContestRaw[]> {
  try {
    const resp = await fetch(`${CF_API_BASE}/contest.list?gym=false`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as { status?: string; result?: CfContestRaw[] };
    if (data.status !== "OK" || !Array.isArray(data.result)) return [];
    return data.result
      .filter((c) => c.phase === "FINISHED" && typeof c.id === "number" && c.name)
      .slice(0, limit);
  } catch {
    return [];
  }
}

export function buildCodeforcesLeaderboardFromRows(
  contest: { id: number; name: string; start_time: number },
  problemsCount: number,
  rows: CfStandingsRowRaw[],
  cohort: readonly CohortMember[]
): CodeforcesContestLeaderboard {
  const cfMembers = cohort.filter((m) => Boolean(m.cf_handle?.trim()));
  const memberByHandle = new Map<string, CohortMember>();
  for (const m of cfMembers) {
    memberByHandle.set(m.cf_handle!.trim().toLowerCase(), m);
  }

  const bestByMember = new Map<string, Omit<CodeforcesContestEntry, "cohort_rank">>();
  for (const row of rows) {
    const members = row.party?.members ?? [];
    for (const mem of members) {
      const h = mem.handle?.trim();
      if (!h) continue;
      const cohortMem = memberByHandle.get(h.toLowerCase());
      if (!cohortMem) continue;

      const solved = (row.problemResults ?? []).filter((p) => (p.points ?? 0) > 0).length;
      const globalRank = Number(row.rank ?? 99999999);
      const candidate: Omit<CodeforcesContestEntry, "cohort_rank"> = {
        name: cohortMem.name,
        handle: cohortMem.cf_handle!,
        global_rank: globalRank,
        points: Math.round((Number(row.points ?? 0)) * 100) / 100,
        penalty: Number(row.penalty ?? 0),
        problems_solved: solved,
        total_problems: problemsCount,
      };

      const prev = bestByMember.get(cohortMem.name);
      if (!prev || candidate.global_rank < prev.global_rank) {
        bestByMember.set(cohortMem.name, candidate);
      }
    }
  }

  const sorted = Array.from(bestByMember.values()).sort((a, b) => {
    if (a.global_rank !== b.global_rank) return a.global_rank - b.global_rank;
    if (b.problems_solved !== a.problems_solved) return b.problems_solved - a.problems_solved;
    return b.points - a.points;
  });

  const entries: CodeforcesContestLeaderboardEntry[] = sorted.map((e, i) => ({
    cohort_rank: i + 1,
    ...e,
  }));

  const attendedNames = new Set(entries.map((e) => e.name));
  const notAttended = cfMembers
    .filter((m) => !attendedNames.has(m.name))
    .map((m) => ({ name: m.name, handle: m.cf_handle! }))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

  return {
    contest_id: contest.id,
    title: contest.name,
    start_time: contest.start_time,
    ist_date: contest.start_time ? utcSecondsToIstDateStr(contest.start_time) : "",
    total_with_handle: cfMembers.length,
    attended_count: entries.length,
    entries,
    not_attended: notAttended,
  };
}

export async function fetchCodeforcesLeaderboards(
  cohort: readonly CohortMember[],
  maxContests: number = 4
): Promise<CodeforcesContestLeaderboard[]> {
  const recent = await fetchRecentCodeforcesContests(8);
  const boards: CodeforcesContestLeaderboard[] = [];

  for (const c of recent) {
    if (boards.length >= maxContests) break;
    const cid = c.id!;
    try {
      const resp = await fetch(`${CF_API_BASE}/contest.standings?contestId=${cid}`, {
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) continue;
      const data = (await resp.json()) as {
        status?: string;
        result?: {
          problems?: unknown[];
          rows?: CfStandingsRowRaw[];
        };
      };
      if (data.status !== "OK" || !data.result?.rows) continue;

      const board = buildCodeforcesLeaderboardFromRows(
        {
          id: cid,
          name: String(c.name),
          start_time: Number(c.startTimeSeconds ?? 0),
        },
        data.result.problems?.length ?? 6,
        data.result.rows,
        cohort
      );
      if (board.attended_count > 0) {
        boards.push(board);
      }
    } catch {
      // Skip failing individual contest fetch
    }
  }

  return boards;
}
