"""Timezone and date helpers using Asia/Kolkata (IST)."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

IST_TIMEZONE = ZoneInfo("Asia/Kolkata")
UTC_TIMEZONE = ZoneInfo("UTC")


def get_ist_now() -> datetime:
    """Return the current timezone-aware datetime in Asia/Kolkata (IST)."""
    return datetime.now(tz=IST_TIMEZONE)


def get_ist_today() -> date:
    """Return today's calendar date in Asia/Kolkata (IST)."""
    return get_ist_now().date()


def get_ist_today_str() -> str:
    """Return today's IST date formatted as YYYY-MM-DD."""
    return get_ist_today().isoformat()


def utc_timestamp_to_ist_datetime(timestamp_utc: int | float | str) -> datetime:
    """Convert a Unix epoch timestamp (seconds) to an IST datetime."""
    ts_int = int(float(timestamp_utc))
    return datetime.fromtimestamp(ts_int, tz=UTC_TIMEZONE).astimezone(IST_TIMEZONE)


def utc_timestamp_to_ist_date_str(timestamp_utc: int | float | str) -> str:
    """Convert a Unix epoch timestamp (seconds) to an IST YYYY-MM-DD date string."""
    return utc_timestamp_to_ist_datetime(timestamp_utc).date().isoformat()


def utc_timestamp_to_ist_time_str(timestamp_utc: int | float | str) -> str:
    """Convert a Unix epoch timestamp (seconds) to an IST HH:MM:SS string."""
    return utc_timestamp_to_ist_datetime(timestamp_utc).strftime("%H:%M:%S")


def get_ist_day_bounds_utc(target_date: date | str) -> tuple[int, int]:
    """Return (start_utc_ts, end_utc_ts_exclusive) for a given IST calendar date."""
    if isinstance(target_date, str):
        parsed_date = date.fromisoformat(target_date)
    else:
        parsed_date = target_date

    start_ist = datetime.combine(parsed_date, time.min, tzinfo=IST_TIMEZONE)
    end_ist = start_ist + timedelta(days=1)
    return int(start_ist.timestamp()), int(end_ist.timestamp())


def format_ist_display(dt: datetime | str | None) -> str:
    """Format an IST datetime or ISO string for clean UI display."""
    if dt is None:
        return "Never"
    if isinstance(dt, str):
        try:
            parsed = datetime.fromisoformat(dt)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=IST_TIMEZONE)
            else:
                parsed = parsed.astimezone(IST_TIMEZONE)
            return parsed.strftime("%Y-%m-%d %H:%M:%S IST")
        except ValueError:
            return dt
    localized = dt.astimezone(IST_TIMEZONE) if dt.tzinfo else dt.replace(tzinfo=IST_TIMEZONE)
    return localized.strftime("%Y-%m-%d %H:%M:%S IST")
