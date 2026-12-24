/* Read-only Today-only + Per-Contest Ranking public panel controller */

const STALE_AUTO_SYNC_MS = 5 * 60 * 1000;
const PIN_STORAGE_KEY = "lc_pinned_student_key";

const state = {
  cohort: null,
  activeView: "today",
  contestPlatform: "leetcode",
  statusFilter: "All",
  selectedContestTitle: "",
  pinnedKey: localStorage.getItem(PIN_STORAGE_KEY) || "",
  isSyncing: false,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatIstDisplay(isoStr) {
  if (!isoStr) return "Syncing...";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(isoStr)) {
    return `${isoStr.slice(0, 10)} ${isoStr.slice(11, 19)} IST`;
  }
  return isoStr;
}

function formatCompactTime(isoStr) {
  if (!isoStr) return "Syncing...";
  const ms = Date.parse(isoStr);
  if (Number.isFinite(ms)) {
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return "Just now";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  }
  return formatIstDisplay(isoStr);
}

function miniBarsHtml(solved, target) {
  if (solved === null || solved === undefined) return "";
  const count = Math.max(1, target || 3);
  const segs = [];
  const cls = solved >= count ? "on-green" : "on-red";
  for (let i = 0; i < count; i++) {
    segs.push(`<span class="mini-seg ${i < solved ? cls : ""}"></span>`);
  }
  return `<span class="mini-bars" aria-hidden="true">${segs.join("")}</span>`;
}

function showToast(message, type = "success") {
  const el = $("toastBanner");
  el.className = `toast-banner ${type}`;
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), 6500);
}

async function apiJson(url, options = {}) {
  const resp = await fetch(url, {
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || `HTTP ${resp.status}`);
  }
  return data;
}

function statusBadgeHtml(status, isIncomplete) {
  let cls = "badge-unavailable";
  if (status === "Completed") cls = "badge-completed";
  else if (status === "Pending") cls = "badge-pending";

  let html = `<span class="badge ${cls}">&#9679; ${escapeHtml(status)}</span>`;
  if (isIncomplete) {
    html += `<span class="cap-tag" title="LeetCode API 20-submission cap reached today">20+ Cap</span>`;
  }
  return html;
}

function ordinalRank(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

function formatFinishSeconds(sec) {
  if (!sec || sec <= 0) return "—";
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}m ${String(rem).padStart(2, "0")}s`;
}

function getResetCountdownText() {
  const now = new Date();
  const utcMinsNow = now.getUTCHours() * 60 + now.getUTCMinutes();
  const minsLeft = Math.max(0, 24 * 60 - utcMinsNow);
  const hrsLeft = Math.floor(minsLeft / 60);
  const remMins = minsLeft % 60;
  return `${hrsLeft}h ${remMins}m to reset`;
}

function renderHeaderMeta() {
  const metaEl = $("dashboardMeta");
  if (!metaEl) return;
  const c = state.cohort;
  if (!c) {
    metaEl.textContent = `Resets in ${getResetCountdownText()}`;
    return;
  }
  const fullIst = formatIstDisplay(c.last_global_refresh_ist);
  metaEl.innerHTML =
    `<span title="LeetCode UTC Day (resets 5:30 AM IST)">${escapeHtml(c.ist_date)}</span>` +
    ` &middot; <span title="Daily question resets at 5:30 AM IST / 00:00 UTC">${escapeHtml(getResetCountdownText())}</span>` +
    ` &middot; <span title="${escapeHtml(fullIst)}">Updated ${escapeHtml(formatCompactTime(c.last_global_refresh_ist))}</span>`;
}

function updateIstCountdown() {
  renderHeaderMeta();
}

function renderPinnedStudent() {
  const c = state.cohort;
  const selectEl = $("pinStudentSelect");
  const clearBtn = $("clearPinBtn");
  const cardEl = $("pinnedStatusCard");
  if (!c || !selectEl) return;

  const sortedByName = [...c.records].sort((a, b) =>
    (a.name || a.username).toLowerCase().localeCompare((b.name || b.username).toLowerCase())
  );

  selectEl.innerHTML = [
    `<option value="">-- Select your name --</option>`,
    ...sortedByName.map(
      (r) =>
        `<option value="${escapeHtml(r.username_key)}" ${
          r.username_key === state.pinnedKey ? "selected" : ""
        }>${escapeHtml(r.name || r.username)}</option>`
    ),
  ].join("");

  const rec = sortedByName.find((r) => r.username_key === state.pinnedKey);
  if (!rec) {
    clearBtn.classList.add("hidden");
    cardEl.classList.add("hidden");
    cardEl.className = "pinned-card hidden";
    return;
  }

  clearBtn.classList.remove("hidden");

  if (state.activeView === "contest") {
    const list = c.recent_contests_leaderboards || [];
    const active = list.find((item) => item.title === state.selectedContestTitle) || list[0];
    if (!active) {
      cardEl.className = "pinned-card";
      cardEl.innerHTML = `
        <div>
          <div class="pinned-title">${escapeHtml(rec.name)}</div>
          <div class="pinned-sub">Waiting for recent contest data...</div>
        </div>
      `;
      return;
    }
    const entry = active.entries.find((e) => e.name === rec.name);
    if (entry) {
      const metric =
        entry.global_rank !== null && entry.global_rank !== undefined
          ? `Rank #${entry.global_rank.toLocaleString()}`
          : `${entry.score}/${entry.max_score ?? 19} pts`;
      cardEl.className = "pinned-card completed";
      cardEl.innerHTML = `
        <div>
          <div class="pinned-title">${escapeHtml(rec.name)} &mdash; ${ordinalRank(entry.cohort_rank)} Place in ${escapeHtml(active.title)}</div>
          <div class="pinned-sub">Solved <strong>${entry.problems_solved}/${entry.total_problems}</strong> &middot; ${escapeHtml(metric)} &middot; Finish Time: ${formatFinishSeconds(entry.finish_time_seconds)}</div>
        </div>
        <span class="rank-pill rank-${entry.cohort_rank <= 3 ? entry.cohort_rank : ""}">${ordinalRank(entry.cohort_rank)}</span>
      `;
    } else {
      cardEl.className = "pinned-card pending";
      cardEl.innerHTML = `
        <div>
          <div class="pinned-title">${escapeHtml(rec.name)} &mdash; Did Not Attend ${escapeHtml(active.title)}</div>
          <div class="pinned-sub">No accepted submissions recorded during this contest window.</div>
        </div>
        <span class="badge badge-pending">Not Attended</span>
      `;
    }
    return;
  }

  const profileUrl = `https://leetcode.com/u/${encodeURIComponent(rec.username)}/`;
  if (rec.questions_solved === null) {
    cardEl.className = "pinned-card";
    cardEl.innerHTML = `
      <div>
        <div class="pinned-title"><a class="user-link" href="${profileUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(rec.name)}</a></div>
        <div class="pinned-sub">${escapeHtml(rec.error_message || "Today's status is syncing...")}</div>
      </div>
      ${statusBadgeHtml(rec.status, rec.is_incomplete)}
    `;
    return;
  }

  const remaining = Math.max(0, rec.target - rec.questions_solved);
  const split =
    (rec.cf_solved ?? 0) > 0
      ? ` (${rec.lc_solved ?? 0} LC + ${rec.cf_solved} CF)`
      : "";
  const cue =
    rec.status === "Completed"
      ? rec.questions_solved > rec.target
        ? `Target complete! (+${rec.questions_solved - rec.target} bonus today)${split}`
        : `Daily target complete!${split}`
      : `${remaining} more question${remaining === 1 ? "" : "s"} to hit today's target${split}`;

  const latestBoard = c.recent_contests_leaderboards?.[0];
  const latestEntry = latestBoard?.entries?.find((e) => e.name === rec.name);
  const metaPills = latestEntry
    ? `<span class="pinned-meta-pill">${escapeHtml(latestBoard.title)}: <strong>${ordinalRank(latestEntry.cohort_rank)}</strong></span>`
    : "";

  cardEl.className = `pinned-card ${rec.status === "Completed" ? "completed" : "pending"}`;
  cardEl.innerHTML = `
    <div>
      <div class="pinned-title"><a class="user-link" href="${profileUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(rec.name)}</a> &mdash; ${rec.questions_solved}/${rec.target} Solved Today</div>
      <div class="pinned-sub">${escapeHtml(cue)}</div>
    </div>
    <div class="pinned-right">
      ${metaPills}
      ${statusBadgeHtml(rec.status, rec.is_incomplete)}
    </div>
  `;
}

