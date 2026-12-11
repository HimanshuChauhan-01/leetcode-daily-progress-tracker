/**
 * Server-side LeetCode GraphQL client for Netlify Functions.
 */

import { getLeetCodeYear } from "./date.ts";

export const LEETCODE_GRAPHQL_URL = "https://leetcode.com/graphql";
export const RECENT_AC_LIMIT = 20;

const USER_PROGRESS_QUERY = `
query userDailyProgress($username: String!, $limit: Int!, $year: Int) {
  matchedUser(username: $username) {
    username
    profile {
      realName
      ranking
    }
    userCalendar(year: $year) {
      streak
      totalActiveDays
    }
  }
  userContestRanking(username: $username) {
    attendedContestsCount
    rating
    globalRanking
    totalParticipants
    topPercentage
    badge {
      name
    }
  }
  userContestRankingHistory(username: $username) {
    attended
    trendDirection
    problemsSolved
    totalProblems
    finishTimeInSeconds
    rating
    ranking
    contest {
      title
      startTime
    }
  }
  recentAcSubmissionList(username: $username, limit: $limit) {
    id
    title
    titleSlug
    timestamp
  }
  recentSubmissionList(username: $username, limit: $limit) {
    id
    titleSlug
    statusDisplay
    timestamp
  }
  userProfileUserQuestionProgressV2(userSlug: $username) {
    numAcceptedQuestions {
      count
    }
  }
}
`.trim();

const PAST_CONTESTS_QUERY = `
query {
  pastContests(pageNo: 1, numPerPage: 4) {
    data {
      title
      titleSlug
      startTime
      duration
    }
  }
}
`.trim();

const CONTEST_DETAIL_QUERY = `
query($slug: String!) {
  contest(titleSlug: $slug) {
    title
    titleSlug
    startTime
    duration
    questions {
      title
      titleSlug
      credit
    }
  }
}
`.trim();

export interface LeetCodeSubmission {
  submission_id: string;
  title: string;
  title_slug: string;
  timestamp_utc: number;
}

export interface RecentSubmissionRaw {
  submission_id: string;
  title_slug: string;
  status_display: string;
  timestamp_utc: number;
}

export interface ContestQuestionMeta {
  title: string;
  title_slug: string;
  credit: number;
}

export interface PastContestMeta {
  title: string;
  title_slug: string;
  start_time: number;
  duration: number;
  questions: ContestQuestionMeta[];
}

export interface ContestHistoryEntry {
  title: string;
  start_time: number;
  ranking: number;
  problems_solved: number;
  total_problems: number;
  finish_time_seconds: number;
  rating: number | null;
  trend: string | null;
}

export interface ContestRankingInfo {
  attended_contests: number;
  rating: number;
  global_ranking: number | null;
  total_participants: number | null;
  top_percentage: number | null;
  badge: string | null;
}

