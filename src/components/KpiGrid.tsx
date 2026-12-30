import React from "react";
import type { CohortState } from "../types/cohort";

export const KpiGrid: React.FC<{ cohort: CohortState }> = ({ cohort }) => {
  const {
    total_participants: total = 0,
    completed_count: completed = 0,
    pending_count: pending = 0,
    unavailable_count: unavailable = 0,
    completion_percentage: pctNum = 0,
  } = cohort.summary;

  const pct = Math.min(Math.max(Number(pctNum), 0), 100).toFixed(1);
  const lcTotalToday = cohort.records.reduce((s, r) => s + (r.lc_solved ?? 0), 0);
  const cfTotalToday = cohort.records.reduce((s, r) => s + (r.cf_solved ?? 0), 0);

  return (
    <div className="kpi-grid">
      <div className="kpi-card kpi-accent-blue">
        <div className="kpi-label">Total Participants</div>
        <div className="kpi-value">{total}</div>
        <div className="kpi-sub">Registered cohort</div>
      </div>

      <div className="kpi-card kpi-accent-green">
        <div className="kpi-label">Completed Today</div>
        <div className="kpi-value kpi-green">{completed}</div>
        <div className="kpi-sub">{pct}% hit target</div>
        <div className="kpi-mini-track">
          <div className="kpi-mini-fill" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="kpi-card kpi-accent-red">
        <div className="kpi-label">Pending Today</div>
        <div className="kpi-value kpi-red">{pending}</div>
        <div className="kpi-sub">
          {unavailable > 0 ? `${unavailable} unavailable` : `Below ${cohort.target} today`}
        </div>
      </div>

      <div className="kpi-card kpi-accent-blue">
        <div className="kpi-label">Solved Today</div>
        <div className="kpi-value kpi-blue">{lcTotalToday + cfTotalToday}</div>
        <div className="kpi-sub">
          {lcTotalToday} LC + {cfTotalToday} CF (Target {cohort.target})
        </div>
      </div>
    </div>
  );
};