function renderKpiCards(summary, target) {
  const total = summary.total_participants ?? 0;
  const completed = summary.completed_count ?? 0;
  const pending = summary.pending_count ?? 0;
  const unavailable = summary.unavailable_count ?? 0;
  const pctNum = Math.min(Math.max(Number(summary.completion_percentage ?? 0), 0), 100);
  const pct = pctNum.toFixed(1);
  const pendingSub =
    unavailable > 0
      ? `Fewer than ${target} questions (${unavailable} unavailable)`
      : `Fewer than ${target} questions`;

  $("kpiGrid").innerHTML = `
    <div class="kpi-card kpi-accent-blue">
      <div class="kpi-label">Total Cohort</div>
      <div class="kpi-value">${total}</div>
      <div class="kpi-sub">Registered students</div>
    </div>
    <div class="kpi-card kpi-accent-green">
      <div class="kpi-label">Completed Today</div>
      <div class="kpi-value kpi-green">${completed}</div>
      <div class="kpi-sub">Solved ${target}+ distinct questions</div>
    </div>
    <div class="kpi-card kpi-accent-red">
      <div class="kpi-label">Pending Today</div>
      <div class="kpi-value kpi-red">${pending}</div>
      <div class="kpi-sub">${escapeHtml(pendingSub)}</div>
    </div>
    <div class="kpi-card kpi-accent-blue">
      <div class="kpi-label">Overall Completion</div>
      <div class="kpi-value kpi-blue">${pct}%</div>
      <div class="kpi-sub">${completed} of ${total} completed today</div>
      <div class="kpi-mini-track"><div class="kpi-mini-fill" style="width:${pctNum}%"></div></div>
    </div>
  `;
}

function getFilteredSortedRecords() {
  const c = state.cohort;
  if (!c) return [];

  const search = $("tableSearchInput").value.trim().toLowerCase();
  const sortKey = $("tableSortSelect").value;

  const filtered = c.records.filter((r) => {
    const displayName = (r.name || r.username).toLowerCase();
    if (search && !displayName.includes(search) && !r.username.toLowerCase().includes(search)) {
      return false;
    }
    if (state.statusFilter !== "All" && r.status !== state.statusFilter) return false;
    return true;
  });

  filtered.sort((a, b) => {
    const aname = (a.name || a.username).toLowerCase();
    const bname = (b.name || b.username).toLowerCase();
    if (sortKey === "completed_first") {
      const rank = { Completed: 0, Pending: 1, "Data Unavailable": 2 };
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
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
      const rank = { Pending: 0, "Data Unavailable": 1, Completed: 2 };
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return (a.questions_solved ?? -1) - (b.questions_solved ?? -1);
    }
    return aname.localeCompare(bname);
  });

  return filtered;
}

