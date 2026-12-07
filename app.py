"""LeetCode Daily Progress Tracker — Streamlit Application."""

from __future__ import annotations

import csv
import io
from pathlib import Path

import pandas as pd
import plotly.graph_objects as go
import streamlit as st

from components.charts import render_overview_charts
from components.metrics import inject_custom_css, render_kpi_cards
from components.tables import render_participant_progress_table
from database.db import Database
from services.progress_service import ProgressService
from utils.date_utils import format_ist_display, get_ist_now, get_ist_today_str
from utils.export_utils import build_export_dataframe, dataframe_to_csv_bytes

SAMPLE_CSV_PATH = Path(__file__).resolve().parent / "sample_participants.csv"

st.set_page_config(
    page_title="LeetCode Daily Progress Tracker",
    page_icon="📊",
    layout="wide",
    initial_sidebar_state="expanded",
)

inject_custom_css()


@st.cache_resource
def get_services() -> tuple[Database, ProgressService]:
    """Initialize shared Database and ProgressService instances."""
    db = Database()
    service = ProgressService(db=db)
    return db, service


db, progress_service = get_services()


def parse_usernames_from_csv(file_bytes: bytes) -> list[str]:
    """Extract LeetCode usernames from uploaded CSV bytes."""
    text = file_bytes.decode("utf-8-sig", errors="replace")
    reader = csv.reader(io.StringIO(text))
    rows = [[cell.strip() for cell in row] for row in reader if any(c.strip() for c in row)]
    if not rows:
        return []

    header_candidates = {
        "username",
        "leetcode_username",
        "leetcode username",
        "user",
        "handle",
        "leetcode",
        "account",
        "name",
    }
    first_row_lower = [c.lower() for c in rows[0]]
    target_col = 0
    start_idx = 0

    for idx, col_name in enumerate(first_row_lower):
        if col_name in header_candidates:
            target_col = idx
            start_idx = 1
            break

    usernames: list[str] = []
    for row in rows[start_idx:]:
        if target_col < len(row) and row[target_col]:
            usernames.append(row[target_col])
    return usernames


def run_refresh_all(request_delay: float, cooldown_seconds: int, force: bool) -> None:
    """Execute Refresh All with a live Streamlit progress bar."""
    participants = db.list_participants()
    if not participants:
        st.warning("No participants registered yet. Add participants first.")
        return

    progress_bar = st.progress(0, text="Starting LeetCode refresh...")

    def on_progress(current: int, total: int, username: str) -> None:
        pct = current / max(total, 1)
        progress_bar.progress(
            pct,
            text=f"Fetching submissions for {username} ({current}/{total})...",
        )

    summary = progress_service.refresh_all(
        request_delay_seconds=request_delay,
        cooldown_seconds=cooldown_seconds,
        force=force,
        progress_callback=on_progress,
    )
    progress_bar.empty()
    st.session_state["last_refresh_summary"] = summary
    st.rerun()


def run_refresh_single(username: str) -> None:
    """Execute manual refresh for a single participant."""
    with st.spinner(f"Fetching latest submissions for {username}..."):
        res = progress_service.refresh_user(username)
    st.session_state["last_single_refresh"] = res
    st.rerun()


