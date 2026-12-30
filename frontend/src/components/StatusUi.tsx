import React from "react";
import type { SolveStatus } from "../types/cohort";

export const MiniBars: React.FC<{ solved: number | null; target: number }> = ({
  solved,
  target,
}) => {
  if (solved === null || solved === undefined) return null;
  const count = Math.max(1, target || 3);
  const cls = solved >= count ? "on-green" : "on-red";
  return (
    <span className="mini-bars" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={`mini-seg ${i < solved ? cls : ""}`} />
      ))}
    </span>
  );
};

export const StatusBadge: React.FC<{ status: SolveStatus; isIncomplete?: boolean }> = ({
  status,
  isIncomplete,
}) => {
  const cls =
    status === "Completed"
      ? "badge-completed"
      : status === "Pending"
        ? "badge-pending"
        : "badge-unavailable";
  return (
    <>
      <span className={`badge ${cls}`}>&#9679; {status}</span>
      {isIncomplete ? (
        <span className="cap-tag" title="LeetCode API 20-submission cap reached today">
          20+ Cap
        </span>
      ) : null}
    </>
  );
};