function renderProgressTable() {
  const container = $("progressTableContainer");
  const mobileContainer = $("progressMobileCards");
  const rows = getFilteredSortedRecords();

  if (rows.length === 0) {
    const emptyHtml = `<div class="empty-state">No participants match the current search or status filter.</div>`;
    container.innerHTML = emptyHtml;
    mobileContainer.innerHTML = emptyHtml;
    return;
  }

  const formatSplit = (r) =>
    r.questions_solved !== null && (r.cf_solved ?? 0) > 0
      ? `${r.lc_solved ?? 0} LC + ${r.cf_solved} CF`
      : "";

  const buildSolvedHtml = (r) => {
    if (r.status === "Data Unavailable") {
      return `<span class="muted-label">${escapeHtml(r.error_message || "Data unavailable")}</span>`;
    }
    if (!r.solved_problems || r.solved_problems.length === 0) {
      return `<span class="muted-label">No accepted problems today</span>`;
    }
    const maxShow = 4;
    const chips = r.solved_problems
      .slice(0, maxShow)
      .map((p) => {
        const isCf = p.platform === "codeforces";
        const chipCls = isCf ? "problem-chip cf-chip" : "problem-chip";
        const prefix = isCf ? `<span class="chip-tag">CF</span>` : "";
        const platformLabel = isCf ? "Codeforces" : "LeetCode";
        return `<a class="${chipCls}" href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer" title="Solved on ${platformLabel} at ${escapeHtml(p.ist_time)} IST">${prefix}${escapeHtml(p.title)}</a>`;
      })
      .join("");
    const extra =
      r.solved_problems.length > maxShow
        ? `<span class="more-chip" title="${escapeHtml(r.solved_problems.slice(maxShow).map((p) => p.title).join(", "))}">+${r.solved_problems.length - maxShow} more</span>`
        : "";
    let out = `<div class="problem-chips">${chips}${extra}</div>`;
    if (r.error_message) {
      out += `<div class="muted-label" style="margin-top:4px;">Note: ${escapeHtml(r.error_message)}</div>`;
    }
    return out;
  };

  const bodyHtml = rows
    .map((r, idx) => {
      const profileUrl = `https://leetcode.com/u/${encodeURIComponent(r.username)}/`;
      const solvedText = r.questions_solved === null ? "N/A" : `${r.questions_solved}/${r.target}`;
      const splitText = formatSplit(r);
      const splitHtml = splitText ? `<div class="split-sub">${escapeHtml(splitText)}</div>` : "";
      const solvedCol = buildSolvedHtml(r);
      const displayName = r.name || r.username;
      const fullIst = formatIstDisplay(r.last_updated_ist);
      return `
        <tr>
          <td class="num-cell" style="color: var(--muted);">${idx + 1}</td>
          <td><a class="user-link" href="${profileUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(displayName)}</a></td>
          <td class="num-cell"><div class="solved-cell">${miniBarsHtml(r.questions_solved, r.target)}<strong>${solvedText}</strong></div>${splitHtml}</td>
          <td>${statusBadgeHtml(r.status, r.is_incomplete)}</td>
          <td>${solvedCol}</td>
          <td class="muted-label" style="white-space:nowrap;" title="${escapeHtml(fullIst)}">${escapeHtml(formatCompactTime(r.last_updated_ist))}</td>
        </tr>
      `;
    })
    .join("");

  container.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th class="num-cell">#</th>
          <th>Participant Name</th>
          <th class="num-cell">Solved Today</th>
          <th>Status</th>
          <th>Questions Solved Today</th>
          <th>Updated</th>
        </tr>
      </thead>
      <tbody>${bodyHtml}</tbody>
    </table>
  `;

  mobileContainer.innerHTML = rows
    .map((r, idx) => {
      const profileUrl = `https://leetcode.com/u/${encodeURIComponent(r.username)}/`;
      const solvedText =
        r.questions_solved === null ? "N/A" : `${r.questions_solved}/${r.target}`;
      const splitText = formatSplit(r);
      const splitBadge = splitText ? ` · ${escapeHtml(splitText)}` : "";
      const displayName = r.name || r.username;
      const noteHtml =
        r.status === "Data Unavailable" || r.error_message
          ? `<div class="muted-label">${escapeHtml(r.error_message || "Data unavailable")}</div>`
          : "";
      return `
        <div class="mobile-user-card">
          <div class="mobile-card-top">
            <div class="mobile-card-name">
              <span class="mobile-rank">#${idx + 1}</span>
              <a class="user-link" href="${profileUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(displayName)}</a>
            </div>
            <div class="mobile-card-right">
              <span class="mobile-score-pill">${solvedText}</span>
              ${statusBadgeHtml(r.status, r.is_incomplete)}
            </div>
          </div>
          ${noteHtml}
          <div class="mobile-card-foot">Updated: ${escapeHtml(formatIstDisplay(r.last_updated_ist))}${splitBadge}</div>
        </div>
      `;
    })
    .join("");
}

