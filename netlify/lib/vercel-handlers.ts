import { metric } from "@vercel/functions";
import { runScheduledCohortSync } from "./cron-service.ts";
import { refreshMemberRequest } from "./refresh-service.ts";
import { getTodayCohortProgress } from "./store.ts";

export async function handleStateGet(): Promise<Response> {
  const startedAt = Date.now();
  try {
    const cohort = await getTodayCohortProgress();
    metric("tracker.state.duration_ms", Date.now() - startedAt, { outcome: "ok" });
    metric("tracker.state.requests", 1, { outcome: "ok" });
    return Response.json({ ...cohort, api_source: "vercel" });
  } catch (err) {
    console.error("Failed to load today's cohort progress", err);
    metric("tracker.state.duration_ms", Date.now() - startedAt, { outcome: "error" });
    metric("tracker.state.requests", 1, { outcome: "error" });
    const message = err instanceof Error ? err.message : "Failed to load today's progress.";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function handleRefreshPost(request: Request): Promise<Response> {
  const startedAt = Date.now();
  try {
    const body = (await request.json()) as {
      username?: string;
      mark_global_refresh?: boolean;
    };
    const result = await refreshMemberRequest(body);
    const outcome = result.status >= 400 ? "rejected" : "ok";
    metric("tracker.refresh.duration_ms", Date.now() - startedAt, { outcome });
    metric("tracker.refresh.requests", 1, { outcome });
    return Response.json(result.payload, { status: result.status });
  } catch (err) {
    console.error("Failed to refresh participant", err);
    metric("tracker.refresh.duration_ms", Date.now() - startedAt, { outcome: "error" });
    metric("tracker.refresh.requests", 1, { outcome: "error" });
    const message = err instanceof Error ? err.message : "Failed to refresh participant.";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function handleScheduleRun(executionId: string): Promise<void> {
  const startedAt = Date.now();
  try {
    const summary = await runScheduledCohortSync();
    metric("tracker.cron.duration_ms", Date.now() - startedAt, { outcome: "ok" });
    metric("tracker.cron.lc_synced", summary.lcSyncedCount, { outcome: "ok" });
    metric("tracker.cron.cf_synced", summary.cfSyncedCount, { outcome: "ok" });
    console.log(
      `Scheduled sync ${executionId} complete for ${summary.todayStr} (${summary.lcSyncedCount} LC, ${summary.cfSyncedCount} CF)`
    );
  } catch (err) {
    console.error(`Scheduled sync ${executionId} failed`, err);
    metric("tracker.cron.duration_ms", Date.now() - startedAt, { outcome: "error" });
    throw err;
  }
}
