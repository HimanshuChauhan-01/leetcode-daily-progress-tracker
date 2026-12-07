"""Interactive Plotly visualization components for the dashboard and reports."""

from __future__ import annotations

import plotly.graph_objects as go
import streamlit as st


def render_overview_charts(summary: dict, records: list[dict], target: int) -> None:
    """Render completion percentage bar, Completed vs Pending pie, and solve distribution."""
    total = summary.get("total_participants", 0)
    if total == 0:
        st.info("Add participants to view progress visualizations.")
        return

    pct = summary.get("completion_percentage", 0.0)
    completed = summary.get("completed_count", 0)
    pending = summary.get("pending_count", 0)
    unavailable = summary.get("unavailable_count", 0)

    # Overall completion progress bar
    st.markdown(
        f"""
        <div class="section-card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.45rem;">
                <span style="font-weight:600;color:#0F172A;">Overall Cohort Completion</span>
                <span style="font-weight:700;color:#2563EB;">{pct:.1f}% ({completed}/{total})</span>
            </div>
            <div style="width:100%;background:#E2E8F0;border-radius:9999px;height:12px;overflow:hidden;">
                <div style="width:{min(max(pct, 0.0), 100.0):.1f}%;background:#16A34A;height:100%;border-radius:9999px;"></div>
            </div>
        </div>
        """,
        unsafe_allow_html=True,
    )

    col_pie, col_dist = st.columns(2)

    with col_pie:
        labels = ["Completed", "Pending"]
        values = [completed, pending]
        colors = ["#16A34A", "#DC2626"]
        if unavailable > 0:
            labels.append("Data Unavailable")
            values.append(unavailable)
            colors.append("#94A3B8")

        fig_pie = go.Figure(
            data=[
                go.Pie(
                    labels=labels,
                    values=values,
                    hole=0.52,
                    marker=dict(colors=colors, line=dict(color="#FFFFFF", width=2)),
                    textinfo="label+value+percent",
                    hovertemplate="%{label}: %{value} participant(s) (%{percent})<extra></extra>",
                )
            ]
        )
        fig_pie.update_layout(
            title=dict(text="Completed vs Pending", font=dict(size=15, color="#0F172A")),
            paper_bgcolor="rgba(0,0,0,0)",
            plot_bgcolor="rgba(0,0,0,0)",
            margin=dict(t=45, b=20, l=20, r=20),
            height=330,
            legend=dict(orientation="h", yanchor="bottom", y=-0.12, xanchor="center", x=0.5),
            font=dict(color="#334155"),
        )
        st.plotly_chart(fig_pie, use_container_width=True)

    with col_dist:
        buckets = {"0": 0, "1": 0, "2": 0, "3+": 0}
        for rec in records:
            cnt = rec.get("questions_solved")
            if cnt is None:
                continue
            if cnt == 0:
                buckets["0"] += 1
            elif cnt == 1:
                buckets["1"] += 1
            elif cnt == 2:
                buckets["2"] += 1
            else:
                buckets["3+"] += 1

        bucket_labels = ["0 Solved", "1 Solved", "2 Solved", "3+ Solved"]
        bucket_vals = [buckets["0"], buckets["1"], buckets["2"], buckets["3+"]]
        bucket_colors = ["#DC2626", "#F97316", "#F59E0B", "#16A34A"]

        fig_dist = go.Figure(
            data=[
                go.Bar(
                    x=bucket_labels,
                    y=bucket_vals,
                    marker_color=bucket_colors,
                    text=bucket_vals,
                    textposition="outside",
                    hovertemplate="%{x}: %{y} participant(s)<extra></extra>",
                )
            ]
        )
        fig_dist.update_layout(
            title=dict(
                text="Distribution by Questions Solved (0, 1, 2, 3+)",
                font=dict(size=15, color="#0F172A"),
            ),
            paper_bgcolor="rgba(0,0,0,0)",
            plot_bgcolor="rgba(0,0,0,0)",
            margin=dict(t=45, b=30, l=20, r=20),
            height=330,
            xaxis=dict(showgrid=False, title=""),
            yaxis=dict(
                showgrid=True,
                gridcolor="#E2E8F0",
                title="Participants",
                dtick=1 if max(bucket_vals or [1]) <= 10 else None,
                rangemode="tozero",
            ),
            font=dict(color="#334155"),
        )
        st.plotly_chart(fig_dist, use_container_width=True)
        if unavailable > 0:
            st.caption(
                f"Note: {unavailable} participant(s) with Data Unavailable are excluded from the solved-count distribution."
            )

    # Individual participant progress bar chart
    valid_records = [r for r in records if r.get("questions_solved") is not None]
    if valid_records:
        sorted_recs = sorted(
            valid_records,
            key=lambda r: (r["questions_solved"], r["username"].lower()),
        )
        usernames = [r["username"] for r in sorted_recs]
        counts = [r["questions_solved"] for r in sorted_recs]
        bar_colors = [
            "#16A34A" if r["status"] == "Completed" else "#DC2626"
            for r in sorted_recs
        ]
        max_x = max([target + 1, *counts, 4])

        fig_bars = go.Figure(
            data=[
                go.Bar(
                    x=counts,
                    y=usernames,
                    orientation="h",
                    marker_color=bar_colors,
                    text=[f"{c} / {r['target']}" for c, r in zip(counts, sorted_recs)],
                    textposition="outside",
                    hovertemplate="%{y}: %{x} distinct solved<extra></extra>",
                )
            ]
        )
        fig_bars.add_vline(
            x=target,
            line_width=2,
            line_dash="dash",
            line_color="#2563EB",
            annotation_text=f"Target ({target})",
            annotation_position="top right",
            annotation_font_color="#2563EB",
        )
        chart_height = max(280, min(680, 42 * len(sorted_recs) + 90))
        fig_bars.update_layout(
            title=dict(
                text="Individual Participant Progress",
                font=dict(size=15, color="#0F172A"),
            ),
            paper_bgcolor="rgba(0,0,0,0)",
            plot_bgcolor="rgba(0,0,0,0)",
            margin=dict(t=50, b=30, l=20, r=40),
            height=chart_height,
            xaxis=dict(
                showgrid=True,
                gridcolor="#E2E8F0",
                title="Distinct Accepted Questions Today (IST)",
                range=[0, max_x + 0.6],
                dtick=1,
            ),
            yaxis=dict(showgrid=False, title=""),
            font=dict(color="#334155"),
        )
        st.plotly_chart(fig_bars, use_container_width=True)
    else:
        st.info("No fetched participant counts available yet for individual progress bars.")
