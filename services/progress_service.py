"""Business logic for cohort progress tracking, IST aggregation, and caching."""

from __future__ import annotations

import time
from datetime import datetime
from typing import Callable

from database.db import Database
from services.leetcode_api import RECENT_AC_LIMIT, FetchUserResult, LeetCodeClient
from utils.date_utils import (
    IST_TIMEZONE,
    get_ist_day_bounds_utc,
    get_ist_now,
    get_ist_today_str,
    utc_timestamp_to_ist_date_str,
    utc_timestamp_to_ist_time_str,
)


def problem_url(title_slug: str) -> str:
    """Build canonical LeetCode problem URL from its slug."""
    return f"https://leetcode.com/problems/{title_slug}/"


class ProgressService:
    """Coordinates LeetCode API fetches, IST daily deduplication, and SQLite snapshots."""

    def __init__(
        self,
        db: Database | None = None,
        client: LeetCodeClient | None = None,
    ) -> None:
        self.db = db or Database()
        self.client = client or LeetCodeClient()

    def refresh_user(
        self,
        username: str,
        target: int | None = None,
        ist_date: str | None = None,
    ) -> dict:
        """Fetch latest submissions for a single participant and update today's snapshot."""
        active_date = ist_date or get_ist_today_str()
        active_target = target if target is not None else self.db.get_daily_target()
        cleaned = username.strip()
        key = cleaned.lower()

        result: FetchUserResult = self.client.fetch_user_submissions(cleaned)

        if not result.ok:
            fetch_status = (
                "invalid_user" if result.error_type == "invalid_user" else "error"
            )
            preserved = self.db.record_failed_fetch(
                username_key=key,
                username_display=cleaned,
                ist_date=active_date,
                target=active_target,
                fetch_status=fetch_status,
                error_message=result.error_message or "API fetch failed",
            )
            return {
                "username": cleaned,
                "ok": False,
                "preserved_cache": preserved,
                "error_type": result.error_type,
                "error_message": result.error_message,
            }

        canonical = result.canonical_username or cleaned
        if canonical != cleaned:
            self.db.update_participant_canonical_username(key, canonical)

        enriched_subs = []
        for sub in result.recent_ac_submissions:
            ts = int(sub["timestamp_utc"])
            enriched_subs.append(
                {
                    "submission_id": sub["submission_id"],
                    "title": sub["title"],
                    "title_slug": sub["title_slug"],
                    "timestamp_utc": ts,
                    "ist_date": utc_timestamp_to_ist_date_str(ts),
                    "ist_time": utc_timestamp_to_ist_time_str(ts),
                }
            )

        self.db.upsert_submissions(key, enriched_subs)

        # Aggregate all persisted accepted submissions for active_date (accumulates across refreshes)
        day_subs = self.db.get_submissions_for_user_date(key, active_date)
        distinct_problems = self._deduplicate_day_submissions(day_subs)
        distinct_count = len(distinct_problems)

        # Detect whether LeetCode's 20-submission ceiling may have truncated earlier solves today
        ist_start_utc, _ = get_ist_day_bounds_utc(active_date)
        is_incomplete = False
        incomplete_note = None
        if len(result.recent_ac_submissions) >= RECENT_AC_LIMIT:
            oldest_ts = min(int(s["timestamp_utc"]) for s in result.recent_ac_submissions)
            if oldest_ts >= ist_start_utc:
                is_incomplete = True
                incomplete_note = (
                    f"API returned {RECENT_AC_LIMIT}/{RECENT_AC_LIMIT} accepted submissions, "
                    "all within today (IST); earlier accepted submissions today may be truncated."
                )

        status = "Completed" if distinct_count >= active_target else "Pending"

        self.db.save_successful_snapshot(
            username_key=key,
            username_display=canonical,
            ist_date=active_date,
            distinct_count=distinct_count,
            target=active_target,
            status=status,
            is_incomplete=is_incomplete,
            solved_problems=distinct_problems,
            error_message=incomplete_note,
        )

        return {
            "username": canonical,
            "ok": True,
            "distinct_count": distinct_count,
            "status": status,
            "is_incomplete": is_incomplete,
            "error_message": incomplete_note,
        }

    def refresh_all(
        self,
        request_delay_seconds: float = 0.4,
        cooldown_seconds: int = 30,
        force: bool = False,
        progress_callback: Callable[[int, int, str], None] | None = None,
    ) -> dict:
        """Refresh all registered participants with rate-limit delays and smart caching."""
        participants = self.db.list_participants()
        total = len(participants)
        today_str = get_ist_today_str()
        target = self.db.get_daily_target()
        existing_snapshots = self.db.get_snapshots_for_date(today_str)
        now_ist = get_ist_now()

        refreshed = 0
        skipped_cached = 0
        failed = 0
        preserved_cache_count = 0
        errors: list[str] = []

        for idx, participant in enumerate(participants, start=1):
            uname = participant["username"]
            ukey = participant["username_key"]
            if progress_callback:
                progress_callback(idx, total, uname)

            if not force and cooldown_seconds > 0 and ukey in existing_snapshots:
                snap = existing_snapshots[ukey]
                if snap.get("fetch_status") in ("ok", "incomplete"):
                    last_attempt = snap.get("last_attempt_ist")
                    if last_attempt and self._seconds_since(last_attempt, now_ist) < cooldown_seconds:
                        skipped_cached += 1
                        continue

            res = self.refresh_user(uname, target=target, ist_date=today_str)
            if res["ok"]:
                refreshed += 1
            else:
                failed += 1
                if res.get("preserved_cache"):
                    preserved_cache_count += 1
                errors.append(f"{uname}: {res.get('error_message')}")

            if idx < total and request_delay_seconds > 0:
                time.sleep(request_delay_seconds)

        if total > 0:
            self.db.set_last_global_refresh(get_ist_now().isoformat())

        return {
            "total": total,
            "refreshed": refreshed,
            "skipped_cached": skipped_cached,
            "failed": failed,
            "preserved_cache_count": preserved_cache_count,
            "errors": errors,
        }

    def get_cohort_progress(
        self,
        ist_date: str | None = None,
        override_target: int | None = None,
    ) -> dict:
        """Return participant progress rows and summary KPIs for a given IST date."""
        today_str = get_ist_today_str()
        active_date = ist_date or today_str
        active_target = (
            override_target if override_target is not None else self.db.get_daily_target()
        )
        participants = self.db.list_participants()
        snapshots = self.db.get_snapshots_for_date(active_date)

        records: list[dict] = []
        completed_count = 0
        pending_count = 0
        unavailable_count = 0
        incomplete_count = 0

        for p in participants:
            ukey = p["username_key"]
            uname = p["username"]
            snap = snapshots.get(ukey)

            if not snap or snap.get("distinct_count") is None:
                unavailable_count += 1
                err_msg = (
                    snap.get("error_message")
                    if snap and snap.get("error_message")
                    else f"No data fetched for {active_date}. Click Refresh All to fetch."
                )
                records.append(
                    {
                        "username": snap.get("username_display", uname) if snap else uname,
                        "username_key": ukey,
                        "questions_solved": None,
                        "target": active_target,
                        "status": "Data Unavailable",
                        "fetch_status": snap.get("fetch_status", "unfetched") if snap else "unfetched",
                        "is_incomplete": False,
                        "solved_problems": [],
                        "last_updated_ist": snap.get("last_updated_ist") if snap else None,
                        "last_attempt_ist": snap.get("last_attempt_ist") if snap else None,
                        "error_message": err_msg,
                    }
                )
                continue

            distinct_count = int(snap["distinct_count"])
            # For today, evaluate against current admin target; for past dates, use current target if overridden else stored target
            row_target = (
                active_target
                if active_date == today_str or override_target is not None
                else int(snap.get("target") or active_target)
            )
            status = "Completed" if distinct_count >= row_target else "Pending"

            if status == "Completed":
                completed_count += 1
            else:
                pending_count += 1

            is_incomplete = bool(snap.get("is_incomplete"))
            if is_incomplete:
                incomplete_count += 1

            records.append(
                {
                    "username": snap.get("username_display") or uname,
                    "username_key": ukey,
                    "questions_solved": distinct_count,
                    "target": row_target,
                    "status": status,
                    "fetch_status": snap.get("fetch_status", "ok"),
                    "is_incomplete": is_incomplete,
                    "solved_problems": snap.get("solved_problems") or [],
                    "last_updated_ist": snap.get("last_updated_ist"),
                    "last_attempt_ist": snap.get("last_attempt_ist"),
                    "error_message": snap.get("error_message"),
                }
            )

        total_participants = len(records)
        completion_pct = (
            (completed_count / total_participants) * 100.0
            if total_participants > 0
            else 0.0
        )

        return {
            "ist_date": active_date,
            "is_today": active_date == today_str,
            "target": active_target,
            "records": records,
            "summary": {
                "total_participants": total_participants,
                "completed_count": completed_count,
                "pending_count": pending_count,
                "unavailable_count": unavailable_count,
                "incomplete_count": incomplete_count,
                "completion_percentage": round(completion_pct, 1),
            },
            "last_global_refresh_ist": self.db.get_last_global_refresh(),
        }

    @staticmethod
    def _deduplicate_day_submissions(day_subs: list[dict]) -> list[dict]:
        """Deduplicate accepted submissions by title_slug, keeping most recent solve details."""
        by_slug: dict[str, dict] = {}
        # day_subs is ordered DESC by timestamp_utc
        for sub in day_subs:
            slug = sub["title_slug"]
            if slug not in by_slug:
                by_slug[slug] = {
                    "title": sub["title"],
                    "title_slug": slug,
                    "url": problem_url(slug),
                    "timestamp_utc": int(sub["timestamp_utc"]),
                    "ist_time": sub["ist_time"],
                    "accepted_attempts": 1,
                }
            else:
                by_slug[slug]["accepted_attempts"] += 1
        return list(by_slug.values())

    @staticmethod
    def _seconds_since(iso_ts: str, now_ist: datetime) -> float:
        try:
            dt = datetime.fromisoformat(iso_ts)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=IST_TIMEZONE)
            return max(0.0, (now_ist - dt.astimezone(IST_TIMEZONE)).total_seconds())
        except ValueError:
            return float("inf")
