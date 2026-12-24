"""Leave day rules. Pure functions so they can be unit-tested and shared by payroll and reporting."""

import calendar
from datetime import date, timedelta
from decimal import Decimal

ZERO = Decimal("0")
HALF_DAY = Decimal("0.5")
WEEKEND_DAYS = frozenset({5, 6})  # Saturday, Sunday (date.weekday())


def format_days(value: Decimal | int | str) -> str:
    """Day counts are shown with one decimal place everywhere (e.g. 2.0, 0.5)."""
    return str(Decimal(value).quantize(Decimal("0.1")))


def is_working_day(day: date, holidays: frozenset[date] | set[date]) -> bool:
    return day.weekday() not in WEEKEND_DAYS and day not in holidays


def validate_range(start: date, end: date, half_day: bool) -> None:
    if end < start:
        raise ValueError("End date cannot be before start date")
    if half_day and start != end:
        raise ValueError("A half-day request must cover a single date")


def count_working_days(start: date, end: date, holidays: frozenset[date] | set[date], half_day: bool = False) -> Decimal:
    """Working days between start and end inclusive. Weekends and holidays do not count."""
    if end < start:
        return ZERO
    if half_day:
        return HALF_DAY if is_working_day(start, holidays) else ZERO
    total = 0
    day = start
    while day <= end:
        if is_working_day(day, holidays):
            total += 1
        day += timedelta(days=1)
    return Decimal(total).quantize(Decimal("0.1"))


def days_in_month(start: date, end: date, holidays: frozenset[date] | set[date], year: int, month: int, half_day: bool = False) -> Decimal:
    """Working leave days that fall inside the given calendar month."""
    last = date(year, month, calendar.monthrange(year, month)[1])
    lo, hi = max(start, date(year, month, 1)), min(end, last)
    if hi < lo:
        return ZERO
    return count_working_days(lo, hi, holidays, half_day and start == end)


def remaining_balance(quota: Decimal, approved: Decimal, pending: Decimal) -> Decimal:
    return quota - approved - pending