def render_sidebar() -> tuple[str, str, int, float, int, bool]:
    """Render sidebar navigation, target config, date selector, and refresh controls."""
    today_str = get_ist_today_str()
    ist_now_str = get_ist_now().strftime("%Y-%m-%d %H:%M IST")

    with st.sidebar:
        st.markdown("### LeetCode Daily Tracker")
        st.caption(f"IST Clock: **{ist_now_str}**")

        page = st.radio(
            "Navigation",
            options=["Dashboard", "Participants", "Individual Progress", "Reports"],
            index=0,
            key="nav_page",
        )

        st.divider()
        st.markdown("#### Settings")

        current_target = db.get_daily_target()
        new_target = st.number_input(
            "Daily Question Target",
            min_value=1,
            max_value=20,
            value=current_target,
            step=1,
            help="Minimum distinct accepted LeetCode questions required today (IST).",
        )
        if int(new_target) != current_target:
            db.set_daily_target(int(new_target))
            st.rerun()

        available_dates = db.get_available_snapshot_dates()
        selected_date = st.selectbox(
            "View Date (IST)",
            options=available_dates,
            index=0,
            help="Select today's IST date or a previously stored snapshot date.",
        )

        with st.expander("API & Rate-Limit Options", expanded=False):
            request_delay = st.slider(
                "Delay between requests (sec)",
                min_value=0.0,
                max_value=2.0,
                value=0.4,
                step=0.1,
                help="Sensible delay between user queries to avoid LeetCode rate limiting.",
            )
            use_cooldown = st.checkbox(
                "Skip recently fetched (<30s)",
                value=True,
                help="Avoids unnecessary API calls if a participant was just refreshed.",
            )
            force_refresh = st.checkbox(
                "Force refresh all on click",
                value=False,
                help="Bypass the 30-second cache cooldown when clicking Refresh All.",
            )

        cooldown_sec = 0 if (force_refresh or not use_cooldown) else 30

        st.divider()
        last_global = db.get_last_global_refresh()
        st.caption(f"Last Global Refresh:\n**{format_ist_display(last_global)}**")

        if st.button("Refresh All Now", type="primary", use_container_width=True, key="sidebar_refresh_btn"):
            run_refresh_all(request_delay, cooldown_sec, force=force_refresh)

    return page, selected_date, int(new_target), float(request_delay), cooldown_sec, force_refresh


def show_refresh_feedback() -> None:
    """Display one-shot feedback banners after manual or bulk refresh actions."""
    summary = st.session_state.pop("last_refresh_summary", None)
    if summary:
        msg = (
            f"Refresh complete: **{summary['refreshed']}** updated, "
            f"**{summary['skipped_cached']}** skipped (recently cached), "
            f"**{summary['failed']}** failed."
        )
        if summary["failed"] > 0:
            if summary.get("preserved_cache_count", 0) > 0:
                msg += f" ({summary['preserved_cache_count']} kept valid cached data.)"
            st.warning(msg)
            with st.expander("View fetch errors", expanded=False):
                for err in summary["errors"]:
                    st.write(f"- {err}")
        else:
            st.success(msg)

    single = st.session_state.pop("last_single_refresh", None)
    if single:
        if single["ok"]:
            extra = " (20-submission API cap reached today)" if single.get("is_incomplete") else ""
            st.success(
                f"Refreshed **{single['username']}**: {single['distinct_count']} distinct solved today — "
                f"**{single['status']}**{extra}."
            )
        else:
            if single.get("preserved_cache"):
                st.warning(
                    f"Refresh failed for **{single['username']}** ({single.get('error_message')}). "
                    "Preserved earlier valid cached data for today."
                )
            else:
                st.error(
                    f"Could not fetch **{single['username']}**: {single.get('error_message')}"
                )