function renderCharts() {
  const c = state.cohort;
  if (!c) return;

  const {
    total_participants: total,
    completed_count: completed,
    pending_count: pending,
    unavailable_count: unavailable,
    completion_percentage: pct,
  } = c.summary;

  $("overallBarCard").innerHTML = `
    <div class="row-between" style="margin-bottom:0.45rem;">
      <strong>Overall Today Completion</strong>
      <strong style="color:var(--primary);">${Number(pct).toFixed(1)}% (${completed}/${total})</strong>
    </div>
    <div class="progress-track">
      <div class="progress-fill" style="width:${Math.min(Math.max(pct, 0), 100)}%;"></div>
    </div>
  `;

  if (typeof window.Plotly === "undefined") return;

  const isMobile = window.innerWidth <= 640;

  const pieLabels = [`Completed (${completed})`, `Pending (${pending})`];
  const pieVals = [completed, pending];
  const pieColors = ["#16A34A", "#EF4444"];
  if (unavailable > 0) {
    pieLabels.push(`Unavailable (${unavailable})`);
    pieVals.push(unavailable);
    pieColors.push("#94A3B8");
  }

  Plotly.react(
    "pieChart",
    [
      {
        type: "pie",
        labels: pieLabels,
        values: pieVals,
        hole: 0.58,
        direction: "clockwise",
        sort: false,
        marker: { colors: pieColors, line: { color: "#FFFFFF", width: 2.5 } },
        textinfo: "percent",
        textposition: "inside",
        insidetextorientation: "horizontal",
        textfont: { color: "#FFFFFF", size: isMobile ? 11 : 13, family: "Inter, system-ui, sans-serif" },
        hovertemplate: "%{label}: %{value} participant(s) (%{percent})<extra></extra>",
      },
    ],
    {
      title: {
        text: "Completed vs Pending Today",
        font: { size: isMobile ? 14 : 15, color: "#0F172A" },
        y: 0.96,
      },
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(0,0,0,0)",
      margin: isMobile ? { t: 48, b: 48, l: 10, r: 10 } : { t: 55, b: 50, l: 20, r: 20 },
      height: isMobile ? 280 : 330,
      legend: {
        orientation: "h",
        y: -0.06,
        x: 0.5,
        xanchor: "center",
        font: { size: isMobile ? 11 : 12, color: "#334155" },
      },
      annotations: [
        {
          text: `<b>${Number(pct).toFixed(0)}%</b><br><span style="font-size:${isMobile ? 10 : 11}px;color:#64748B;">${completed}/${total} Done</span>`,
          x: 0.5,
          y: 0.5,
          showarrow: false,
          font: { size: isMobile ? 17 : 20, color: "#0F172A" },
        },
      ],
    },
    { responsive: true, displayModeBar: false }
  );

  const buckets = { 0: 0, 1: 0, 2: 0, "3+": 0 };
  for (const r of c.records) {
    if (r.questions_solved === null) continue;
    if (r.questions_solved === 0) buckets[0] += 1;
    else if (r.questions_solved === 1) buckets[1] += 1;
    else if (r.questions_solved === 2) buckets[2] += 1;
    else buckets["3+"] += 1;
  }
  const distVals = [buckets[0], buckets[1], buckets[2], buckets["3+"]];
  const maxDist = Math.max(3, ...distVals);

  Plotly.react(
    "distChart",
    [
      {
        type: "bar",
        x: isMobile ? ["0", "1", "2", "3+"] : ["0 Solved", "1 Solved", "2 Solved", "3+ Solved"],
        y: distVals,
        width: 0.55,
        marker: { color: ["#EF4444", "#F97316", "#F59E0B", "#16A34A"] },
        text: distVals.map(String),
        textposition: "outside",
        cliponaxis: false,
        textfont: { size: isMobile ? 12 : 13, color: "#0F172A" },
        hovertemplate: "%{x} solved: %{y} participant(s)<extra></extra>",
      },
    ],
    {
      title: {
        text: "Distribution (0, 1, 2, 3+ Solved Today)",
        font: { size: isMobile ? 14 : 15, color: "#0F172A" },
        y: 0.96,
      },
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(0,0,0,0)",
      margin: isMobile ? { t: 48, b: 36, l: 38, r: 12 } : { t: 55, b: 40, l: 48, r: 20 },
      height: isMobile ? 275 : 330,
      xaxis: { showgrid: false, tickfont: { size: isMobile ? 11 : 12, color: "#334155" } },
      yaxis: {
        title: { text: isMobile ? "" : "Participants", font: { size: 12, color: "#475569" } },
        gridcolor: "#E2E8F0",
        zerolinecolor: "#CBD5E1",
        range: [0, Math.ceil(maxDist * 1.22)],
        nticks: 6,
        tickformat: "d",
      },
    },
    { responsive: true, displayModeBar: false }
  );

  const validRecs = c.records
    .filter((r) => r.questions_solved !== null)
    .sort(
      (a, b) =>
        a.questions_solved - b.questions_solved ||
        (b.name || b.username).localeCompare(a.name || a.username)
    );

  if (validRecs.length === 0) {
    Plotly.purge("barsChart");
    $("barsChart").innerHTML = `<div class="empty-state">Syncing individual LeetCode progress bars...</div>`;
    return;
  }

  const formatBarLabel = (name) => {
    if (!isMobile || name.length <= 15) return name;
    return `${name.slice(0, 14)}…`;
  };

  const maxX = Math.max(c.target + 1, 4, ...validRecs.map((r) => r.questions_solved));
  Plotly.react(
    "barsChart",
    [
      {
        type: "bar",
        orientation: "h",
        y: validRecs.map((r) => formatBarLabel(r.name || r.username)),
        customdata: validRecs.map((r) => r.name || r.username),
        x: validRecs.map((r) => r.questions_solved),
        width: 0.65,
        marker: {
          color: validRecs.map((r) => (r.status === "Completed" ? "#16A34A" : "#EF4444")),
        },
        text: validRecs.map((r) => ` ${r.questions_solved}/${r.target}`),
        textposition: "outside",
        cliponaxis: false,
        textfont: { size: isMobile ? 10.5 : 12, color: "#334155" },
        hovertemplate: "%{customdata}: %{x} distinct solved today<extra></extra>",
      },
    ],
    {
      title: {
        text: "Individual Progress Today",
        font: { size: isMobile ? 14 : 15, color: "#0F172A" },
        y: 0.98,
      },
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(0,0,0,0)",
      margin: isMobile
        ? { t: 58, b: 40, l: 108, r: 40 }
        : { t: 62, b: 45, l: 175, r: 55 },
      height: Math.max(360, validRecs.length * (isMobile ? 27 : 30) + 115),
      yaxis: {
        automargin: true,
        tickfont: { size: isMobile ? 10.5 : 12, color: "#0F172A" },
      },
      xaxis: {
        title: {
          text: isMobile ? "Solved Today (LC Day)" : "Distinct Accepted Questions (LeetCode Day)",
          font: { size: isMobile ? 11 : 12, color: "#475569" },
        },
        gridcolor: "#E2E8F0",
        zerolinecolor: "#94A3B8",
        range: [0, maxX + (isMobile ? 0.95 : 0.75)],
        dtick: isMobile && maxX > 6 ? 2 : 1,
      },
      shapes: [
        {
          type: "line",
          x0: c.target,
          x1: c.target,
          y0: -0.5,
          y1: validRecs.length - 0.5,
          line: { color: "#2563EB", width: 2, dash: "dash" },
        },
      ],
      annotations: [
        {
          x: c.target,
          y: 1.03,
          yref: "paper",
          text: `<b>Target (${c.target})</b>`,
          showarrow: false,
          font: { color: "#2563EB", size: isMobile ? 11 : 12 },
          bgcolor: "#EFF6FF",
          bordercolor: "#BFDBFE",
          borderwidth: 1,
          borderpad: 3,
        },
      ],
    },
    { responsive: true, displayModeBar: false }
  );
}