export interface FetchUserResult {
  ok: boolean;
  requested_username: string;
  canonical_username: string;
  recent_ac_submissions: LeetCodeSubmission[];
  recent_submissions: RecentSubmissionRaw[];
  contest_ranking: ContestRankingInfo | null;
  recent_contests: ContestHistoryEntry[];
  streak: number | null;
  total_active_days: number | null;
  ranking: number | null;
  lifetime_solved: number | null;
  api_limit_hit: boolean;
  error_type: "invalid_user" | "rate_limit" | "network" | "api_error" | null;
  error_message: string | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeErrorResult(
  requestedUsername: string,
  canonicalUsername: string,
  errorType: NonNullable<FetchUserResult["error_type"]>,
  errorMessage: string
): FetchUserResult {
  return {
    ok: false,
    requested_username: requestedUsername,
    canonical_username: canonicalUsername,
    recent_ac_submissions: [],
    recent_submissions: [],
    contest_ranking: null,
    recent_contests: [],
    streak: null,
    total_active_days: null,
    ranking: null,
    lifetime_solved: null,
    api_limit_hit: false,
    error_type: errorType,
    error_message: errorMessage,
  };
}

export async function fetchUserSubmissions(
  username: string,
  year: number = getLeetCodeYear()
): Promise<FetchUserResult> {
  const cleaned = username.trim();
  if (!cleaned) {
    return makeErrorResult(username, "", "invalid_user", "Username is empty.");
  }

  const maxRetries = 2;
  const backoffBaseMs = 1200;
  let lastErrorType: "network" | "rate_limit" | "api_error" = "network";
  let lastErrorMessage = "Unknown error";

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let resp: Response;
    try {
      resp = await fetch(LEETCODE_GRAPHQL_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
          Referer: "https://leetcode.com/",
          Origin: "https://leetcode.com",
        },
        body: JSON.stringify({
          query: USER_PROGRESS_QUERY,
          variables: {
            username: cleaned,
            limit: RECENT_AC_LIMIT,
            year,
          },
        }),
        signal: AbortSignal.timeout(12000),
      });
    } catch (err) {
      lastErrorType = "network";
      lastErrorMessage =
        err instanceof Error ? `Network error: ${err.message}` : "Network request failed.";
      if (attempt < maxRetries) {
        await sleep(backoffBaseMs * 2 ** attempt);
        continue;
      }
      return makeErrorResult(cleaned, cleaned, lastErrorType, lastErrorMessage);
    }

    if (resp.status === 429) {
      lastErrorType = "rate_limit";
      lastErrorMessage = "Rate limited by LeetCode API (HTTP 429).";
      if (attempt < maxRetries) {
        const retryAfter = resp.headers.get("Retry-After");
        const waitMs =
          retryAfter && /^\d+$/.test(retryAfter)
            ? Math.min(Number(retryAfter) * 1000, 8000)
            : backoffBaseMs * 2 ** attempt;
        await sleep(waitMs);
        continue;
      }
      return makeErrorResult(cleaned, cleaned, lastErrorType, lastErrorMessage);
    }

    if (resp.status >= 500) {
      lastErrorType = "api_error";
      lastErrorMessage = `LeetCode server error (HTTP ${resp.status}).`;
      if (attempt < maxRetries) {
        await sleep(backoffBaseMs * 2 ** attempt);
        continue;
      }
      return makeErrorResult(cleaned, cleaned, lastErrorType, lastErrorMessage);
    }

    if (!resp.ok) {
      return makeErrorResult(
        cleaned,
        cleaned,
        "api_error",
        `Unexpected HTTP status ${resp.status}.`
      );
    }

    let body: {
      errors?: Array<{ message?: string }>;
      data?: {
        matchedUser?: {
          username?: string;
          profile?: { ranking?: number };
          userCalendar?: { streak?: number; totalActiveDays?: number };
        } | null;
        userContestRanking?: {
          attendedContestsCount?: number;
          rating?: number;
          globalRanking?: number;
          totalParticipants?: number;
          topPercentage?: number;
          badge?: { name?: string } | null;
        } | null;
        userContestRankingHistory?: Array<{
          attended?: boolean;
          trendDirection?: string;
          problemsSolved?: number;
          totalProblems?: number;
          finishTimeInSeconds?: number;
          rating?: number;
          ranking?: number;
          contest?: { title?: string; startTime?: number } | null;
        }> | null;
        recentAcSubmissionList?: Array<{
          id?: string;
          title?: string;
          titleSlug?: string;
          timestamp?: string | number;
        }> | null;
        recentSubmissionList?: Array<{
          id?: string;
          titleSlug?: string;
          statusDisplay?: string;
          timestamp?: string | number;
        }> | null;
        userProfileUserQuestionProgressV2?: {
          numAcceptedQuestions?: Array<{ count?: number }> | null;
        } | null;
      };
    };

    try {
      body = (await resp.json()) as typeof body;
    } catch {
      return makeErrorResult(
        cleaned,
        cleaned,
        "api_error",
        "Malformed JSON response from LeetCode API."
      );
    }

    const errors = body.errors ?? [];
    const data = body.data ?? {};
    const matchedUser = data.matchedUser;

    if (!matchedUser) {
      const errMsg = errors
        .map((e) => e.message)
        .filter(Boolean)
        .join("; ");
      const isNotFound = errMsg.toLowerCase().includes("does not exist") || errors.length === 0;
      return makeErrorResult(
        cleaned,
        cleaned,
        isNotFound ? "invalid_user" : "api_error",
        isNotFound
          ? `LeetCode user '${cleaned}' does not exist.`
          : errMsg || "GraphQL query returned no user data."
      );
    }

    const canonical = matchedUser.username || cleaned;
    const rawAc = data.recentAcSubmissionList;
    if (!rawAc) {
      return makeErrorResult(
        cleaned,
        canonical,
        "api_error",
        "recentAcSubmissionList was null in API response."
      );
    }

    const normalized: LeetCodeSubmission[] = [];
    for (const item of rawAc) {
      if (!item.id || !item.title || !item.titleSlug || item.timestamp == null) {
        continue;
      }
      const ts = Number(item.timestamp);
      if (!Number.isFinite(ts)) continue;
      normalized.push({
        submission_id: String(item.id),
        title: String(item.title),
        title_slug: String(item.titleSlug),
        timestamp_utc: Math.trunc(ts),
      });
    }

    const rawRecent = data.recentSubmissionList ?? [];
    const normalizedAll: RecentSubmissionRaw[] = [];
    for (const item of rawRecent) {
      if (!item.id || !item.titleSlug || !item.statusDisplay || item.timestamp == null) {
        continue;
      }
      const ts = Number(item.timestamp);
      if (!Number.isFinite(ts)) continue;
      normalizedAll.push({
        submission_id: String(item.id),
        title_slug: String(item.titleSlug),
        status_display: String(item.statusDisplay),
        timestamp_utc: Math.trunc(ts),
      });
    }

    const rawContest = data.userContestRanking;
    let contestRanking: ContestRankingInfo | null = null;
    if (rawContest && typeof rawContest.rating === "number") {
      contestRanking = {
        attended_contests: Number(rawContest.attendedContestsCount ?? 0),
        rating: Math.round(rawContest.rating),
        global_ranking:
          typeof rawContest.globalRanking === "number" ? rawContest.globalRanking : null,
        total_participants:
          typeof rawContest.totalParticipants === "number" ? rawContest.totalParticipants : null,
        top_percentage:
          typeof rawContest.topPercentage === "number"
            ? Math.round(rawContest.topPercentage * 100) / 100
            : null,
        badge: rawContest.badge?.name ? String(rawContest.badge.name) : null,
      };
    }

    const rawHistory = data.userContestRankingHistory ?? [];
    const recentContests: ContestHistoryEntry[] = rawHistory
      .filter(
        (h) =>
          h.attended &&
          h.contest?.title &&
          typeof h.contest?.startTime === "number" &&
          typeof h.ranking === "number" &&
          h.ranking > 0
      )
      .map((h) => ({
        title: String(h.contest!.title),
        start_time: Number(h.contest!.startTime),
        ranking: Number(h.ranking),
        problems_solved: Number(h.problemsSolved ?? 0),
        total_problems: Number(h.totalProblems ?? 4),
        finish_time_seconds: Number(h.finishTimeInSeconds ?? 0),
        rating: typeof h.rating === "number" ? Math.round(h.rating) : null,
        trend: h.trendDirection ? String(h.trendDirection) : null,
      }))
      .sort((a, b) => b.start_time - a.start_time)
      .slice(0, 8);

    const accList = data.userProfileUserQuestionProgressV2?.numAcceptedQuestions;
    const lifetimeSolved =
      Array.isArray(accList) && accList.length > 0
        ? accList.reduce((sum, item) => sum + Number(item.count ?? 0), 0)
        : null;

    return {
      ok: true,
      requested_username: cleaned,
      canonical_username: canonical,
      recent_ac_submissions: normalized,
      recent_submissions: normalizedAll,
      contest_ranking: contestRanking,
      recent_contests: recentContests,
      streak: matchedUser.userCalendar?.streak ?? null,
      total_active_days: matchedUser.userCalendar?.totalActiveDays ?? null,
      ranking: matchedUser.profile?.ranking ?? null,
      lifetime_solved: lifetimeSolved,
      api_limit_hit: normalized.length >= RECENT_AC_LIMIT,
      error_type: null,
      error_message: null,
    };
  }

  return makeErrorResult(cleaned, cleaned, lastErrorType, lastErrorMessage);
}

