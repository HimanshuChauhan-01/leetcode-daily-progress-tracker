import type { Config } from "@netlify/functions";
import { getTodayCohortProgress } from "../lib/store.ts";

export default async () => {
  try {
    const cohort = await getTodayCohortProgress();
    return Response.json(cohort);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load today's progress.";
    return Response.json({ error: message }, { status: 500 });
  }
};

export const config: Config = {
  path: "/api/state",
  method: ["GET"],
};