function renderCodeforcesContests() {
  const c = state.cohort;
  if (!c) return;
  const list = c.codeforces_contests_leaderboards || [];
  const selectEl = $("recentContestSelect");
  const stripEl = $("contestParticipationSummary");
  const podiumEl = $("recentContestPodium");
  const tableEl = $("recentContestTable");
  const mobileEl = $("recentContestMobile");
  const dnaDetails = $("didNotAttendDetails");
  const dnaSummary = $("didNotAttendSummary");
  const dnaList = $("didNotAttendList");

  if (list.length === 0) {
    selectEl.innerHTML = `<option value="">No Codeforces contests loaded yet</option>`;
    $("recentContestMeta").textContent = "No finished Codeforces contests found for cohort handles";
    stripEl.innerHTML = "";
    podiumEl.innerHTML = "";
    tableEl.innerHTML = `<div class="empty-state">No Codeforces contest participation recorded yet.</div>`;
    mobileEl.innerHTML = tableEl.innerHTML;
    dnaDetails.classList.add("hidden");
    return;
  }

  if (!state.selectedContestTitle || !list.some((item) => item.title === state.selectedContestTitle)) {
    state.selectedContestTitle = list[0].title;
  }

  selectEl.innerHTML = list
    .map(
      (item, idx) =>
        `<option value="${escapeHtml(item.title)}" ${
          item.title === state.selectedContestTitle ? "selected" : ""
        }>${escapeHtml(item.title)}${idx === 0 ? " (Latest)" : ""} — ${escapeHtml(item.ist_date)} (${item.attended_count}/${item.total_with_handle})</option>`
    )
    .join("");

  const active = list.find((item) => item.title === state.selectedContestTitle) || list[0];
  const totalHandles = active.total_with_handle || active.attended_count;
  const attendedCount = active.attended_count ?? active.entries.length;
  const notAttended = active.not_attended || [];
  const dnaCount = notAttended.length;
  const partPct = totalHandles > 0 ? ((attendedCount / totalHandles) * 100).toFixed(1) : "0.0";

  $("recentContestMeta").textContent = `${active.ist_date} (IST) · Official Codeforces Standings`;
  stripEl.innerHTML = `
    <div class="part-stat"><div class="part-stat-label">Attended</div><div class="part-stat-val" style="color: var(--green);">${attendedCount} / ${totalHandles}</div></div>
    <div class="part-stat"><div class="part-stat-label">Did Not Attend</div><div class="part-stat-val" style="color: var(--red);">${dnaCount}</div></div>
    <div class="part-stat"><div class="part-stat-label">Participation</div><div class="part-stat-val" style="color: var(--primary);">${partPct}%</div></div>
  `;

  if (notAttended.length > 0) {
    dnaDetails.classList.remove("hidden");
    dnaSummary.textContent = `Did Not Attend (${notAttended.length})`;
    dnaList.innerHTML = notAttended
      .map((m) => `<a class="dna-chip" href="https://codeforces.com/profile/${encodeURIComponent(m.handle)}" target="_blank" rel="noopener noreferrer">${escapeHtml(m.name)}</a>`)
      .join("");
  } else {
    dnaDetails.classList.add("hidden");
  }

  podiumEl.innerHTML = active.entries
    .slice(0, 3)
    .map((entry) => {
      const profileUrl = `https://codeforces.com/profile/${encodeURIComponent(entry.handle)}`;
      return `
        <div class="podium-card podium-card-${entry.cohort_rank}">
          <div class="podium-place">${ordinalRank(entry.cohort_rank)} Place</div>
          <div class="podium-name"><a class="user-link" href="${profileUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(entry.name)}</a></div>
          <div class="podium-meta">Solved <strong>${entry.problems_solved}/${entry.total_problems}</strong> &middot; Rank <strong>#${entry.global_rank.toLocaleString()}</strong> &middot; Points <strong>${entry.points}</strong></div>
        </div>
      `;
    })
    .join("");

  const q = $("recentContestSearch").value.trim().toLowerCase();
  const rows = active.entries.filter(
    (e) => !q || e.name.toLowerCase().includes(q) || e.handle.toLowerCase().includes(q)
  );
  if (rows.length === 0) {
    const empty = `<div class="empty-state">No participants match your filter in this contest.</div>`;
    tableEl.innerHTML = empty;
    mobileEl.innerHTML = empty;
    return;
  }

  tableEl.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Cohort Rank</th>
          <th>Participant Name</th>
          <th class="num-cell">Solved</th>
          <th class="num-cell">CF Rank</th>
          <th class="num-cell">Points</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map((e) => {
            const profileUrl = `https://codeforces.com/profile/${encodeURIComponent(e.handle)}`;
            const extraCls = e.cohort_rank <= 3 ? `rank-${e.cohort_rank}` : "";
            return `
              <tr>
                <td><span class="rank-pill ${extraCls}">${ordinalRank(e.cohort_rank)}</span></td>
                <td><a class="user-link" href="${profileUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(e.name)}</a></td>
                <td class="num-cell"><strong>${e.problems_solved}/${e.total_problems}</strong></td>
                <td class="num-cell">#${e.global_rank.toLocaleString()}</td>
                <td class="num-cell">${e.points}</td>
              </tr>
            `;
          })
          .join("")}
      </tbody>
    </table>
  `;

  mobileEl.innerHTML = rows
    .map((e) => {
      const profileUrl = `https://codeforces.com/profile/${encodeURIComponent(e.handle)}`;
      const extraCls = e.cohort_rank <= 3 ? `rank-${e.cohort_rank}` : "";
      return `
        <div class="mobile-user-card">
          <div class="mobile-card-top">
            <div class="mobile-card-name">
              <span class="rank-pill ${extraCls}">${ordinalRank(e.cohort_rank)}</span>
              <a class="user-link" href="${profileUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(e.name)}</a>
            </div>
            <div class="mobile-card-right">
              <span class="mobile-score-pill">${e.problems_solved}/${e.total_problems}</span>
              <span class="mobile-score-pill">#${e.global_rank.toLocaleString()}</span>
            </div>
          </div>
          <div class="mobile-card-foot">Points: ${e.points}</div>
        </div>
      `;
    })
    .join("");
}

