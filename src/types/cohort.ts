export type SolveStatus = "Completed" | "Pending" | "Data Unavailable";

export interface SolvedProblem {
  title: string;
  title_slug: string;
  url: string;
  timestamp_utc: number;
  ist_time: string;
  accepted_attempts: number;
  platform?: "leetcode" | "codeforces";
}

export interface CohortRecord {
  name: string;
  username: string;
  primary_username: string;
  alt_usernames: readonly string[];
  username_key: string;
  cf_handle: string | null;
  cf_fetched: boolean;
  cf_last_attempt_ist: string | null;
  cf_last_updated_ist: string | null;
  lc_solved: number | null;
  cf_solved: number | null;
  questions_solved: number | null;
  target: number;
  status: SolveStatus;
  fetch_status: string;
  is_incomplete: boolean;
  solved_problems: SolvedProblem[];
  last_updated_ist: string | null;
  last_attempt_ist: string | null;
  error_message: string | null;
  contest_username: string;
  contest_fetched: boolean;
  contest_rated: boolean;
  cohort_contest_rank: number | null;
}

export interface CohortSummary {
  total_participants: number;
  completed_count: number;
  pending_count: number;
  unavailable_count: number;
  incomplete_count: number;
  completion_percentage: number;
}

export interface LeetCodeContestEntry {
  cohort_rank: number;
  name: string;
  username: string;
  problems_solved: number;
  total_problems: number;
  global_rank: number | null;
  score: number | null;
  max_score: number | null;
  finish_time_seconds: number;
  penalties: number;
}

export interface LeetCodeContestLeaderboard {
  title: string;
  start_time: number;
  ist_date: string;
  is_provisional: boolean;
  total_cohort: number;
  attended_count: number;
  entries: LeetCodeContestEntry[];
  not_attended: Array<{ name: string; username: string }>;
}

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
  entries: CodeforcesContestEntry[];
  not_attended: Array<{ name: string; handle: string }>;
}

export interface CohortState {
  ist_date: string;
  target: number;
  last_global_refresh_ist: string | null;
  unfetched_count: number;
  contest_unfetched_count: number;
  summary: CohortSummary;
  recent_contests_leaderboards: LeetCodeContestLeaderboard[];
  codeforces_contests_leaderboards: CodeforcesContestLeaderboard[];
  records: CohortRecord[];
  api_source?: "render" | "vercel";
}
