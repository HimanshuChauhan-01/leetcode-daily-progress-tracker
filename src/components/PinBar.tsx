"use client";

import React, { useMemo } from "react";
import type { CohortState } from "../types/cohort";
import { ordinalRank } from "../lib/format";
import { StatusBadge } from "./StatusUi";

interface PinBarProps {
  cohort: CohortState | null;
  pinnedKey: string;
  onSelectPin: (key: string) => void;
}

export const PinBar: React.FC<PinBarProps> = ({ cohort, pinnedKey, onSelectPin }) => {
  const sortedMembers = useMemo(() => {
    if (!cohort) return [];
    return [...cohort.records].sort((a, b) =>
      (a.name || a.username).localeCompare(b.name || b.username)
    );
  }, [cohort]);

  const pinnedRecord = useMemo(() => {
    if (!cohort || !pinnedKey) return null;
    return cohort.records.find((r) => r.username_key === pinnedKey) ?? null;
  }, [cohort, pinnedKey]);

  const profileUrl = pinnedRecord
    ? `https://leetcode.com/u/${encodeURIComponent(pinnedRecord.username)}/`
    : "";

  const latestBoard = cohort?.recent_contests_leaderboards?.[0];
  const latestEntry =
    pinnedRecord && latestBoard
      ? latestBoard.entries.find((e) => e.name === pinnedRecord.name)
      : undefined;

  let cue = "";
  if (pinnedRecord && pinnedRecord.questions_solved !== null) {
    const remaining = Math.max(0, pinnedRecord.target - pinnedRecord.questions_solved);
    const split =
      (pinnedRecord.cf_solved ?? 0) > 0
        ? ` (${pinnedRecord.lc_solved ?? 0} LC + ${pinnedRecord.cf_solved} CF)`
        : "";
    if (pinnedRecord.status === "Completed") {
      cue =
        pinnedRecord.questions_solved > pinnedRecord.target
          ? `Target complete! (+${pinnedRecord.questions_solved - pinnedRecord.target} bonus today)${split}`
          : `Daily target complete!${split}`;
    } else {
      cue = `${remaining} more question${remaining === 1 ? "" : "s"} to hit today's target${split}`;
    }
  }

  return (
    <div className="pin-bar">
      <div className="pin-bar-controls">
        <label className="pin-label" htmlFor="pinStudentSelect">
          Pin My Name
        </label>
        <select
          id="pinStudentSelect"
          className="input pin-select"
          value={pinnedRecord ? pinnedKey : ""}
          onChange={(e) => onSelectPin(e.target.value)}
        >
          <option value="">-- Select your name --</option>
          {sortedMembers.map((r) => (
            <option key={r.username_key} value={r.username_key}>
              {r.name || r.username}
            </option>
          ))}
        </select>
        {pinnedRecord ? (
          <button
            className="btn btn-secondary btn-sm"
            type="button"
            onClick={() => onSelectPin("")}
          >
            Unpin
          </button>
        ) : null}
      </div>

      {pinnedRecord ? (
        <div
          className={`pinned-card ${
            pinnedRecord.questions_solved === null
              ? "pending"
              : pinnedRecord.status === "Completed"
                ? "completed"
                : "pending"
          }`}
        >
          <div>
            <div className="pinned-title">
              <a
                className="user-link"
                href={profileUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {pinnedRecord.name}
              </a>
              {pinnedRecord.questions_solved !== null
                ? ` — ${pinnedRecord.questions_solved}/${pinnedRecord.target} Solved Today`
                : ""}
            </div>
            <div className="pinned-sub">
              {pinnedRecord.questions_solved === null
                ? pinnedRecord.error_message || "Today's status is syncing..."
                : cue}
            </div>
          </div>

          <div className="pinned-right">
            {latestEntry && latestBoard ? (
              <span className="pinned-meta-pill">
                {latestBoard.title}: <strong>{ordinalRank(latestEntry.cohort_rank)}</strong>
              </span>
            ) : null}
            <StatusBadge
              status={pinnedRecord.status}
              isIncomplete={pinnedRecord.is_incomplete}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
};