function renderRecentContests() {
  if (state.contestPlatform === "codeforces") {
    renderCodeforcesContests();
    return;
  }
  const c = state.cohort;
  if (!c) return;

  const list = c.recent_contests_leaderboards || [];
  const selectEl = $("recentContestSelect");
  const stripEl = $("contestParticipationSummary");
  const podiumEl = $("recentContestPodium");
  const tableEl = $("recentContestTable");
  const mobileEl = $("recentContestMobile");
  const dnaDetails = $("didNotAttendDetails");
  const dnaSummary = $("didNotAttendSummary");
  const dnaList = $("didNotAttendList");

  if (list.length === 0) {
    selectEl.innerHTML = `<option value="">No recent contests loaded yet</option>`;
    $("recentContestMeta").textContent = "Syncing recent contest history...";
    stripEl.innerHTML = "";
    podiumEl.innerHTML = "";
    tableEl.innerHTML = `<div class="empty-state">No recent contest history available yet.</div>`;
    mobileEl.innerHTML = tableEl.innerHTML;
    dnaDetails.classList.add("hidden");
    return;
  }

  if (!state.selectedContestTitle || !list.some((item) => item.title === state.selectedContestTitle)) {
    state.selectedContestTitle = list[0].title;
  }

  selectEl.innerHTML = list
    .map(
      (item, idx) =>
        `<option value="${escapeHtml(item.title)}" ${
          item.title === state.selectedContestTitle ? "selected" : ""
        }>${escapeHtml(item.title)}${idx === 0 ? " (Latest)" : ""}${
          item.is_provisional ? " · Live" : ""
        } — ${escapeHtml(item.ist_date)} (${item.attended_count}/${item.total_cohort ?? c.records.length})</option>`
    )
    .join("");

  const active = list.find((item) => item.title === state.selectedContestTitle) || list[0];
  const totalCohort = active.total_cohort ?? c.records.length;
  const attendedCount = active.attended_count ?? active.entries.length;
  const notAttended = active.not_attended || [];
  const dnaCount = notAttended.length || Math.max(0, totalCohort - attendedCount);
  const partPct = totalCohort > 0 ? ((attendedCount / totalCohort) * 100).toFixed(1) : "0.0";

  const modeTag = active.is_provisional
    ? "Live calculated from contest submissions"
    : "Official contest standings";
  $("recentContestMeta").textContent = `${active.ist_date} (IST) · ${modeTag}`;

  stripEl.innerHTML = `
    <div class="part-stat">
      <div class="part-stat-label">Attended</div>
      <div class="part-stat-val" style="color: var(--green);">${attendedCount} / ${totalCohort}</div>
    </div>
    <div class="part-stat">
      <div class="part-stat-label">Did Not Attend</div>
      <div class="part-stat-val" style="color: var(--red);">${dnaCount}</div>
    </div>
    <div class="part-stat">
      <div class="part-stat-label">Participation</div>
      <div class="part-stat-val" style="color: var(--primary);">${partPct}%</div>
    </div>
  `;

  if (notAttended.length > 0) {
    dnaDetails.classList.remove("hidden");
    dnaSummary.textContent = `Did Not Attend (${notAttended.length})`;
    dnaList.innerHTML = notAttended
      .map(
        (m) =>
          `<a class="dna-chip" href="https://leetcode.com/u/${encodeURIComponent(m.username)}/" target="_blank" rel="noopener noreferrer">${escapeHtml(m.name)}</a>`
      )
      .join("");
  } else {
    dnaDetails.classList.add("hidden");
  }

  const formatRankOrScore = (entry) => {
    if (entry.global_rank !== null && entry.global_rank !== undefined) {
      return `#${entry.global_rank.toLocaleString()}`;
    }
    if (entry.score !== null && entry.score !== undefined) {
      return `${entry.score}/${entry.max_score ?? 19} pts`;
    }
    return "—";
  };

  const formatTimeWithPenalty = (entry) => {
    const base = formatFinishSeconds(entry.finish_time_seconds);
    if (entry.penalties > 0) {
      return `${base} (${entry.penalties} wrong)`;
    }
    return base;
  };

  const top3 = active.entries.slice(0, 3);
  podiumEl.innerHTML = top3
    .map((entry) => {
      const profileUrl = `https://leetcode.com/u/${encodeURIComponent(entry.username)}/`;
      const cls = `podium-card podium-card-${entry.cohort_rank}`;
      const metricLabel = active.is_provisional ? "Score" : "Contest Rank";
      return `
        <div class="${cls}">
          <div class="podium-place">${ordinalRank(entry.cohort_rank)} Place</div>
          <div class="podium-name"><a class="user-link" href="${profileUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(entry.name)}</a></div>
          <div class="podium-meta">
            Solved <strong>${entry.problems_solved}/${entry.total_problems}</strong> &middot;
            ${metricLabel} <strong>${formatRankOrScore(entry)}</strong> &middot;
            Time <strong>${formatTimeWithPenalty(entry)}</strong>
          </div>
        </div>
      `;
    })
    .join("");

  const q = $("recentContestSearch").value.trim().toLowerCase();
  const rows = active.entries.filter(
    (e) =>
      !q ||
      e.name.toLowerCase().includes(q) ||
      e.username.toLowerCase().includes(q)
  );

  if (rows.length === 0) {
    const empty = `<div class="empty-state">No participants match your filter in this contest.</div>`;
    tableEl.innerHTML = empty;
    mobileEl.innerHTML = empty;
    return;
  }

  const colHeader = active.is_provisional ? "Contest Score" : "Contest Rank";

  tableEl.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Cohort Rank</th>
          <th>Participant Name</th>
          <th class="num-cell">Problems Solved</th>
          <th class="num-cell">${colHeader}</th>
          <th class="num-cell">Finish Time</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map((e) => {
            const profileUrl = `https://leetcode.com/u/${encodeURIComponent(e.username)}/`;
            const extraCls = e.cohort_rank <= 3 ? `rank-${e.cohort_rank}` : "";
            return `
              <tr>
                <td><span class="rank-pill ${extraCls}">${ordinalRank(e.cohort_rank)}</span></td>
                <td><a class="user-link" href="${profileUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(e.name)}</a></td>
                <td class="num-cell"><strong>${e.problems_solved}/${e.total_problems}</strong></td>
                <td class="num-cell">${formatRankOrScore(e)}</td>
                <td class="num-cell">${formatTimeWithPenalty(e)}</td>
              </tr>
            `;
          })
          .join("")}
      </tbody>
    </table>
  `;

  mobileEl.innerHTML = rows
    .map((e) => {
      const profileUrl = `https://leetcode.com/u/${encodeURIComponent(e.username)}/`;
      const extraCls = e.cohort_rank <= 3 ? `rank-${e.cohort_rank}` : "";
      return `
        <div class="mobile-user-card">
          <div class="mobile-card-top">
            <div class="mobile-card-name">
              <span class="rank-pill ${extraCls}">${ordinalRank(e.cohort_rank)}</span>
              <a class="user-link" href="${profileUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(e.name)}</a>
            </div>
            <div class="mobile-card-right">
              <span class="mobile-score-pill">${e.problems_solved}/${e.total_problems}</span>
              <span class="mobile-score-pill">${formatRankOrScore(e)}</span>
            </div>
          </div>
          <div class="mobile-card-foot">Finish Time: ${formatTimeWithPenalty(e)}</div>
        </div>
      `;
    })
    .join("");
}

