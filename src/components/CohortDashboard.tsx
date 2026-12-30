"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { CohortRecord, CohortState } from "../types/cohort";
import { ContestRankingView } from "./ContestRankingView";
import { HeaderNav, type ActiveView } from "./HeaderNav";
import { PinBar } from "./PinBar";
import { TodayProgressView } from "./TodayProgressView";

const STALE_AUTO_SYNC_MS = 5 * 60 * 1000;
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

function getUsersNeedingSync(cohort: CohortState): CohortRecord[] {
  const now = Date.now();
  return cohort.records.filter((r) => {
    if (r.fetch_status === "unfetched" || !r.contest_fetched) return true;
    if (r.cf_handle && !r.cf_fetched) return true;
    if (!r.last_attempt_ist) return true;
    const ageMs = now - Date.parse(r.last_attempt_ist);
    if (Number.isFinite(ageMs) && ageMs >= STALE_AUTO_SYNC_MS) return true;
    if (r.cf_handle) {
      if (!r.cf_last_attempt_ist) return true;
      const cfAgeMs = now - Date.parse(r.cf_last_attempt_ist);
      if (Number.isFinite(cfAgeMs) && cfAgeMs >= STALE_AUTO_SYNC_MS) return true;
    }
    return false;
  });
}

export const CohortDashboard: React.FC<{ initialCohort: CohortState | null }> = ({
  initialCohort,
}) => {
  const [cohort, setCohort] = useState<CohortState | null>(initialCohort);
  const [activeView, setActiveView] = useState<ActiveView>("today");
  const [pinnedKey, setPinnedKey] = useState<string>("");
  const [countdownTick, setCountdownTick] = useState(0);
  const [syncProgress, setSyncProgress] = useState<{
    active: boolean;
    text: string;
    done: number;
    total: number;
  }>({ active: false, text: "", done: 0, total: 0 });
  const [toast, setToast] = useState<{
    text: string;
    type: "success" | "warning" | "error";
  } | null>(null);

  const isSyncingRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(PIN_STORAGE_KEY) || "";
      if (saved) setPinnedKey(saved);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const showToast = useCallback(
    (text: string, type: "success" | "warning" | "error" = "success") => {
      setToast({ text, type });
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setToast(null), 6500);
    },
    []
  );

  const handleSelectPin = useCallback((key: string) => {
    setPinnedKey(key);
    try {
      if (key) localStorage.setItem(PIN_STORAGE_KEY, key);
      else localStorage.removeItem(PIN_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const syncTargets = useCallback(async (targets: CohortRecord[]) => {
    if (isSyncingRef.current || targets.length === 0) return;
    isSyncingRef.current = true;
    setSyncProgress({
      active: true,
      text: `Syncing live LC & CF data for ${targets[0].name || targets[0].username}...`,
      done: 0,
      total: targets.length,
    });

    try {
      for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        const displayName = target.name || target.username;
        setSyncProgress({
          active: true,
          text: `Syncing live LC & CF data for ${displayName}...`,
          done: i + 1,
          total: targets.length,
        });

        try {
          await apiJson("/api/refresh", {
            method: "POST",
            body: JSON.stringify({
              username: target.username,
              mark_global_refresh: i === targets.length - 1,
            }),
          });
        } catch {
          // Keep existing cached snapshot on transient upstream errors
        }

        if (i < targets.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 550));
        }
      }

      const fresh = await apiJson<CohortState>("/api/state");
      setCohort(fresh);
    } finally {
      isSyncingRef.current = false;
      setSyncProgress({ active: false, text: "", done: 0, total: 0 });
    }
  }, []);

  useEffect(() => {
    const countdownTimer = setInterval(() => setCountdownTick((n) => n + 1), 30000);
    const pollTimer = setInterval(async () => {
      if (isSyncingRef.current) return;
      try {
        const fresh = await apiJson<CohortState>("/api/state");
        setCohort(fresh);
      } catch {
        // Ignore transient poll errors
      }
    }, 60000);

    let cancelled = false;
    (async () => {
      try {
        const data = initialCohort ?? (await apiJson<CohortState>("/api/state"));
        if (cancelled) return;
        setCohort(data);
        const stale = getUsersNeedingSync(data);
        if (stale.length > 0 && !cancelled) {
          await syncTargets(stale);
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : "Failed to load cohort data.";
          showToast(`Failed to load cohort data: ${msg}`, "error");
        }
      }
    })();

    return () => {
      cancelled = true;
      clearInterval(countdownTimer);
      clearInterval(pollTimer);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [initialCohort, showToast, syncTargets]);

  const pctSync =
    syncProgress.total > 0
      ? Math.round((syncProgress.done / syncProgress.total) * 100)
      : 0;

  return (
    <div className="page-wrap">
      <HeaderNav
        cohort={cohort}
        activeView={activeView}
        onChangeView={setActiveView}
        countdownTick={countdownTick}
      />

      <PinBar cohort={cohort} pinnedKey={pinnedKey} onSelectPin={handleSelectPin} />

      {syncProgress.active ? (
        <div className="progress-banner">
          <div className="progress-banner-top">
            <span>{syncProgress.text}</span>
            <span>
              {syncProgress.done}/{syncProgress.total}
            </span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${pctSync}%` }} />
          </div>
        </div>
      ) : null}

      {toast ? <div className={`toast-banner ${toast.type}`}>{toast.text}</div> : null}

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
