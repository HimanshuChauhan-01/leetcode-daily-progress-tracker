"""CSV export helpers for cohort progress reports."""

from __future__ import annotations

import io
from typing import Iterable

import pandas as pd

from utils.date_utils import format_ist_display, get_ist_now


def build_export_dataframe(
    records: Iterable[dict],
    report_date: str,
    status_filter: str | None = None,
) -> pd.DataFrame:
    """Transform participant progress records into an export-ready DataFrame."""
    generated_at = format_ist_display(get_ist_now())
    rows: list[dict] = []

    for rec in records:
        status = rec.get("status", "Data Unavailable")
        if status_filter and status != status_filter:
            continue

        solved_list = rec.get("solved_problems") or []
        solved_titles = "; ".join(item.get("title", "") for item in solved_list if item.get("title"))
        solved_links = "; ".join(item.get("url", "") for item in solved_list if item.get("url"))

        count_val = rec.get("questions_solved")
        rows.append(
            {
                "Report Date (IST)": report_date,
                "Generated At (IST)": generated_at,
                "LeetCode Username": rec.get("username", ""),
                "Questions Solved": count_val if count_val is not None else "N/A",
                "Target": rec.get("target", 3),
                "Status": status,
                "Data Incomplete": "Yes" if rec.get("is_incomplete") else "No",
                "Solved Questions": solved_titles,
                "Problem Links": solved_links,
                "Last Updated (IST)": format_ist_display(rec.get("last_updated_ist")),
                "Notes / Error": rec.get("error_message") or "",
            }
        )

    columns = [
        "Report Date (IST)",
        "Generated At (IST)",
        "LeetCode Username",
        "Questions Solved",
        "Target",
        "Status",
        "Data Incomplete",
        "Solved Questions",
        "Problem Links",
        "Last Updated (IST)",
        "Notes / Error",
    ]
    return pd.DataFrame(rows, columns=columns)


def dataframe_to_csv_bytes(df: pd.DataFrame) -> bytes:
    """Serialize a DataFrame to UTF-8 CSV bytes with BOM for Excel compatibility."""
    buffer = io.StringIO()
    df.to_csv(buffer, index=False)
    return buffer.getvalue().encode("utf-8-sig")