function renderAll() {
  const c = state.cohort;
  if (!c) return;

  renderHeaderMeta();
  renderKpiCards(c.summary, c.target);

  const notices = [];
  if (c.summary.unavailable_count > 0) {
    notices.push(
      `<strong>${c.summary.unavailable_count}</strong> participant(s) have <strong>Data Unavailable</strong> (failed/unfetched requests are never treated as 0 solved).`
    );
  }
  if (c.summary.incomplete_count > 0) {
    notices.push(
      `<strong>${c.summary.incomplete_count}</strong> participant(s) reached LeetCode's 20-submission API ceiling today (<strong>20+ Cap</strong>).`
    );
  }
  const noticeEl = $("dashboardNotice");
  if (notices.length > 0) {
    noticeEl.innerHTML = notices.join(" ");
    noticeEl.classList.remove("hidden");
  } else {
    noticeEl.classList.add("hidden");
  }

  renderPinnedStudent();
  renderProgressTable();
  renderCharts();
  renderRecentContests();
}

function getUsersNeedingSync(cohort) {
  if (!cohort) return [];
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

async function autoSyncStaleUsers(targets) {
  if (state.isSyncing || targets.length === 0) return;

  state.isSyncing = true;
  $("refreshProgressWrap").classList.remove("hidden");

  try {
    for (let i = 0; i < targets.length; i++) {
      const uname = targets[i].username;
      const displayName = targets[i].name || uname;
      const pct = Math.round(((i + 1) / targets.length) * 100);
      $("refreshProgressText").textContent = `Syncing live LC & CF data for ${displayName}...`;
      $("refreshProgressCount").textContent = `${i + 1}/${targets.length}`;
      $("refreshProgressFill").style.width = `${pct}%`;

      try {
        await apiJson("/api/refresh", {
          method: "POST",
          body: JSON.stringify({
            username: uname,
            mark_global_refresh: i === targets.length - 1,
          }),
        });
      } catch {
        // Keep existing cached or Data Unavailable snapshot on transient errors
      }

      if (i < targets.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 550));
      }
    }

    state.cohort = await apiJson("/api/state");
    renderAll();
  } finally {
    state.isSyncing = false;
    $("refreshProgressWrap").classList.add("hidden");
  }
}

