"use client";

import React, { useMemo, useState } from "react";
import type { CohortState } from "../types/cohort";

export const AnalyticsPanel: React.FC<{ cohort: CohortState }> = ({ cohort }) => {
  const [barsOpen, setBarsOpen] = useState(false);

  const {
    total_participants: total,
    completed_count: completed,
    pending_count: pending,
    unavailable_count: unavailable,
    completion_percentage: pct,
  } = cohort.summary;

  const pctClamped = Math.min(Math.max(Number(pct || 0), 0), 100);

  const { distBuckets, maxBucket, sortedBars, maxBarVal } = useMemo(() => {
    const b = [
      { label: "0 Solved", short: "0", count: 0, color: "#EF4444" },
      { label: "1 Solved", short: "1", count: 0, color: "#F97316" },
      { label: "2 Solved", short: "2", count: 0, color: "#F59E0B" },
      { label: "3+ Solved", short: "3+", count: 0, color: "#16A34A" },
    ];
    for (const r of cohort.records) {
      if (r.questions_solved === null) continue;
      if (r.questions_solved === 0) b[0].count += 1;
      else if (r.questions_solved === 1) b[1].count += 1;
      else if (r.questions_solved === 2) b[2].count += 1;
      else b[3].count += 1;
    }
    const maxB = Math.max(3, ...b.map((x) => x.count));
    const valid = cohort.records
      .filter((r) => r.questions_solved !== null)
      .sort(
        (a, bRec) =>
          (bRec.questions_solved ?? 0) - (a.questions_solved ?? 0) ||
          (a.name || a.username).localeCompare(bRec.name || bRec.username)
      );
    const maxX = Math.max(cohort.target + 1, 4, ...valid.map((r) => r.questions_solved ?? 0));
    return { distBuckets: b, maxBucket: maxB, sortedBars: valid, maxBarVal: maxX };
  }, [cohort]);

  // SVG Donut ring geometry
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const safeTotal = Math.max(1, completed + pending + unavailable);
  const compLen = (completed / safeTotal) * circumference;
  const pendLen = (pending / safeTotal) * circumference;
  const unavailLen = (unavailable / safeTotal) * circumference;

  return (
    <section className="panel">
      <div className="row-between">
        <h2>Today's Analytics</h2>
        <span className="muted-label">Auto-updates every 60s</span>
      </div>

      <div className="overall-bar-card">
        <div className="row-between" style={{ marginBottom: "0.45rem" }}>
          <strong>Overall Today Completion</strong>
          <strong style={{ color: "var(--primary)" }}>
            {pctClamped.toFixed(1)}% ({completed}/{total})
          </strong>
        </div>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${pctClamped}%` }} />
        </div>
      </div>

      <div className="charts-two-col">
        <div className="chart-card svg-chart-card">
          <h3 className="chart-title">Completed vs Pending Today</h3>
          <div className="donut-wrap">
            <svg viewBox="0 0 160 160" className="donut-svg" aria-label="Completed vs Pending Donut">
              <circle
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke="#F1F5F9"
                strokeWidth="22"
              />
              {completed > 0 ? (
                <circle
                  cx="80"
                  cy="80"
                  r={radius}
                  fill="none"
                  stroke="#16A34A"
                  strokeWidth="22"
                  strokeDasharray={`${compLen} ${circumference}`}
                  strokeDashoffset={0}
                  transform="rotate(-90 80 80)"
                />
              ) : null}
              {pending > 0 ? (
                <circle
                  cx="80"
                  cy="80"
                  r={radius}
                  fill="none"
                  stroke="#EF4444"
                  strokeWidth="22"
                  strokeDasharray={`${pendLen} ${circumference}`}
                  strokeDashoffset={-compLen}
                  transform="rotate(-90 80 80)"
                />
              ) : null}
              {unavailable > 0 ? (
                <circle
                  cx="80"
                  cy="80"
                  r={radius}
                  fill="none"
                  stroke="#94A3B8"
                  strokeWidth="22"
                  strokeDasharray={`${unavailLen} ${circumference}`}
                  strokeDashoffset={-(compLen + pendLen)}
                  transform="rotate(-90 80 80)"
                />
              ) : null}
              <text x="80" y="76" textAnchor="middle" className="donut-pct">
                {pctClamped.toFixed(0)}%
              </text>
              <text x="80" y="96" textAnchor="middle" className="donut-sub">
                {completed}/{total} Done
              </text>
            </svg>
            <div className="chart-legend">
              <span className="legend-item">
                <span className="legend-dot" style={{ background: "#16A34A" }} />
                Completed ({completed})
              </span>
              <span className="legend-item">
                <span className="legend-dot" style={{ background: "#EF4444" }} />
                Pending ({pending})
              </span>
              {unavailable > 0 ? (
                <span className="legend-item">
                  <span className="legend-dot" style={{ background: "#94A3B8" }} />
                  Unavailable ({unavailable})
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="chart-card svg-chart-card">
          <h3 className="chart-title">Distribution (0, 1, 2, 3+ Solved Today)</h3>
          <div className="dist-bars-wrap">
            {distBuckets.map((b) => {
              const heightPct = Math.round((b.count / maxBucket) * 100);
              return (
                <div key={b.label} className="dist-col" title={`${b.label}: ${b.count} participant(s)`}>
                  <span className="dist-val">{b.count}</span>
                  <div className="dist-track">
                    <div
                      className="dist-fill"
                      style={{
                        height: `${Math.max(b.count > 0 ? 6 : 0, heightPct)}%`,
                        background: b.color,
                      }}
                    />
                  </div>
                  <span className="dist-label">{b.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <details
        className="chart-collapse"
        open={barsOpen}
        onToggle={(e) => setBarsOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        <summary className="details-summary">View Full Cohort Bar Chart</summary>
        {barsOpen ? (
          <div className="chart-card cohort-bars-card" style={{ marginTop: "0.75rem" }}>
            <div className="cohort-bars-head">
              <strong>Individual Progress Today (LC + CF)</strong>
              <span className="target-pill">Target: {cohort.target}</span>
            </div>
            {sortedBars.length === 0 ? (
              <div className="empty-state">Syncing individual progress bars...</div>
            ) : (
              <div className="cohort-bars-list">
                {sortedBars.map((r) => {
                  const solved = r.questions_solved ?? 0;
                  const widthPct = Math.min(100, (solved / maxBarVal) * 100);
                  const targetPct = Math.min(100, (cohort.target / maxBarVal) * 100);
                  const split =
                    (r.cf_solved ?? 0) > 0
                      ? ` (${r.lc_solved ?? 0} LC + ${r.cf_solved} CF)`
                      : "";
                  return (
                    <div
                      key={r.username_key}
                      className="cohort-bar-row"
                      title={`${r.name}: ${solved}/${r.target}${split}`}
                    >
                      <span className="cohort-bar-name">{r.name || r.username}</span>
                      <div className="cohort-bar-track">
                        <div
                          className="cohort-bar-target"
                          style={{ left: `${targetPct}%` }}
                          aria-hidden="true"
                        />
                        <div
                          className={`cohort-bar-fill ${
                            r.status === "Completed" ? "done" : "pending"
                          }`}
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                      <span className="cohort-bar-val">
                        {solved}/{r.target}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
      </details>
    </section>
  );
};