export async function fetchRecentContestsMeta(limit: number = 4): Promise<PastContestMeta[]> {
  try {
    const resp = await fetch(LEETCODE_GRAPHQL_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
        Referer: "https://leetcode.com/",
        Origin: "https://leetcode.com",
      },
      body: JSON.stringify({ query: PAST_CONTESTS_QUERY }),
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return [];
    const body = (await resp.json()) as {
      data?: {
        pastContests?: {
          data?: Array<{
            title?: string;
            titleSlug?: string;
            startTime?: number;
            duration?: number;
          }>;
        };
      };
    };
    const items = (body.data?.pastContests?.data ?? []).slice(0, limit);
    const details = await Promise.all(
      items.map(async (c): Promise<PastContestMeta | null> => {
        if (!c.title || !c.titleSlug || typeof c.startTime !== "number") return null;
        try {
          const r2 = await fetch(LEETCODE_GRAPHQL_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              "User-Agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
              Referer: "https://leetcode.com/",
              Origin: "https://leetcode.com",
            },
            body: JSON.stringify({
              query: CONTEST_DETAIL_QUERY,
              variables: { slug: c.titleSlug },
            }),
            signal: AbortSignal.timeout(10000),
          });
          if (!r2.ok) return null;
          const d2 = (await r2.json()) as {
            data?: {
              contest?: {
                questions?: Array<{ title?: string; titleSlug?: string; credit?: number }>;
              };
            };
          };
          const questions: ContestQuestionMeta[] = (d2.data?.contest?.questions ?? [])
            .filter((q) => q.title && q.titleSlug)
            .map((q) => ({
              title: String(q.title),
              title_slug: String(q.titleSlug),
              credit: Number(q.credit ?? 0),
            }));
          return {
            title: String(c.title),
            title_slug: String(c.titleSlug),
            start_time: Number(c.startTime),
            duration: Number(c.duration ?? 5400),
            questions,
          };
        } catch {
          return null;
        }
      })
    );
    return details.filter((d): d is PastContestMeta => d !== null && d.questions.length > 0);
  } catch {
    return [];
  }
}
