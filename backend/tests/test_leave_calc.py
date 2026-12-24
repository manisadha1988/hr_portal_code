from datetime import date
from decimal import Decimal

import pytest

from app.services import leave_calc as leave
from app.services import payroll_calc as calc

D = Decimal
NO_HOLIDAYS = frozenset()


def test_weekend_is_not_counted():
    # Fri 20 Nov 2026 to Wed 25 Nov 2026: Fri, Mon, Tue, Wed
    assert leave.count_working_days(date(2026, 11, 20), date(2026, 11, 25), NO_HOLIDAYS) == D("4")


def test_holiday_is_not_counted():
    assert leave.count_working_days(date(2026, 11, 20), date(2026, 11, 25), frozenset({date(2026, 11, 23)})) == D("3")


def test_half_day_counts_as_half_on_a_working_day_and_zero_on_a_weekend():
    assert leave.count_working_days(date(2026, 11, 23), date(2026, 11, 23), NO_HOLIDAYS, half_day=True) == D("0.5")
    assert leave.count_working_days(date(2026, 11, 22), date(2026, 11, 22), NO_HOLIDAYS, half_day=True) == D("0")


def test_half_day_must_be_single_date():
    with pytest.raises(ValueError):
        leave.validate_range(date(2026, 11, 23), date(2026, 11, 24), half_day=True)
    with pytest.raises(ValueError):
        leave.validate_range(date(2026, 11, 24), date(2026, 11, 23), half_day=False)


def test_days_in_month_clips_to_the_month():
    # 28 Oct to 4 Nov: only Mon 2, Tue 3, Wed 4 Nov fall in November
    assert leave.days_in_month(date(2026, 10, 28), date(2026, 11, 4), NO_HOLIDAYS, 2026, 11) == D("3")
    assert leave.days_in_month(date(2026, 10, 28), date(2026, 10, 30), NO_HOLIDAYS, 2026, 11) == D("0")


def test_payable_with_paid_leave_and_attendance_adds_paid_days():
    attendance = {"working_days": D("20"), "paid_holidays": D("0"), "weekly_offs": D("8")}
    days = calc.payable_days(calendar_days=30, employed=30, lop_days=D("0"), attendance=attendance, paid_leave=D("2"))
    assert days.payable == D("30.00")


def test_unpaid_leave_is_not_deducted_twice_with_employee_attendance():
    attendance = {"working_days": D("20"), "paid_holidays": D("0"), "weekly_offs": D("8")}
    days = calc.payable_days(calendar_days=30, employed=30, lop_days=D("0"), attendance=attendance, unpaid_leave=D("2"))
    assert days.payable == D("28.00")  # worked days already exclude the unpaid leave


def test_unpaid_leave_is_deducted_for_company_wide_attendance():
    attendance = {"working_days": D("22"), "paid_holidays": D("0"), "weekly_offs": D("8")}
    days = calc.payable_days(calendar_days=30, employed=30, lop_days=D("0"), attendance=attendance,
                             attendance_is_company_wide=True, unpaid_leave=D("2"))
    assert days.payable == D("28.00")


def test_without_attendance_paid_leave_is_payable_and_unpaid_is_deducted():
    days = calc.payable_days(calendar_days=30, employed=30, lop_days=D("1"), attendance=None, paid_leave=D("3"), unpaid_leave=D("2"))
    assert days.payable == D("27.00")
