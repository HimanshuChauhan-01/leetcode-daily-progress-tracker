import React, { useEffect, useRef, useState } from "react";
import type { CohortState } from "../types/cohort";
import type { ApiBackendKind } from "../lib/api";
import {
  formatCompactTime,
  formatIstDisplay,
  getResetCountdownText,
} from "../lib/format";

export type ActiveView = "today" | "contest";

interface HeaderNavProps {
  cohort: CohortState | null;
  activeView: ActiveView;
  onChangeView: (view: ActiveView) => void;
  apiBackend: ApiBackendKind;
  countdownTick: number;
}

export const HeaderNav: React.FC<HeaderNavProps> = ({
  cohort,
  activeView,
  onChangeView,
  apiBackend,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (!menuOpen) return;
      const target = e.target as Node;
      if (
        navRef.current &&
        !navRef.current.contains(target) &&
        btnRef.current &&
        !btnRef.current.contains(target)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const handleSelectView = (view: ActiveView) => {
    onChangeView(view);
    setMenuOpen(false);
  };

  const countdown = getResetCountdownText();
  const backendLabel = apiBackend === "render" ? "Render API" : "Vercel Edge";

  return (
    <header className="top-bar">
      <div className="top-bar-head">
        <div className="brand">
          <div className="brand-mark">LC</div>
          <div>
            <div className="title-row">
              <h1>LeetCode Cohort</h1>
              <span className="live-dot" title={`Live cohort status (${backendLabel})`} />
            </div>
            <p className="header-meta">
              {cohort ? (
                <>
                  <span title="LeetCode UTC Day (resets 5:30 AM IST)">{cohort.ist_date}</span>
                  {" · "}
                  <span title="Daily question resets at 5:30 AM IST / 00:00 UTC">
                    {countdown}
                  </span>
                  {" · "}
                  <span title={formatIstDisplay(cohort.last_global_refresh_ist)}>
                    Updated {formatCompactTime(cohort.last_global_refresh_ist)}
                  </span>
                </>
              ) : (
                `Resets in ${countdown}`
              )}
            </p>
          </div>
        </div>

        <button
          ref={btnRef}
          className="mobile-menu-btn"
          type="button"
          aria-expanded={menuOpen}
          aria-controls="viewTabsNav"
          aria-label="Toggle navigation menu"
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((prev) => !prev);
          }}
        >
          {menuOpen ? (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <line x1="6" y1="6" x2="18" y2="18" />
              <line x1="18" y1="6" x2="6" y2="18" />
            </svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <line x1="4" y1="6" x2="20" y2="6" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="18" x2="20" y2="18" />
            </svg>
          )}
        </button>
      </div>

      <div
        ref={navRef}
        id="viewTabsNav"
        className={`view-tabs ${menuOpen ? "is-open" : ""}`}
        role="tablist"
        aria-label="Panel Views"
      >
        <button
          type="button"
          className={`view-tab ${activeView === "today" ? "active" : ""}`}
          role="tab"
          aria-selected={activeView === "today"}
          onClick={() => handleSelectView("today")}
        >
          Today's Progress
        </button>
        <button
          type="button"
          className={`view-tab ${activeView === "contest" ? "active" : ""}`}
          role="tab"
          aria-selected={activeView === "contest"}
          onClick={() => handleSelectView("contest")}
        >
          Contest Ranking
        </button>
      </div>
    </header>
  );
};
