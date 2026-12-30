"use client";

import React, { useMemo, useState } from "react";
import type { CohortRecord, CohortState } from "../types/cohort";
import {
  formatCompactTime,
  formatIstDisplay,
  formatPlatformSplit,
} from "../lib/format";
import { AnalyticsPanel } from "./AnalyticsPanel";
import { KpiGrid } from "./KpiGrid";
import { MiniBars, StatusBadge } from "./StatusUi";

type StatusFilter = "All" | "Completed" | "Pending";
type SortKey =
  | "completed_first"
  | "solved_desc"
  | "solved_asc"
  | "pending_first"
  | "username_asc";

export const TodayProgressView: React.FC<{ cohort: CohortState }> = ({ cohort }) => {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("All");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("completed_first");

  const filteredSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = cohort.records.filter((r) => {
      const displayName = (r.name || r.username).toLowerCase();
      const cf = (r.cf_handle || "").toLowerCase();
      if (
        q &&
        !displayName.includes(q) &&
        !r.username.toLowerCase().includes(q) &&
        !cf.includes(q)
      ) {
        return false;
      }
      if (statusFilter !== "All" && r.status !== statusFilter) return false;
      return true;
    });

    const rankMap: Record<CohortRecord["status"], number> = {
      Completed: 0,
      Pending: 1,
      "Data Unavailable": 2,
    };
    const pendRankMap: Record<CohortRecord["status"], number> = {
      Pending: 0,
      "Data Unavailable": 1,
      Completed: 2,
    };

    return [...filtered].sort((a, b) => {
      const aname = (a.name || a.username).toLowerCase();
      const bname = (b.name || b.username).toLowerCase();
      if (sortKey === "completed_first") {
        if (rankMap[a.status] !== rankMap[b.status]) return rankMap[a.status] - rankMap[b.status];
        const av = a.questions_solved ?? -1;
        const bv = b.questions_solved ?? -1;
        if (bv !== av) return bv - av;
        return aname.localeCompare(bname);
      }
      if (sortKey === "solved_desc") {
        const av = a.questions_solved ?? -1;
        const bv = b.questions_solved ?? -1;
        if (bv !== av) return bv - av;
        return aname.localeCompare(bname);
      }
      if (sortKey === "solved_asc") {
        const av = a.questions_solved ?? 999999;
        const bv = b.questions_solved ?? 999999;
        if (av !== bv) return av - bv;
        return aname.localeCompare(bname);
      }
      if (sortKey === "pending_first") {
        if (pendRankMap[a.status] !== pendRankMap[b.status]) {
          return pendRankMap[a.status] - pendRankMap[b.status];
        }
        return (a.questions_solved ?? -1) - (b.questions_solved ?? -1);
      }
      return aname.localeCompare(bname);
    });
  }, [cohort.records, search, sortKey, statusFilter]);

  const notices: string[] = [];
  if (cohort.unfetched_count > 0 || cohort.contest_unfetched_count > 0) {
    notices.push(
      `Live background sync is fetching remaining LeetCode & Codeforces handles for ${cohort.ist_date}.`
    );
  }
  if (cohort.summary.incomplete_count > 0) {
    notices.push(
      `${cohort.summary.incomplete_count} participant(s) reached LeetCode's 20-submission API ceiling today (20+ Cap).`
    );
  }

  return (
    <div className="view-pane active">
      <KpiGrid cohort={cohort} />

      {notices.length > 0 ? (
        <div className="notice-banner">{notices.join(" ")}</div>
      ) : null}

      <section className="panel">
        <div className="panel-header row-between">
          <h2>Cohort Status Today</h2>
          <div className="filter-pills" role="group" aria-label="Status Filter">
            {(["All", "Completed", "Pending"] as const).map((st) => (
              <button
                key={st}
                type="button"
                className={`filter-pill ${statusFilter === st ? "active" : ""}`}
                onClick={() => setStatusFilter(st)}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <div className="toolbar">
          <input
            type="search"
            className="input"
            placeholder="Search by participant name or username..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="input"
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
          >
            <option value="completed_first">Sort: Completed First</option>
            <option value="solved_desc">Sort: Questions Solved (High → Low)</option>
            <option value="solved_asc">Sort: Questions Solved (Low → High)</option>
            <option value="pending_first">Sort: Pending First</option>
            <option value="username_asc">Sort: Name (A → Z)</option>
          </select>
        </div>

        {filteredSorted.length === 0 ? (
          <div className="empty-state">
            No participants match the current search or status filter.
          </div>
        ) : (
          <>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th className="num-cell">#</th>
                    <th>Participant Name</th>
                    <th className="num-cell">Solved Today</th>
                    <th>Status</th>
                    <th>Questions Solved Today</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSorted.map((r, idx) => {
                    const profileUrl = `https://leetcode.com/u/${encodeURIComponent(r.username)}/`;
                    const solvedText =
                      r.questions_solved === null ? "N/A" : `${r.questions_solved}/${r.target}`;
                    const splitText = formatPlatformSplit(r);
                    const fullIst = formatIstDisplay(r.last_updated_ist);
                    const maxShow = 4;

                    return (
                      <tr key={r.username_key}>
                        <td className="num-cell" style={{ color: "var(--muted)" }}>
                          {idx + 1}
                        </td>
                        <td>
                          <a
                            className="user-link"
                            href={profileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {r.name || r.username}
                          </a>
                        </td>
                        <td className="num-cell">
                          <div className="solved-cell">
                            <MiniBars solved={r.questions_solved} target={r.target} />
                            <strong>{solvedText}</strong>
                          </div>
                          {splitText ? <div className="split-sub">{splitText}</div> : null}
                        </td>
                        <td>
                          <StatusBadge status={r.status} isIncomplete={r.is_incomplete} />
                        </td>
                        <td>
                          {r.status === "Data Unavailable" ? (
                            <span className="muted-label">
                              {r.error_message || "Data unavailable"}
                            </span>
                          ) : !r.solved_problems || r.solved_problems.length === 0 ? (
                            <span className="muted-label">No accepted problems today</span>
                          ) : (
                            <>
                              <div className="problem-chips">
                                {r.solved_problems.slice(0, maxShow).map((p) => {
                                  const isCf = p.platform === "codeforces";
                                  return (
                                    <a
                                      key={`${p.platform ?? "lc"}-${p.title_slug}`}
                                      className={isCf ? "problem-chip cf-chip" : "problem-chip"}
                                      href={p.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title={`Solved on ${isCf ? "Codeforces" : "LeetCode"} at ${p.ist_time} IST`}
                                    >
                                      {isCf ? <span className="chip-tag">CF</span> : null}
                                      {p.title}
                                    </a>
                                  );
                                })}
                                {r.solved_problems.length > maxShow ? (
                                  <span
                                    className="more-chip"
                                    title={r.solved_problems
                                      .slice(maxShow)
                                      .map((p) => p.title)
                                      .join(", ")}
                                  >
                                    +{r.solved_problems.length - maxShow} more
                                  </span>
                                ) : null}
                              </div>
                              {r.error_message ? (
                                <div className="muted-label" style={{ marginTop: 4 }}>
                                  Note: {r.error_message}
                                </div>
                              ) : null}
                            </>
                          )}
                        </td>
                        <td
                          className="muted-label"
                          style={{ whiteSpace: "nowrap" }}
                          title={fullIst}
                        >
                          {formatCompactTime(r.last_updated_ist)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mobile-cards">
              {filteredSorted.map((r, idx) => {
                const profileUrl = `https://leetcode.com/u/${encodeURIComponent(r.username)}/`;
                const solvedText =
                  r.questions_solved === null ? "N/A" : `${r.questions_solved}/${r.target}`;
                const splitText = formatPlatformSplit(r);

                return (
                  <div key={r.username_key} className="mobile-user-card">
                    <div className="mobile-card-top">
                      <div className="mobile-card-name">
                        <span className="mobile-rank">#{idx + 1}</span>
                        <a
                          className="user-link"
                          href={profileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {r.name || r.username}
                        </a>
                      </div>
                      <div className="mobile-card-right">
                        <span className="mobile-score-pill">{solvedText}</span>
                        <StatusBadge status={r.status} isIncomplete={r.is_incomplete} />
                      </div>
                    </div>
                    {r.status === "Data Unavailable" || r.error_message ? (
                      <div className="muted-label">
                        {r.error_message || "Data unavailable"}
                      </div>
                    ) : null}
                    <div className="mobile-card-foot">
                      Updated: {formatIstDisplay(r.last_updated_ist)}
                      {splitText ? ` · ${splitText}` : ""}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      <AnalyticsPanel cohort={cohort} />
    </div>
  );
};