def render_dashboard_page(
    selected_date: str,
    target: int,
    request_delay: float,
    cooldown_sec: int,
    force_refresh: bool,
) -> None:
    """Page 1: Cohort KPIs, Progress Table, and Visualizations."""
    cohort = progress_service.get_cohort_progress(ist_date=selected_date, override_target=target)
    summary = cohort["summary"]
    records = cohort["records"]

    head_left, head_right = st.columns([3.2, 1.2])
    with head_left:
        date_tag = "Today (IST)" if cohort["is_today"] else "Historical Snapshot (IST)"
        st.title("LeetCode Daily Progress Dashboard")
        st.markdown(
            f'<div class="header-meta">Date: <strong>{selected_date}</strong> ({date_tag}) &nbsp;|&nbsp; '
            f'Daily Target: <strong>{target} questions</strong> &nbsp;|&nbsp; '
            f'Last Global Update: <strong>{format_ist_display(cohort["last_global_refresh_ist"])}</strong></div>',
            unsafe_allow_html=True,
        )
    with head_right:
        st.markdown("<div style='height: 0.6rem;'></div>", unsafe_allow_html=True)
        if cohort["is_today"]:
            if st.button("Refresh All", type="primary", use_container_width=True, key="dash_refresh_btn"):
                run_refresh_all(request_delay, cooldown_sec, force=force_refresh)
        else:
            st.info("Viewing historical snapshot")

    show_refresh_feedback()
    st.write("")
    render_kpi_cards(summary, target)

    if summary["total_participants"] == 0:
        st.info(
            "No participants registered yet. Go to **Participants** in the sidebar to add usernames manually or upload a CSV."
        )
        return

    st.write("")
    st.subheader("Participant Progress Table")
    render_participant_progress_table(
        records,
        on_refresh_user=run_refresh_single if cohort["is_today"] else None,
        allow_single_refresh=cohort["is_today"],
    )

    st.write("")
    st.subheader("Progress Visualizations")
    render_overview_charts(summary, records, target)


def render_participants_page() -> None:
    """Page 2: Add manually, upload CSV, inspect, and remove participants."""
    st.title("Manage Participants")
    st.caption("Add cohort members manually or via CSV. Duplicate usernames (case-insensitive) are automatically prevented.")

    col_add, col_csv = st.columns(2)

    with col_add:
        st.markdown("#### Add Participant Manually")
        with st.form("add_participant_form", clear_on_submit=True):
            new_username = st.text_input(
                "LeetCode Username",
                placeholder="e.g., neal_wu",
            )
            fetch_now = st.checkbox(
                "Fetch today's LeetCode status immediately",
                value=True,
            )
            submitted = st.form_submit_button("Add Participant", type="primary")
            if submitted:
                ok, msg = db.add_participant(new_username)
                if ok:
                    st.success(msg)
                    if fetch_now:
                        with st.spinner(f"Validating & fetching {new_username.strip()}..."):
                            res = progress_service.refresh_user(new_username.strip())
                        if res["ok"]:
                            st.info(
                                f"Fetched **{res['username']}**: {res['distinct_count']} solved today ({res['status']})."
                            )
                        else:
                            st.warning(
                                f"Added to roster, but fetch returned: {res.get('error_message')}"
                            )
                else:
                    st.error(msg)

    with col_csv:
        st.markdown("#### Upload Participants CSV")
        uploaded = st.file_uploader(
            "Choose a CSV file containing LeetCode usernames",
            type=["csv"],
            help="Supports a 'username' / 'leetcode_username' column or a single-column CSV.",
        )
        if uploaded is not None:
            parsed = parse_usernames_from_csv(uploaded.getvalue())
            st.caption(f"Detected **{len(parsed)}** row(s) in `{uploaded.name}`.")
            if parsed:
                if st.button("Import CSV Usernames", type="primary", key="import_csv_btn"):
                    res = db.add_participants_bulk(parsed)
                    st.success(
                        f"Imported **{len(res['added'])}** new participant(s). "
                        f"Skipped **{len(res['duplicates'])}** duplicate(s) and **{len(res['invalid'])}** invalid entry/entries."
                    )
                    if res["duplicates"]:
                        st.caption("Duplicates skipped: " + ", ".join(res["duplicates"][:15]))
                    st.rerun()

        if SAMPLE_CSV_PATH.exists():
            if st.button("Load Bundled Sample CSV", key="load_sample_csv_btn"):
                sample_names = parse_usernames_from_csv(SAMPLE_CSV_PATH.read_bytes())
                res = db.add_participants_bulk(sample_names)
                st.success(
                    f"Added **{len(res['added'])}** sample participant(s) "
                    f"({len(res['duplicates'])} already present). Click **Refresh All** on the Dashboard to fetch live LeetCode data."
                )
                st.rerun()

    st.divider()
    participants = db.list_participants()
    st.subheader(f"Registered Participants ({len(participants)})")

    if not participants:
        st.info("No participants registered yet.")
        return

    today_str = get_ist_today_str()
    today_snaps = db.get_snapshots_for_date(today_str)

    search_p = st.text_input(
        "Filter registered participants",
        placeholder="Type username...",
        key="participants_search",
    ).strip().lower()

    filtered_p = [
        p for p in participants if not search_p or search_p in p["username"].lower()
    ]

    table_rows = []
    for p in filtered_p:
        snap = today_snaps.get(p["username_key"])
        status = snap["status"] if snap else "Not Fetched Today"
        solved = (
            snap["distinct_count"]
            if snap and snap.get("distinct_count") is not None
            else "N/A"
        )
        table_rows.append(
            {
                "LeetCode Username": p["username"],
                "Added At (IST)": format_ist_display(p["added_at"]),
                "Today's Status": status,
                "Solved Today": solved,
            }
        )

    st.dataframe(pd.DataFrame(table_rows), use_container_width=True, hide_index=True)

    st.markdown("#### Remove Participants")
    col_rem1, col_rem2 = st.columns([3, 1])
    with col_rem1:
        to_remove = st.multiselect(
            "Select participant(s) to remove",
            options=[p["username"] for p in participants],
            key="remove_participants_select",
        )
    with col_rem2:
        st.markdown("<div style='height: 1.7rem;'></div>", unsafe_allow_html=True)
        if st.button("Remove Selected", type="secondary", use_container_width=True, disabled=not to_remove):
            keys = [u.strip().lower() for u in to_remove]
            removed_count = db.remove_participants_bulk(keys)
            st.success(f"Removed {removed_count} participant(s).")
            st.rerun()


