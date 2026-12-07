"""Minimal light-mode CSS and statistic KPI card components."""

from __future__ import annotations

import html

import streamlit as st


def inject_custom_css() -> None:
    """Apply clean, minimal, light-themed styling for cards, badges, and tables."""
    st.markdown(
        """
        <style>
        .stApp {
            background-color: #F8FAFC;
            color: #0F172A;
        }
        section[data-testid="stSidebar"] {
            background-color: #FFFFFF;
            border-right: 1px solid #E2E8F0;
        }
        .block-container {
            padding-top: 1.5rem;
            padding-bottom: 2.5rem;
            max-width: 1320px;
        }
        .kpi-card {
            background-color: #FFFFFF;
            border: 1px solid #E2E8F0;
            border-radius: 12px;
            padding: 1.1rem 1.25rem;
            box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
            height: 100%;
        }
        .kpi-label {
            font-size: 0.82rem;
            font-weight: 600;
            color: #64748B;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            margin-bottom: 0.4rem;
        }
        .kpi-value {
            font-size: 1.95rem;
            font-weight: 700;
            color: #0F172A;
            line-height: 1.15;
            margin-bottom: 0.35rem;
        }
        .kpi-value-green { color: #16A34A; }
        .kpi-value-red { color: #DC2626; }
        .kpi-value-blue { color: #2563EB; }
        .kpi-sub {
            font-size: 0.8rem;
            color: #64748B;
        }
        .section-card {
            background-color: #FFFFFF;
            border: 1px solid #E2E8F0;
            border-radius: 12px;
            padding: 1.15rem 1.25rem;
            box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
            margin-bottom: 1rem;
        }
        .status-badge {
            display: inline-flex;
            align-items: center;
            gap: 0.35rem;
            padding: 0.22rem 0.65rem;
            border-radius: 9999px;
            font-size: 0.78rem;
            font-weight: 600;
            white-space: nowrap;
        }
        .status-completed {
            background-color: #DCFCE7;
            color: #15803D;
            border: 1px solid #BBF7D0;
        }
        .status-pending {
            background-color: #FEE2E2;
            color: #B91C1C;
            border: 1px solid #FECACA;
        }
        .status-unavailable {
            background-color: #FEF3C7;
            color: #B45309;
            border: 1px solid #FDE68A;
        }
        .status-incomplete-tag {
            display: inline-block;
            margin-left: 0.35rem;
            padding: 0.12rem 0.45rem;
            border-radius: 6px;
            font-size: 0.72rem;
            font-weight: 600;
            background-color: #FEF3C7;
            color: #92400E;
            border: 1px solid #FDE68A;
        }
        .tracker-table-wrap {
            background-color: #FFFFFF;
            border: 1px solid #E2E8F0;
            border-radius: 12px;
            overflow-x: auto;
            box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
        }
        table.tracker-table {
            width: 100%;
            border-collapse: collapse;
            font-size: 0.9rem;
            color: #0F172A;
        }
        table.tracker-table th {
            background-color: #F8FAFC;
            color: #475569;
            font-weight: 600;
            font-size: 0.78rem;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            text-align: left;
            padding: 0.75rem 1rem;
            border-bottom: 1px solid #E2E8F0;
            white-space: nowrap;
        }
        table.tracker-table td {
            padding: 0.75rem 1rem;
            border-bottom: 1px solid #F1F5F9;
            vertical-align: top;
        }
        table.tracker-table tr:last-child td {
            border-bottom: none;
        }
        table.tracker-table tbody tr:hover {
            background-color: #F8FAFC;
        }
        .problem-chip {
            display: inline-block;
            margin: 0.12rem 0.25rem 0.12rem 0;
            padding: 0.16rem 0.5rem;
            background-color: #F1F5F9;
            border: 1px solid #E2E8F0;
            border-radius: 6px;
            font-size: 0.78rem;
            color: #1E293B;
            text-decoration: none !important;
        }
        .problem-chip:hover {
            background-color: #E2E8F0;
            color: #0F172A;
        }
        .muted-text {
            color: #64748B;
            font-size: 0.82rem;
        }
        .header-meta {
            color: #475569;
            font-size: 0.88rem;
        }
        </style>
        """,
        unsafe_allow_html=True,
    )


def render_kpi_cards(summary: dict, target: int) -> None:
    """Render the 4 dashboard summary KPI cards."""
    total = summary.get("total_participants", 0)
    completed = summary.get("completed_count", 0)
    pending = summary.get("pending_count", 0)
    unavailable = summary.get("unavailable_count", 0)
    incomplete = summary.get("incomplete_count", 0)
    pct = summary.get("completion_percentage", 0.0)

    c1, c2, c3, c4 = st.columns(4)

    with c1:
        st.markdown(
            f"""
            <div class="kpi-card">
                <div class="kpi-label">Total Participants</div>
                <div class="kpi-value">{total}</div>
                <div class="kpi-sub">Registered cohort members</div>
            </div>
            """,
            unsafe_allow_html=True,
        )

    with c2:
        st.markdown(
            f"""
            <div class="kpi-card">
                <div class="kpi-label">Completed</div>
                <div class="kpi-value kpi-value-green">{completed}</div>
                <div class="kpi-sub">Solved {target}+ distinct questions</div>
            </div>
            """,
            unsafe_allow_html=True,
        )

    with c3:
        pending_sub = f"Fewer than {target} questions"
        if unavailable > 0:
            pending_sub += f" ({unavailable} unavailable)"
        st.markdown(
            f"""
            <div class="kpi-card">
                <div class="kpi-label">Pending</div>
                <div class="kpi-value kpi-value-red">{pending}</div>
                <div class="kpi-sub">{html.escape(pending_sub)}</div>
            </div>
            """,
            unsafe_allow_html=True,
        )

    with c4:
        st.markdown(
            f"""
            <div class="kpi-card">
                <div class="kpi-label">Overall Completion</div>
                <div class="kpi-value kpi-value-blue">{pct:.1f}%</div>
                <div class="kpi-sub">{completed} of {total} participants completed</div>
            </div>
            """,
            unsafe_allow_html=True,
        )

    if unavailable > 0 or incomplete > 0:
        notices = []
        if unavailable > 0:
            notices.append(
                f"**{unavailable}** participant(s) currently have **Data Unavailable** "
                "(API failure, invalid username, or not yet fetched — never treated as 0 solved)."
            )
        if incomplete > 0:
            notices.append(
                f"**{incomplete}** participant(s) hit LeetCode's 20-submission API ceiling today; "
                "their displayed count reflects all captured problems so far and is flagged as potentially incomplete."
            )
        st.warning(" ".join(notices))
