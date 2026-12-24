import type { Config } from "@netlify/functions";
import { runScheduledCohortSync } from "../lib/cron-service.ts";

export default async () => {
  await runScheduledCohortSync();
};

// Runs every 15 minutes (UTC) automatically in production
export const config: Config = {
  schedule: "*/15 * * * *",
};