def render_individual_progress_page(selected_date: str, target: int) -> None:
    """Page 3: Detailed view and daily submission history for a single participant."""
    st.title("Individual Participant Progress")

    participants = db.list_participants()
    if not participants:
        st.info("No participants registered yet. Add participants first.")
        return

    show_refresh_feedback()

    col_sel, col_btn = st.columns([3, 1])
    with col_sel:
        usernames = [p["username"] for p in participants]
        selected_user = st.selectbox(
            "Search / Select LeetCode Username",
            options=usernames,
            key="indiv_user_select",
        )
    with col_btn:
        st.markdown("<div style='height: 1.7rem;'></div>", unsafe_allow_html=True)
        if st.button("Refresh This User", type="primary", use_container_width=True, key="indiv_refresh_btn"):
            run_refresh_single(selected_user)

    ukey = selected_user.strip().lower()
    snap = db.get_snapshot(ukey, selected_date)
    history = db.get_user_daily_history(ukey, limit=30)

    solved_count = snap["distinct_count"] if snap and snap.get("distinct_count") is not None else None
    row_target = target if selected_date == get_ist_today_str() else (snap.get("target", target) if snap else target)
    if solved_count is None:
        status = "Data Unavailable"
    elif solved_count >= row_target:
        status = "Completed"
    else:
        status = "Pending"

    c1, c2, c3, c4 = st.columns(4)
    c1.metric("Username", selected_user)
    c2.metric(f"Solved ({selected_date})", str(solved_count) if solved_count is not None else "N/A")
    c3.metric("Daily Target", str(row_target))
    c4.metric("Status", status)

    if snap and snap.get("error_message"):
        if status == "Data Unavailable":
            st.error(snap["error_message"])
        else:
            st.warning(snap["error_message"])
    elif not snap:
        st.info(f"No snapshot recorded for {selected_user} on {selected_date}. Click **Refresh This User** to fetch.")

    st.subheader(f"Solved Questions on {selected_date} (IST)")
    solved_problems = (snap or {}).get("solved_problems") or []
    if solved_problems:
        prob_rows = [
            {
                "Question": item["title"],
                "LeetCode Link": item["url"],
                "Solved At (IST)": item.get("ist_time", ""),
                "Accepted Submissions Today": item.get("accepted_attempts", 1),
            }
            for item in solved_problems
        ]
        st.dataframe(
            pd.DataFrame(prob_rows),
            use_container_width=True,
            hide_index=True,
            column_config={
                "LeetCode Link": st.column_config.LinkColumn("LeetCode Link", display_text="Open Problem")
            },
        )
    else:
        st.caption("No accepted submissions recorded for this date.")

    st.write("")
    st.subheader("Daily Submission History (Stored Snapshots)")
    if history:
        hist_asc = sorted(history, key=lambda h: h["ist_date"])
        dates = [h["ist_date"] for h in hist_asc]
        counts = [h["distinct_count"] if h["distinct_count"] is not None else 0 for h in hist_asc]
        colors = [
            "#94A3B8"
            if h["distinct_count"] is None
            else ("#16A34A" if h["distinct_count"] >= h["target"] else "#DC2626")
            for h in hist_asc
        ]

        fig_hist = go.Figure(
            data=[
                go.Bar(
                    x=dates,
                    y=counts,
                    marker_color=colors,
                    text=[
                        str(h["distinct_count"]) if h["distinct_count"] is not None else "N/A"
                        for h in hist_asc
                    ],
                    textposition="outside",
                )
            ]
        )
        fig_hist.add_hline(
            y=target,
            line_dash="dash",
            line_color="#2563EB",
            annotation_text=f"Target ({target})",
        )
        fig_hist.update_layout(
            paper_bgcolor="rgba(0,0,0,0)",
            plot_bgcolor="rgba(0,0,0,0)",
            height=300,
            margin=dict(t=30, b=20, l=20, r=20),
            xaxis=dict(title="IST Date", type="category"),
            yaxis=dict(title="Distinct Questions Solved", dtick=1, rangemode="tozero", gridcolor="#E2E8F0"),
        )
        st.plotly_chart(fig_hist, use_container_width=True)

        hist_table = [
            {
                "IST Date": h["ist_date"],
                "Questions Solved": h["distinct_count"] if h["distinct_count"] is not None else "N/A",
                "Target": h["target"],
                "Status": h["status"],
                "Solved Questions": ", ".join(p["title"] for p in (h.get("solved_problems") or [])),
                "Last Updated": format_ist_display(h.get("last_updated_ist")),
            }
            for h in history
        ]
        st.dataframe(pd.DataFrame(hist_table), use_container_width=True, hide_index=True)
    else:
        st.info("No historical snapshots stored for this participant yet.")


