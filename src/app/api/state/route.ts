import { metric } from "@vercel/functions";
import { getTodayCohortProgress } from "../../../lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const startedAt = Date.now();
  try {
    const cohort = await getTodayCohortProgress();
    metric("tracker.state.duration_ms", Date.now() - startedAt, { outcome: "ok" });
    metric("tracker.state.requests", 1, { outcome: "ok" });
    return Response.json(cohort);
  } catch (err) {
    console.error("Failed to load today's cohort progress", err);
    metric("tracker.state.duration_ms", Date.now() - startedAt, { outcome: "error" });
    metric("tracker.state.requests", 1, { outcome: "error" });
    const message = err instanceof Error ? err.message : "Failed to load today's progress.";
    return Response.json({ error: message }, { status: 500 });
  }
}