function toggleMobileMenu(forceState) {
  const btn = $("mobileMenuBtn");
  const nav = $("viewTabsNav");
  if (!btn || !nav) return;
  const open = typeof forceState === "boolean" ? forceState : !nav.classList.contains("is-open");
  nav.classList.toggle("is-open", open);
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.querySelector(".menu-icon-open")?.classList.toggle("hidden", open);
  btn.querySelector(".menu-icon-close")?.classList.toggle("hidden", !open);
}

function setActiveView(viewName) {
  state.activeView = viewName;
  toggleMobileMenu(false);
  document.querySelectorAll(".view-tab").forEach((btn) => {
    const active = btn.dataset.view === viewName;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.querySelectorAll(".view-pane").forEach((pane) => {
    pane.classList.toggle("active", pane.id === `view-${viewName}`);
  });
  if (state.cohort) {
    renderPinnedStudent();
    if (viewName === "today") renderCharts();
    else renderRecentContests();
  }
}

function wireEvents() {
  $("mobileMenuBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleMobileMenu();
  });

  document.addEventListener("click", (e) => {
    const nav = $("viewTabsNav");
    const btn = $("mobileMenuBtn");
    if (!nav || !btn || !nav.classList.contains("is-open")) return;
    if (!nav.contains(e.target) && !btn.contains(e.target)) {
      toggleMobileMenu(false);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") toggleMobileMenu(false);
  });

  document.querySelectorAll(".view-tab").forEach((btn) => {
    btn.addEventListener("click", () => setActiveView(btn.dataset.view));
  });

  document.querySelectorAll(".platform-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.contestPlatform = btn.dataset.platform;
      state.selectedContestTitle = "";
      document.querySelectorAll(".platform-pill").forEach((p) => p.classList.toggle("active", p === btn));
      renderRecentContests();
      renderPinnedStudent();
    });
  });

  $("pinStudentSelect").addEventListener("change", (e) => {
    state.pinnedKey = e.target.value;
    if (state.pinnedKey) localStorage.setItem(PIN_STORAGE_KEY, state.pinnedKey);
    else localStorage.removeItem(PIN_STORAGE_KEY);
    renderPinnedStudent();
  });

  $("clearPinBtn").addEventListener("click", () => {
    state.pinnedKey = "";
    localStorage.removeItem(PIN_STORAGE_KEY);
    renderPinnedStudent();
  });

  $("tableSearchInput").addEventListener("input", renderProgressTable);
  $("tableSortSelect").addEventListener("change", renderProgressTable);
  $("recentContestSelect").addEventListener("change", (e) => {
    state.selectedContestTitle = e.target.value;
    renderRecentContests();
    renderPinnedStudent();
  });
  $("recentContestSearch").addEventListener("input", renderRecentContests);

  document.querySelectorAll("#view-today .filter-pill[data-status]").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.statusFilter = pill.dataset.status;
      document
        .querySelectorAll("#view-today .filter-pill[data-status]")
        .forEach((p) => p.classList.toggle("active", p === pill));
      renderProgressTable();
    });
  });

  $("fullBarsDetails")?.addEventListener("toggle", () => {
    if ($("fullBarsDetails").open && state.cohort) {
      setTimeout(() => renderCharts(), 40);
    }
  });

  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.cohort && state.activeView === "today") renderCharts();
    }, 180);
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  updateIstCountdown();
  setInterval(updateIstCountdown, 30000);
  setInterval(async () => {
    if (state.isSyncing) return;
    try {
      state.cohort = await apiJson("/api/state");
      renderAll();
    } catch {
      // Ignore transient poll errors
    }
  }, 60000);
  wireEvents();
  try {
    state.cohort = await apiJson("/api/state");
    renderAll();
    const staleTargets = getUsersNeedingSync(state.cohort);
    if (staleTargets.length > 0) {
      await autoSyncStaleUsers(staleTargets);
    }
  } catch (err) {
    showToast(`Failed to load cohort data: ${err.message}`, "error");
  }
});
