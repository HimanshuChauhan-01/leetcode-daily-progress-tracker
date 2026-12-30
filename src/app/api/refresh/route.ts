import { metric } from "@vercel/functions";
import { refreshMemberRequest } from "../../../lib/refresh-service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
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
