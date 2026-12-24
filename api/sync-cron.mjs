import { handleSchedule } from "@vercel/schedules";
import { handleScheduleRun } from "./_bundle/handlers.mjs";

export const POST = handleSchedule(async (metadata) => {
  await handleScheduleRun(metadata.executionId);
});
