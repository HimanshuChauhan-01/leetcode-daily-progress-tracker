import type { Config } from "@netlify/functions";
import { COHORT_MEMBER_MAP, DAILY_TARGET, getMemberUsernames } from "../lib/cohort.ts";
import { getIstNowIso, getLeetCodeTodayStr } from "../lib/date.ts";
import { fetchUserSubmissions } from "../lib/leetcode.ts";
import {
  applyFetchResult,
  getContestProfile,
  getSnapshot,
  setLastGlobalRefresh,
} from "../lib/store.ts";

const SERVER_COOLDOWN_SECONDS = 60;

async function refreshSingleId(id: string, todayStr: string) {
  const ukey = id.toLowerCase();
  const [existing, contest] = await Promise.all([
    getSnapshot(ukey, todayStr),
    getContestProfile(ukey),
  ]);

  if (
    existing &&
    contest?.fetched &&
    Array.isArray(contest.recent_contests) &&
    (existing.fetch_status === "ok" || existing.fetch_status === "incomplete") &&
    existing.last_attempt_ist
  ) {
    const ageSec = (Date.now() - Date.parse(existing.last_attempt_ist)) / 1000;
    if (Number.isFinite(ageSec) && ageSec >= 0 && ageSec < SERVER_COOLDOWN_SECONDS) {
      return {
        username: existing.username_display,
        ok: true,
        skipped_cached: true,
        preserved_cache: false,
        distinct_count: existing.distinct_count,
        status:
          existing.distinct_count !== null && existing.distinct_count >= DAILY_TARGET
            ? "Completed"
            : "Pending",
        is_incomplete: existing.is_incomplete,
        error_message: existing.error_message,
        contest_ranking: contest.rated
          ? {
              attended_contests: contest.attended_contests,
              rating: contest.rating,
              global_ranking: contest.global_ranking,
              total_participants: contest.total_participants,
              top_percentage: contest.top_percentage,
              badge: contest.badge,
            }
          : null,
      };
    }
  }

  const fetchResult = await fetchUserSubmissions(id);
  const outcome = await applyFetchResult(id, fetchResult, todayStr);
  return {
    ...outcome,
    skipped_cached: false,
    error_type: fetchResult.error_type,
  };
}

export default async (req: Request) => {
  try {
    const body = (await req.json()) as {
      username?: string;
      mark_global_refresh?: boolean;
    };

    const rawUsername = (body?.username ?? "").trim();
    if (!rawUsername) {
      return Response.json({ error: "username is required." }, { status: 400 });
    }

    const member = COHORT_MEMBER_MAP.get(rawUsername.toLowerCase());
    if (!member) {
      return Response.json(
        { error: "Read-only panel: username is not in the registered cohort." },
        { status: 403 }
      );
    }

    const todayStr = getLeetCodeTodayStr();
    const ids = getMemberUsernames(member);
    const outcomes = await Promise.all(ids.map((id) => refreshSingleId(id, todayStr)));

    if (body.mark_global_refresh) {
      await setLastGlobalRefresh(getIstNowIso());
    }

    // Return the best daily outcome across the member's IDs
    const best = outcomes.reduce((acc, cur) => {
      if ((cur.distinct_count ?? -1) > (acc.distinct_count ?? -1)) return cur;
      return acc;
    }, outcomes[0]);

    return Response.json({
      ...best,
      ids_checked: ids,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to refresh participant.";
    return Response.json({ error: message }, { status: 500 });
  }
};

export const config: Config = {
  path: "/api/refresh",
  method: ["POST"],
};
