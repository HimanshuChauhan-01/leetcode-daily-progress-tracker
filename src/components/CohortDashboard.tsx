"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { CohortState } from "../types/cohort";
import { ContestRankingView } from "./ContestRankingView";
import { HeaderNav, type ActiveView } from "./HeaderNav";
import { PinBar } from "./PinBar";
import { TodayProgressView } from "./TodayProgressView";

const PIN_STORAGE_KEY = "lc_pinned_student_key";

async function apiJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const resp = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `HTTP ${resp.status}`);
  }
  return data;
}

export const CohortDashboard: React.FC<{ initialCohort: CohortState | null }> = ({
  initialCohort,
}) => {
  const [cohort, setCohort] = useState<CohortState | null>(initialCohort);
  const [activeView, setActiveView] = useState<ActiveView>("today");
  const [pinnedKey, setPinnedKey] = useState<string>("");
  const [countdownTick, setCountdownTick] = useState(0);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(PIN_STORAGE_KEY) || "";
      if (saved) setPinnedKey(saved);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const handleSelectPin = useCallback((key: string) => {
    setPinnedKey(key);
    try {
      if (key) localStorage.setItem(PIN_STORAGE_KEY, key);
      else localStorage.removeItem(PIN_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  useEffect(() => {
    const countdownTimer = setInterval(() => setCountdownTick((n) => n + 1), 30000);

    let cancelled = false;
    if (!initialCohort) {
      apiJson<CohortState>("/api/state")
        .then((data) => {
          if (!cancelled) setCohort(data);
        })
        .catch((err) => {
          if (!cancelled) {
            setErrorBanner(
              `Failed to load cohort data: ${
                err instanceof Error ? err.message : "Unknown error"
              }`
            );
          }
        });
    }

    return () => {
      cancelled = true;
      clearInterval(countdownTimer);
    };
  }, [initialCohort]);

  return (
    <div className="page-wrap">
      <HeaderNav
        cohort={cohort}
        activeView={activeView}
        onChangeView={setActiveView}
        countdownTick={countdownTick}
      />

      <PinBar cohort={cohort} pinnedKey={pinnedKey} onSelectPin={handleSelectPin} />

      {errorBanner ? <div className="toast-banner error">{errorBanner}</div> : null}

      {!cohort ? (
        <div className="kpi-grid">
          <div className="kpi-card kpi-accent-blue">
            <div className="skeleton-line sm" />
            <div className="skeleton-line lg" />
          </div>
          <div className="kpi-card kpi-accent-green">
            <div className="skeleton-line sm" />
            <div className="skeleton-line lg" />
          </div>
          <div className="kpi-card kpi-accent-red">
            <div className="skeleton-line sm" />
            <div className="skeleton-line lg" />
          </div>
          <div className="kpi-card kpi-accent-blue">
            <div className="skeleton-line sm" />
            <div className="skeleton-line lg" />
          </div>
        </div>
      ) : activeView === "today" ? (
        <TodayProgressView cohort={cohort} />
      ) : (
        <ContestRankingView cohort={cohort} />
      )}

      <footer className="panel footer-note">
        <details>
          <summary className="details-summary">
            About Today&apos;s Count &amp; Contest Ranking
          </summary>
          <ul className="notes-list">
            <li>
              <strong>15-Minute Sync Schedule:</strong> The cohort snapshot updates once every{" "}
              <strong>15 minutes</strong> so every visitor sees identical standings with no
              in-between shifts.
            </li>
            <li>
              <strong>Daily Timing (00:00 UTC / 5:30 AM IST):</strong> Counts distinct Accepted
              submissions across both <strong>LeetCode</strong> and{" "}
              <strong>Codeforces</strong> in the current LeetCode UTC day, resetting automatically
              at <strong>5:30 AM IST</strong> (00:00 UTC). Daily target is{" "}
              <strong>3</strong> distinct questions.
            </li>
            <li>
              <strong>Contest Ranking:</strong> Ranks cohort members by performance in each recent
              LeetCode or Codeforces contest (solved count, rank/score, and finish time; best of
              two IDs when applicable, no ratings shown).
            </li>
            <li>
              <strong>No Admin Privileges:</strong> Strictly read-only public panel. Pinning your
              name saves only in your browser.
            </li>
          </ul>
        </details>
      </footer>
    </div>
  );
};
