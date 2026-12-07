"""Unit and integration tests for LeetCode Daily Progress Tracker."""

from __future__ import annotations

import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from database.db import Database
from services.leetcode_api import RECENT_AC_LIMIT, FetchUserResult
from services.progress_service import ProgressService
from utils.date_utils import (
    get_ist_day_bounds_utc,
    utc_timestamp_to_ist_date_str,
)
from utils.export_utils import build_export_dataframe, dataframe_to_csv_bytes


class StubLeetCodeClient:
    """Deterministic stub client for testing ProgressService business logic."""

    def __init__(self, responses: dict[str, FetchUserResult]) -> None:
        self.responses = responses

    def fetch_user_submissions(self, username: str, year: int | None = None) -> FetchUserResult:
        return self.responses[username.strip().lower()]


class TestLeetCodeTracker(unittest.TestCase):
    def test_ist_timezone_boundaries(self) -> None:
        # 2026-12-04 18:29:59 UTC == 2026-12-04 23:59:59 IST
        before_midnight = int(datetime(2026, 12, 4, 18, 29, 59, tzinfo=timezone.utc).timestamp())
        # 2026-12-04 18:30:00 UTC == 2026-12-05 00:00:00 IST
        at_midnight = int(datetime(2026, 12, 4, 18, 30, 0, tzinfo=timezone.utc).timestamp())

        self.assertEqual(utc_timestamp_to_ist_date_str(before_midnight), "2026-12-04")
        self.assertEqual(utc_timestamp_to_ist_date_str(at_midnight), "2026-12-05")

        start_ts, end_ts = get_ist_day_bounds_utc("2026-12-05")
        self.assertEqual(start_ts, at_midnight)
        self.assertEqual(end_ts - start_ts, 86400)

    def test_participant_management_and_deduplication(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = Database(Path(tmp) / "test.db")
            ok, _ = db.add_participant("Alice")
            self.assertTrue(ok)
            ok_dup, _ = db.add_participant("alice")
            self.assertFalse(ok_dup)

            bulk = db.add_participants_bulk(["Alice", "bob", "BOB", "charlie", "bad user"])
            self.assertEqual(bulk["added"], ["bob", "charlie"])
            self.assertEqual(bulk["duplicates"], ["Alice", "BOB"])
            self.assertEqual(bulk["invalid"], ["bad user"])

            self.assertEqual(len(db.list_participants()), 3)
            self.assertTrue(db.remove_participant("BOB"))
            self.assertEqual(len(db.list_participants()), 2)

    def test_distinct_counting_cache_preservation_and_incomplete_flag(self) -> None:
        ist_date = "2026-12-05"
        start_utc, _ = get_ist_day_bounds_utc(ist_date)

        with tempfile.TemporaryDirectory() as tmp:
            db = Database(Path(tmp) / "test.db")
            db.add_participants_bulk(["alice", "bob", "charlie", "heavy_user"])

            # Alice: 3 accepted submissions across 2 distinct questions -> Pending (2 < 3)
            # Bob: 3 distinct questions -> Completed (3 == 3)
            # Charlie: network error with no cache -> Data Unavailable (NOT 0)
            # Heavy user: 20 accepted submissions all within today -> Completed + is_incomplete=True
            heavy_subs = [
                {
                    "submission_id": f"h_{i}",
                    "title": f"Problem {i % 5}",
                    "title_slug": f"problem-{i % 5}",
                    "timestamp_utc": start_utc + 60 + i,
                }
                for i in range(RECENT_AC_LIMIT)
            ]

            responses = {
                "alice": FetchUserResult(
                    ok=True,
                    requested_username="alice",
                    canonical_username="Alice",
                    recent_ac_submissions=[
                        {"submission_id": "a1", "title": "Two Sum", "title_slug": "two-sum", "timestamp_utc": start_utc + 100},
                        {"submission_id": "a2", "title": "Two Sum", "title_slug": "two-sum", "timestamp_utc": start_utc + 200},
                        {"submission_id": "a3", "title": "3Sum", "title_slug": "3sum", "timestamp_utc": start_utc + 300},
                    ],
                ),
                "bob": FetchUserResult(
                    ok=True,
                    requested_username="bob",
                    canonical_username="bob",
                    recent_ac_submissions=[
                        {"submission_id": "b1", "title": "P1", "title_slug": "p1", "timestamp_utc": start_utc + 10},
                        {"submission_id": "b2", "title": "P2", "title_slug": "p2", "timestamp_utc": start_utc + 20},
                        {"submission_id": "b3", "title": "P3", "title_slug": "p3", "timestamp_utc": start_utc + 30},
                    ],
                ),
                "charlie": FetchUserResult(
                    ok=False,
                    requested_username="charlie",
                    canonical_username="charlie",
                    error_type="network",
                    error_message="Request timed out",
                ),
                "heavy_user": FetchUserResult(
                    ok=True,
                    requested_username="heavy_user",
                    canonical_username="heavy_user",
                    recent_ac_submissions=heavy_subs,
                    api_limit_hit=True,
                ),
            }

            client = StubLeetCodeClient(responses)
            service = ProgressService(db=db, client=client)

            for uname in ["alice", "bob", "charlie", "heavy_user"]:
                service.refresh_user(uname, target=3, ist_date=ist_date)

            cohort = service.get_cohort_progress(ist_date=ist_date, override_target=3)
            by_user = {r["username_key"]: r for r in cohort["records"]}

            self.assertEqual(by_user["alice"]["questions_solved"], 2)
            self.assertEqual(by_user["alice"]["status"], "Pending")
            self.assertFalse(by_user["alice"]["is_incomplete"])

            self.assertEqual(by_user["bob"]["questions_solved"], 3)
            self.assertEqual(by_user["bob"]["status"], "Completed")

            self.assertIsNone(by_user["charlie"]["questions_solved"])
            self.assertEqual(by_user["charlie"]["status"], "Data Unavailable")

            self.assertEqual(by_user["heavy_user"]["questions_solved"], 5)
            self.assertEqual(by_user["heavy_user"]["status"], "Completed")
            self.assertTrue(by_user["heavy_user"]["is_incomplete"])

            summary = cohort["summary"]
            self.assertEqual(summary["total_participants"], 4)
            self.assertEqual(summary["completed_count"], 2)
            self.assertEqual(summary["pending_count"], 1)
            self.assertEqual(summary["unavailable_count"], 1)
            self.assertEqual(summary["incomplete_count"], 1)
            self.assertEqual(summary["completion_percentage"], 50.0)

            # Now simulate Bob failing on a subsequent refresh -> valid cached data must be preserved!
            responses["bob"] = FetchUserResult(
                ok=False,
                requested_username="bob",
                canonical_username="bob",
                error_type="rate_limit",
                error_message="HTTP 429",
            )
            bob_res = service.refresh_user("bob", target=3, ist_date=ist_date)
            self.assertFalse(bob_res["ok"])
            self.assertTrue(bob_res["preserved_cache"])

            cohort_after = service.get_cohort_progress(ist_date=ist_date, override_target=3)
            by_user_after = {r["username_key"]: r for r in cohort_after["records"]}
            self.assertEqual(by_user_after["bob"]["questions_solved"], 3)
            self.assertEqual(by_user_after["bob"]["status"], "Completed")
            self.assertIn("HTTP 429", by_user_after["bob"]["error_message"])

            # Verify CSV exports include Report Date and Generated At
            df_all = build_export_dataframe(cohort_after["records"], ist_date)
            df_completed = build_export_dataframe(cohort_after["records"], ist_date, status_filter="Completed")
            df_pending = build_export_dataframe(cohort_after["records"], ist_date, status_filter="Pending")
            self.assertEqual(len(df_all), 4)
            self.assertEqual(len(df_completed), 2)
            self.assertEqual(len(df_pending), 1)
            self.assertIn("Report Date (IST)", df_all.columns)
            self.assertIn("Generated At (IST)", df_all.columns)
            csv_bytes = dataframe_to_csv_bytes(df_all)
            self.assertIn(b"2026-12-05", csv_bytes)


if __name__ == "__main__":
    unittest.main()