def render_reports_page(selected_date: str, target: int) -> None:
    """Page 4: Historical date reports, day-over-day comparison, and CSV exports."""
    st.title("Reports & CSV Export")

    available_dates = db.get_available_snapshot_dates()
    default_idx = available_dates.index(selected_date) if selected_date in available_dates else 0
    report_date = st.selectbox(
        "Select Report Date (IST)",
        options=available_dates,
        index=default_idx,
        key="reports_date_select",
    )

    cohort = progress_service.get_cohort_progress(ist_date=report_date, override_target=target)
    records = cohort["records"]
    summary = cohort["summary"]

    render_kpi_cards(summary, target)
    st.write("")

    if not records:
        st.info("No participants registered yet.")
        return

    df_all = build_export_dataframe(records, report_date, status_filter=None)
    df_completed = build_export_dataframe(records, report_date, status_filter="Completed")
    df_pending = build_export_dataframe(records, report_date, status_filter="Pending")

    st.subheader("Export CSV Reports")
    st.caption("Each exported CSV includes the IST report date and report generation timestamp.")

    e1, e2, e3 = st.columns(3)
    with e1:
        st.download_button(
            label=f"Download Complete Report ({len(df_all)})",
            data=dataframe_to_csv_bytes(df_all),
            file_name=f"leetcode_complete_report_{report_date}.csv",
            mime="text/csv",
            type="primary",
            use_container_width=True,
        )
    with e2:
        st.download_button(
            label=f"Download Completed Only ({len(df_completed)})",
            data=dataframe_to_csv_bytes(df_completed),
            file_name=f"leetcode_completed_{report_date}.csv",
            mime="text/csv",
            use_container_width=True,
        )
    with e3:
        st.download_button(
            label=f"Download Pending Only ({len(df_pending)})",
            data=dataframe_to_csv_bytes(df_pending),
            file_name=f"leetcode_pending_{report_date}.csv",
            mime="text/csv",
            use_container_width=True,
        )

    st.write("")
    tab_all, tab_comp, tab_pend = st.tabs(["Complete Report", "Completed Participants", "Pending Participants"])
    with tab_all:
        st.dataframe(df_all, use_container_width=True, hide_index=True)
    with tab_comp:
        st.dataframe(df_completed, use_container_width=True, hide_index=True)
    with tab_pend:
        st.dataframe(df_pending, use_container_width=True, hide_index=True)

    # Historical comparison across dates if more than 1 snapshot date exists
    if len(available_dates) > 1:
        st.write("")
        st.subheader("Historical Day-over-Day Comparison")
        trend_rows = []
        for d in sorted(available_dates):
            day_cohort = progress_service.get_cohort_progress(ist_date=d, override_target=target)
            s = day_cohort["summary"]
            trend_rows.append(
                {
                    "IST Date": d,
                    "Total": s["total_participants"],
                    "Completed": s["completed_count"],
                    "Pending": s["pending_count"],
                    "Unavailable": s["unavailable_count"],
                    "Completion %": s["completion_percentage"],
                }
            )
        trend_df = pd.DataFrame(trend_rows)
        fig_trend = go.Figure()
        fig_trend.add_trace(
            go.Bar(name="Completed", x=trend_df["IST Date"], y=trend_df["Completed"], marker_color="#16A34A")
        )
        fig_trend.add_trace(
            go.Bar(name="Pending", x=trend_df["IST Date"], y=trend_df["Pending"], marker_color="#DC2626")
        )
        fig_trend.update_layout(
            barmode="stack",
            paper_bgcolor="rgba(0,0,0,0)",
            plot_bgcolor="rgba(0,0,0,0)",
            height=300,
            margin=dict(t=30, b=20, l=20, r=20),
            xaxis=dict(type="category", title="IST Date"),
            yaxis=dict(title="Participants", gridcolor="#E2E8F0"),
        )
        st.plotly_chart(fig_trend, use_container_width=True)
        st.dataframe(trend_df, use_container_width=True, hide_index=True)

    with st.expander("LeetCode API Limitations & Data Reliability Notes", expanded=False):
        st.markdown(
            """
            - **20-Submission Public API Ceiling**: LeetCode's unauthenticated GraphQL endpoint
              `recentAcSubmissionList` returns at most the **20 most recent Accepted submissions**
              per user and does not provide offset pagination (`submissionList` requires user login
              and only returns the authenticated user's own submissions).
            - **Incremental Accumulation**: Every accepted submission fetched is stored in SQLite
              (`data/participants.db`) keyed by `submission_id`. Refreshing periodically throughout
              the day preserves earlier solves even if a user exceeds 20 accepted submissions overall.
            - **Incomplete Data Flagging**: If a single fetch returns 20/20 accepted submissions and
              all 20 occurred today (IST), that participant is flagged with a **20+ Cap** warning.
            - **Failure Isolation**: Failed network calls, rate limits (HTTP 429), or invalid usernames
              are marked **Data Unavailable** and never counted as `0` solved questions. Existing valid
              cached progress for today is never overwritten by a failed refresh.
            """
        )


def main() -> None:
    page, selected_date, target, request_delay, cooldown_sec, force_refresh = render_sidebar()

    if page == "Dashboard":
        render_dashboard_page(selected_date, target, request_delay, cooldown_sec, force_refresh)
    elif page == "Participants":
        render_participants_page()
    elif page == "Individual Progress":
        render_individual_progress_page(selected_date, target)
    elif page == "Reports":
        render_reports_page(selected_date, target)


if __name__ == "__main__":
    main()
