import React from "react";
import { CohortDashboard } from "../components/CohortDashboard";
import { getTodayCohortProgress } from "../lib/store";
import type { CohortState } from "../types/cohort";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let initialCohort: CohortState | null = null;
  try {
    initialCohort = (await getTodayCohortProgress()) as CohortState;
  } catch (err) {
    console.error("Initial SSR state load failed, falling back to client fetch:", err);
  }

  return <CohortDashboard initialCohort={initialCohort} />;
}
