/**
 * Shared per-participant refresh service used by both Netlify Functions and Vercel Functions.
 */

import { COHORT_MEMBER_MAP, DAILY_TARGET, getMemberUsernames } from "./cohort.ts";
import { fetchCodeforcesUserSubmissions } from "./codeforces.ts";
import { getIstNowIso, getLeetCodeTodayStr } from "./date.ts";
import { fetchUserSubmissions } from "./leetcode.ts";
import {
  applyCodeforcesFetchResult,
  applyFetchResult,
  combinePlatformDailyCounts,
  getCfSnapshot,
  getContestProfile,
  getSnapshot,
  setLastGlobalRefresh,
} from "./store.ts";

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

async function refreshCodeforcesHandle(handle: string, todayStr: string) {
  const cleaned = handle.trim();
  if (!cleaned) return null;
  const hkey = cleaned.toLowerCase();
  const existing = await getCfSnapshot(hkey, todayStr);

  if (existing && existing.fetch_status === "ok" && existing.last_attempt_ist) {
    const ageSec = (Date.now() - Date.parse(existing.last_attempt_ist)) / 1000;
    if (Number.isFinite(ageSec) && ageSec >= 0 && ageSec < SERVER_COOLDOWN_SECONDS) {
      return {
        handle: existing.handle_display,
        ok: true,
        skipped_cached: true,
        preserved_cache: false,
        distinct_count: existing.distinct_count,
        error_message: existing.error_message,
      };
    }
  }

  const cfResult = await fetchCodeforcesUserSubmissions(cleaned);
  const cfOutcome = await applyCodeforcesFetchResult(cleaned, cfResult, todayStr);
  return {
    ...cfOutcome,
    skipped_cached: false,
  };
}

export async function refreshMemberRequest(body: {
  username?: string;
  mark_global_refresh?: boolean;
}): Promise<{ status: number; payload: Record<string, unknown> }> {
  const rawUsername = (body?.username ?? "").trim();
  if (!rawUsername) {
    return { status: 400, payload: { error: "username is required." } };
  }

  const member = COHORT_MEMBER_MAP.get(rawUsername.toLowerCase());
  if (!member) {
    return {
      status: 403,
      payload: { error: "Read-only panel: username is not in the registered cohort." },
    };
  }

  const todayStr = getLeetCodeTodayStr();
  const ids = getMemberUsernames(member);
  const [outcomes, cfOutcome] = await Promise.all([
    Promise.all(ids.map((id) => refreshSingleId(id, todayStr))),
    member.cf_handle
      ? refreshCodeforcesHandle(member.cf_handle, todayStr)
      : Promise.resolve(null),
  ]);

  if (body.mark_global_refresh) {
    await setLastGlobalRefresh(getIstNowIso());
  }

  const best = outcomes.reduce((acc, cur) => {
    if ((cur.distinct_count ?? -1) > (acc.distinct_count ?? -1)) return cur;
    return acc;
  }, outcomes[0]);

  const combined = combinePlatformDailyCounts({
    lcCount: best.distinct_count ?? null,
    cfCount: cfOutcome?.distinct_count ?? null,
    hasCfHandle: Boolean(member.cf_handle),
  });

  return {
    status: 200,
    payload: {
      ...best,
      lc_solved: best.distinct_count,
      cf_solved: combined.cf_solved,
      distinct_count: combined.questions_solved,
      status: combined.status,
      ids_checked: ids,
      cf_handle: member.cf_handle ?? null,
      cf_error: cfOutcome?.error_message ?? null,
    },
  };
}
