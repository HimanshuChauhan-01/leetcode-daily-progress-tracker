"""Searchable, sortable participant progress table component."""

from __future__ import annotations

import html
from typing import Callable

import streamlit as st

from utils.date_utils import format_ist_display


def _status_badge_html(status: str, is_incomplete: bool) -> str:
    if status == "Completed":
        badge = '<span class="status-badge status-completed">&#9679; Completed</span>'
    elif status == "Pending":
        badge = '<span class="status-badge status-pending">&#9679; Pending</span>'
    else:
        badge = '<span class="status-badge status-unavailable">&#9679; Data Unavailable</span>'

    if is_incomplete:
        badge += '<span class="status-incomplete-tag" title="LeetCode API 20-submission ceiling reached today">20+ Cap</span>'
    return badge


def _solved_problems_html(record: dict) -> str:
    status = record.get("status")
    solved = record.get("solved_problems") or []
    error_msg = record.get("error_message")

    if status == "Data Unavailable":
        msg = html.escape(error_msg or "Data unavailable")
        return f'<span class="muted-text">{msg}</span>'

    if not solved:
        base = '<span class="muted-text">No accepted problems today</span>'
        if error_msg:
            base += f'<div class="muted-text" style="margin-top:4px;">Note: {html.escape(error_msg)}</div>'
        return base

    chips = []
    for item in solved:
        title = html.escape(item.get("title", "Unknown"))
        url = html.escape(item.get("url", "#"))
        ist_time = html.escape(item.get("ist_time", ""))
        tooltip = f"Solved at {ist_time} IST" if ist_time else "Open on LeetCode"
        chips.append(
            f'<a class="problem-chip" href="{url}" target="_blank" rel="noopener noreferrer" title="{tooltip}">{title}</a>'
        )
    html_out = "".join(chips)
    if error_msg:
        html_out += f'<div class="muted-text" style="margin-top:4px;">Note: {html.escape(error_msg)}</div>'
    return html_out


def render_participant_progress_table(
    records: list[dict],
    on_refresh_user: Callable[[str], None] | None = None,
    allow_single_refresh: bool = True,
) -> list[dict]:
    """Render filter/search/sort controls and the participant progress table.

    Returns the filtered & sorted list of records.
    """
    col_search, col_filter, col_sort = st.columns([2.2, 1.4, 1.6])
    with col_search:
        search_query = st.text_input(
            "Search Username",
            placeholder="Filter by LeetCode username...",
            key="dashboard_table_search",
        ).strip().lower()

    with col_filter:
        status_filter = st.selectbox(
            "Status Filter",
            options=["All", "Completed", "Pending", "Data Unavailable"],
            index=0,
            key="dashboard_table_status_filter",
        )

    with col_sort:
        sort_option = st.selectbox(
            "Sort By",
            options=[
                "Questions Solved (High → Low)",
                "Questions Solved (Low → High)",
                "Status (Completed first)",
                "Status (Pending first)",
                "Username (A → Z)",
            ],
            index=0,
            key="dashboard_table_sort",
        )

    filtered = []
    for rec in records:
        if search_query and search_query not in rec.get("username", "").lower():
            continue
        if status_filter != "All" and rec.get("status") != status_filter:
            continue
        filtered.append(rec)

    if sort_option == "Questions Solved (High → Low)":
        filtered.sort(
            key=lambda r: (
                r.get("questions_solved") is not None,
                r.get("questions_solved") if r.get("questions_solved") is not None else -1,
                r.get("username", "").lower(),
            ),
            reverse=True,
        )
    elif sort_option == "Questions Solved (Low → High)":
        filtered.sort(
            key=lambda r: (
                0 if r.get("questions_solved") is not None else 1,
                r.get("questions_solved") if r.get("questions_solved") is not None else 999999,
                r.get("username", "").lower(),
            )
        )
    elif sort_option == "Status (Completed first)":
        order = {"Completed": 0, "Pending": 1, "Data Unavailable": 2}
        filtered.sort(
            key=lambda r: (
                order.get(r.get("status", "Data Unavailable"), 3),
                -(r.get("questions_solved") or 0),
                r.get("username", "").lower(),
            )
        )
    elif sort_option == "Status (Pending first)":
        order = {"Pending": 0, "Data Unavailable": 1, "Completed": 2}
        filtered.sort(
            key=lambda r: (
                order.get(r.get("status", "Data Unavailable"), 3),
                r.get("questions_solved") if r.get("questions_solved") is not None else -1,
                r.get("username", "").lower(),
            )
        )
    else:
        filtered.sort(key=lambda r: r.get("username", "").lower())

    if not filtered:
        st.info("No participants match the current search or status filter.")
    else:
        rows_html = []
        for rec in filtered:
            uname = rec.get("username", "")
            safe_uname = html.escape(uname)
            profile_url = f"https://leetcode.com/u/{html.escape(uname)}/"
            solved_val = rec.get("questions_solved")
            solved_str = str(solved_val) if solved_val is not None else "N/A"
            target_str = str(rec.get("target", 3))
            badge_html = _status_badge_html(
                rec.get("status", "Data Unavailable"),
                bool(rec.get("is_incomplete")),
            )
            problems_html = _solved_problems_html(rec)
            updated_str = html.escape(format_ist_display(rec.get("last_updated_ist")))

            rows_html.append(
                f"""
                <tr>
                    <td><a href="{profile_url}" target="_blank" rel="noopener noreferrer" style="font-weight:600;color:#0F172A;text-decoration:none;">{safe_uname}</a></td>
                    <td style="text-align:right;font-weight:600;">{solved_str}</td>
                    <td style="text-align:right;color:#64748B;">{target_str}</td>
                    <td>{badge_html}</td>
                    <td>{problems_html}</td>
                    <td class="muted-text" style="white-space:nowrap;">{updated_str}</td>
                </tr>
                """
            )

        table_html = f"""
        <div class="tracker-table-wrap">
            <table class="tracker-table">
                <thead>
                    <tr>
                        <th>LeetCode Username</th>
                        <th style="text-align:right;">Questions Solved</th>
                        <th style="text-align:right;">Target</th>
                        <th>Status</th>
                        <th>Solved Questions</th>
                        <th>Last Updated</th>
                    </tr>
                </thead>
                <tbody>
                    {"".join(rows_html)}
                </tbody>
            </table>
        </div>
        """
        st.markdown(table_html, unsafe_allow_html=True)

    if allow_single_refresh and on_refresh_user and records:
        st.write("")
        qcol1, qcol2 = st.columns([3, 1])
        with qcol1:
            usernames = [r["username"] for r in records]
            selected = st.selectbox(
                "Manual Refresh Single Participant",
                options=usernames,
                key="dashboard_single_refresh_select",
            )
        with qcol2:
            st.markdown("<div style='height: 1.7rem;'></div>", unsafe_allow_html=True)
            if st.button("Refresh Selected User", use_container_width=True, key="dashboard_single_refresh_btn"):
                on_refresh_user(selected)

    return filtered
