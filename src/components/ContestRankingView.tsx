"use client";

import React, { useMemo, useState } from "react";
import type { CohortState } from "../types/cohort";
import { formatFinishSeconds, ordinalRank } from "../lib/format";

type ContestPlatform = "leetcode" | "codeforces";

export const ContestRankingView: React.FC<{ cohort: CohortState }> = ({ cohort }) => {
  const [platform, setPlatform] = useState<ContestPlatform>("leetcode");
  const [selectedTitle, setSelectedTitle] = useState("");
  const [search, setSearch] = useState("");

  const lcList = cohort.recent_contests_leaderboards || [];
  const cfList = cohort.codeforces_contests_leaderboards || [];

  const activeLc = useMemo(() => {
    if (lcList.length === 0) return null;
    return lcList.find((c) => c.title === selectedTitle) ?? lcList[0];
  }, [lcList, selectedTitle]);

  const activeCf = useMemo(() => {
    if (cfList.length === 0) return null;
    return cfList.find((c) => c.title === selectedTitle) ?? cfList[0];
  }, [cfList, selectedTitle]);

  const q = search.trim().toLowerCase();

  const handleSwitchPlatform = (next: ContestPlatform) => {
    setPlatform(next);
    setSelectedTitle("");
  };

  const renderLeetCode = () => {
    if (!activeLc) {
      return (
        <div className="empty-state">
          No recent LeetCode contest history available yet.
        </div>
      );
    }

    const totalCohort = activeLc.total_cohort ?? cohort.records.length;
    const attendedCount = activeLc.attended_count ?? activeLc.entries.length;
    const notAttended = activeLc.not_attended || [];
    const dnaCount = notAttended.length || Math.max(0, totalCohort - attendedCount);
    const partPct = totalCohort > 0 ? ((attendedCount / totalCohort) * 100).toFixed(1) : "0.0";

    const rows = activeLc.entries.filter(
      (e) =>
        !q ||
        e.name.toLowerCase().includes(q) ||
        e.username.toLowerCase().includes(q)
    );

    const formatRankOrScore = (entry: (typeof activeLc.entries)[number]) => {
      if (entry.global_rank !== null && entry.global_rank !== undefined) {
        return `#${entry.global_rank.toLocaleString()}`;
      }
      if (entry.score !== null && entry.score !== undefined) {
        return `${entry.score}/${entry.max_score ?? 19} pts`;
      }
      return "—";
    };

    const formatTime = (entry: (typeof activeLc.entries)[number]) => {
      const base = formatFinishSeconds(entry.finish_time_seconds);
      return entry.penalties > 0 ? `${base} (${entry.penalties} wrong)` : base;
    };

    return (
      <>
        <div className="participation-strip">
          <div className="part-stat">
            <div className="part-stat-label">Attended</div>
            <div className="part-stat-val" style={{ color: "var(--green)" }}>
              {attendedCount} / {totalCohort}
            </div>
          </div>
          <div className="part-stat">
            <div className="part-stat-label">Did Not Attend</div>
            <div className="part-stat-val" style={{ color: "var(--red)" }}>
              {dnaCount}
            </div>
          </div>
          <div className="part-stat">
            <div className="part-stat-label">Participation</div>
            <div className="part-stat-val" style={{ color: "var(--primary)" }}>
              {partPct}%
            </div>
          </div>
        </div>

        <div className="podium-grid">
          {activeLc.entries.slice(0, 3).map((entry) => (
            <div
              key={entry.name}
              className={`podium-card podium-card-${entry.cohort_rank}`}
            >
              <div className="podium-place">{ordinalRank(entry.cohort_rank)} Place</div>
              <div className="podium-name">
                <a
                  className="user-link"
                  href={`https://leetcode.com/u/${encodeURIComponent(entry.username)}/`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {entry.name}
                </a>
              </div>
              <div className="podium-meta">
                Solved <strong>{entry.problems_solved}/{entry.total_problems}</strong> ·{" "}
                {activeLc.is_provisional ? "Score" : "Contest Rank"}{" "}
                <strong>{formatRankOrScore(entry)}</strong> · Time{" "}
                <strong>{formatTime(entry)}</strong>
              </div>
            </div>
          ))}
        </div>

        {rows.length === 0 ? (
          <div className="empty-state">
            No participants match your filter in this contest.
          </div>
        ) : (
          <>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Cohort Rank</th>
                    <th>Participant Name</th>
                    <th className="num-cell">Problems Solved</th>
                    <th className="num-cell">
                      {activeLc.is_provisional ? "Contest Score" : "Contest Rank"}
                    </th>
                    <th className="num-cell">Finish Time</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => (
                    <tr key={e.name}>
                      <td>
                        <span
                          className={`rank-pill ${
                            e.cohort_rank <= 3 ? `rank-${e.cohort_rank}` : ""
                          }`}
                        >
                          {ordinalRank(e.cohort_rank)}
                        </span>
                      </td>
                      <td>
                        <a
                          className="user-link"
                          href={`https://leetcode.com/u/${encodeURIComponent(e.username)}/`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {e.name}
                        </a>
                      </td>
                      <td className="num-cell">
                        <strong>
                          {e.problems_solved}/{e.total_problems}
                        </strong>
                      </td>
                      <td className="num-cell">{formatRankOrScore(e)}</td>
                      <td className="num-cell">{formatTime(e)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mobile-cards">
              {rows.map((e) => (
                <div key={e.name} className="mobile-user-card">
                  <div className="mobile-card-top">
                    <div className="mobile-card-name">
                      <span
                        className={`rank-pill ${
                          e.cohort_rank <= 3 ? `rank-${e.cohort_rank}` : ""
                        }`}
                      >
                        {ordinalRank(e.cohort_rank)}
                      </span>
                      <a
                        className="user-link"
                        href={`https://leetcode.com/u/${encodeURIComponent(e.username)}/`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {e.name}
                      </a>
                    </div>
                    <div className="mobile-card-right">
                      <span className="mobile-score-pill">
                        {e.problems_solved}/{e.total_problems}
                      </span>
                      <span className="mobile-score-pill">{formatRankOrScore(e)}</span>
                    </div>
                  </div>
                  <div className="mobile-card-foot">Finish Time: {formatTime(e)}</div>
                </div>
              ))}
            </div>
          </>
        )}

        {notAttended.length > 0 ? (
          <details className="did-not-attend">
            <summary className="details-summary">
              Did Not Attend ({notAttended.length})
            </summary>
            <div className="dna-chips">
              {notAttended.map((m) => (
                <a
                  key={m.username}
                  className="dna-chip"
                  href={`https://leetcode.com/u/${encodeURIComponent(m.username)}/`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {m.name}
                </a>
              ))}
            </div>
          </details>
        ) : null}
      </>
    );
  };

  const renderCodeforces = () => {
    if (!activeCf) {
      return (
        <div className="empty-state">
          No Codeforces contest participation recorded yet.
        </div>
      );
    }

    const totalHandles = activeCf.total_with_handle || activeCf.attended_count;
    const attendedCount = activeCf.attended_count ?? activeCf.entries.length;
    const notAttended = activeCf.not_attended || [];
    const dnaCount = notAttended.length;
    const partPct = totalHandles > 0 ? ((attendedCount / totalHandles) * 100).toFixed(1) : "0.0";

    const rows = activeCf.entries.filter(
      (e) =>
        !q ||
        e.name.toLowerCase().includes(q) ||
        e.handle.toLowerCase().includes(q)
    );

    return (
      <>
        <div className="participation-strip">
          <div className="part-stat">
            <div className="part-stat-label">Attended</div>
            <div className="part-stat-val" style={{ color: "var(--green)" }}>
              {attendedCount} / {totalHandles}
            </div>
          </div>
          <div className="part-stat">
            <div className="part-stat-label">Did Not Attend</div>
            <div className="part-stat-val" style={{ color: "var(--red)" }}>
              {dnaCount}
            </div>
          </div>
          <div className="part-stat">
            <div className="part-stat-label">Participation</div>
            <div className="part-stat-val" style={{ color: "var(--primary)" }}>
              {partPct}%
            </div>
          </div>
        </div>

        <div className="podium-grid">
          {activeCf.entries.slice(0, 3).map((entry) => (
            <div
              key={entry.handle}
              className={`podium-card podium-card-${entry.cohort_rank}`}
            >
              <div className="podium-place">{ordinalRank(entry.cohort_rank)} Place</div>
              <div className="podium-name">
                <a
                  className="user-link"
                  href={`https://codeforces.com/profile/${encodeURIComponent(entry.handle)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {entry.name}
                </a>
              </div>
              <div className="podium-meta">
                Solved <strong>{entry.problems_solved}/{entry.total_problems}</strong> · Rank{" "}
                <strong>#{entry.global_rank.toLocaleString()}</strong> · Points{" "}
                <strong>{entry.points}</strong>
              </div>
            </div>
          ))}
        </div>

        {rows.length === 0 ? (
          <div className="empty-state">
            No participants match your filter in this contest.
          </div>
        ) : (
          <>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Cohort Rank</th>
                    <th>Participant Name</th>
                    <th className="num-cell">Solved</th>
                    <th className="num-cell">CF Rank</th>
                    <th className="num-cell">Points</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => (
                    <tr key={e.handle}>
                      <td>
                        <span
                          className={`rank-pill ${
                            e.cohort_rank <= 3 ? `rank-${e.cohort_rank}` : ""
                          }`}
                        >
                          {ordinalRank(e.cohort_rank)}
                        </span>
                      </td>
                      <td>
                        <a
                          className="user-link"
                          href={`https://codeforces.com/profile/${encodeURIComponent(e.handle)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {e.name}
                        </a>
                      </td>
                      <td className="num-cell">
                        <strong>
                          {e.problems_solved}/{e.total_problems}
                        </strong>
                      </td>
                      <td className="num-cell">#{e.global_rank.toLocaleString()}</td>
                      <td className="num-cell">{e.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mobile-cards">
              {rows.map((e) => (
                <div key={e.handle} className="mobile-user-card">
                  <div className="mobile-card-top">
                    <div className="mobile-card-name">
                      <span
                        className={`rank-pill ${
                          e.cohort_rank <= 3 ? `rank-${e.cohort_rank}` : ""
                        }`}
                      >
                        {ordinalRank(e.cohort_rank)}
                      </span>
                      <a
                        className="user-link"
                        href={`https://codeforces.com/profile/${encodeURIComponent(e.handle)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {e.name}
                      </a>
                    </div>
                    <div className="mobile-card-right">
                      <span className="mobile-score-pill">
                        {e.problems_solved}/{e.total_problems}
                      </span>
                      <span className="mobile-score-pill">
                        #{e.global_rank.toLocaleString()}
                      </span>
                    </div>
                  </div>
                  <div className="mobile-card-foot">Points: {e.points}</div>
                </div>
              ))}
            </div>
          </>
        )}

        {notAttended.length > 0 ? (
          <details className="did-not-attend">
            <summary className="details-summary">
              Did Not Attend ({notAttended.length})
            </summary>
            <div className="dna-chips">
              {notAttended.map((m) => (
                <a
                  key={m.handle}
                  className="dna-chip"
                  href={`https://codeforces.com/profile/${encodeURIComponent(m.handle)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {m.name}
                </a>
              ))}
            </div>
          </details>
        ) : null}
      </>
    );
  };

  const metaLine =
    platform === "leetcode"
      ? activeLc
        ? `${activeLc.ist_date} (IST) · ${
            activeLc.is_provisional
              ? "Live calculated from contest submissions"
              : "Official contest standings"
          }`
        : "Syncing recent contest history..."
      : activeCf
        ? `${activeCf.ist_date} (IST) · Official Codeforces Standings`
        : "No finished Codeforces contests found for cohort handles";

  return (
    <div className="view-pane active">
      <section className="panel">
        <div className="panel-header row-between">
          <div>
            <h2>Recent Contests Ranking</h2>
            <p className="panel-sub">{metaLine}</p>
          </div>
          <div className="filter-pills" role="group" aria-label="Contest Platform">
            <button
              type="button"
              className={`filter-pill platform-pill ${platform === "leetcode" ? "active" : ""}`}
              onClick={() => handleSwitchPlatform("leetcode")}
            >
              LeetCode
            </button>
            <button
              type="button"
              className={`filter-pill platform-pill ${platform === "codeforces" ? "active" : ""}`}
              onClick={() => handleSwitchPlatform("codeforces")}
            >
              Codeforces
            </button>
          </div>
        </div>

        <div className="toolbar">
          <select
            className="input"
            value={
              platform === "leetcode" ? activeLc?.title || "" : activeCf?.title || ""
            }
            onChange={(e) => setSelectedTitle(e.target.value)}
          >
            {platform === "leetcode" ? (
              lcList.length === 0 ? (
                <option value="">No recent contests loaded yet</option>
              ) : (
                lcList.map((item, idx) => (
                  <option key={item.title} value={item.title}>
                    {item.title}
                    {idx === 0 ? " (Latest)" : ""}
                    {item.is_provisional ? " · Live" : ""} — {item.ist_date} (
                    {item.attended_count}/{item.total_cohort ?? cohort.records.length})
                  </option>
                ))
              )
            ) : cfList.length === 0 ? (
              <option value="">No Codeforces contests loaded yet</option>
            ) : (
              cfList.map((item, idx) => (
                <option key={item.title} value={item.title}>
                  {item.title}
                  {idx === 0 ? " (Latest)" : ""} — {item.ist_date} ({item.attended_count}/
                  {item.total_with_handle})
                </option>
              ))
            )}
          </select>
          <input
            type="search"
            className="input"
            placeholder="Filter participant in contest..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {platform === "leetcode" ? renderLeetCode() : renderCodeforces()}
      </section>
    </div>
  );
};
