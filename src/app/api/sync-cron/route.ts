import { metric } from "@vercel/functions";
import { handleSchedule } from "@vercel/schedules";
import { runScheduledCohortSync } from "../../../lib/cron-service";

export const dynamic = "force-dynamic";

export const POST = handleSchedule(async (metadata) => {
  const startedAt = Date.now();
  try {
    const summary = await runScheduledCohortSync();
    metric("tracker.cron.duration_ms", Date.now() - startedAt, { outcome: "ok" });
    metric("tracker.cron.lc_synced", summary.lcSyncedCount, { outcome: "ok" });
    metric("tracker.cron.cf_synced", summary.cfSyncedCount, { outcome: "ok" });
    console.log(
      `Scheduled sync ${metadata.executionId} complete for ${summary.todayStr} (${summary.lcSyncedCount} LC, ${summary.cfSyncedCount} CF)`
    );
  } catch (err) {
    console.error(`Scheduled sync ${metadata.executionId} failed`, err);
    metric("tracker.cron.duration_ms", Date.now() - startedAt, { outcome: "error" });
    throw err;
  }
});
