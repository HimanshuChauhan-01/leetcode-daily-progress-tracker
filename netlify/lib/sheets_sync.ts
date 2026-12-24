/**
 * Optional webhook push to Google Sheets (via Apps Script Web App) on scheduled sync.
 * Set GSHEETS_WEBHOOK_URL in Netlify Environment Variables (scope: Functions).
 */

export interface SheetSyncRow {
  name: string;
  username: string;
  id_label: string;
  count: number | null;
}

export interface SheetContestRow {
  cohort_rank: number | null;
  name: string;
  username: string;
  contest_title: string;
  problems_solved_label: string;
  score_or_rank_label: string;
  finish_time_label: string;
  attendance_status: "Attended" | "Did Not Attend";
}

export interface SheetThirtyDayRow {
  rank: number;
  name: string;
  id_label: string;
  start_date: string;
  end_date: string;
  unique_count: number;
  active_days: number;
  today_unique_count: number;
  problems_preview: string;
}

export interface SheetCodeforcesRow {
  cohort_rank: number | null;
  name: string;
  handle: string;
  contest_title: string;
  problems_solved_label: string;
  global_rank_label: string;
  points_label: string;
  attendance_status: "Attended" | "Did Not Attend";
}

export async function pushDailyProgressToSheet(payload: {
  ist_date: string;
  target: number;
  last_updated_ist: string;
  rows: SheetSyncRow[];
  contest_title: string | null;
  contest_rows: SheetContestRow[];
  thirty_day_rows?: SheetThirtyDayRow[];
  cf_rows?: SheetCodeforcesRow[];
}): Promise<void> {
  const webhookUrl =
    (typeof Netlify !== "undefined" ? Netlify.env.get("GSHEETS_WEBHOOK_URL") : undefined) ??
    process.env.GSHEETS_WEBHOOK_URL;
  if (!webhookUrl) return;

  const secret =
    typeof Netlify !== "undefined" ? Netlify.env.get("GSHEETS_WEBHOOK_SECRET") : undefined;

  const resp = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, secret: secret || undefined }),
    signal: AbortSignal.timeout(10000),
  });

  if (!resp.ok) {
    console.warn(`Google Sheets webhook returned HTTP ${resp.status}`);
  }
}
