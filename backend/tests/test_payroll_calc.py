from datetime import date
from decimal import Decimal

from app.services import payroll_calc as calc

D = Decimal


def _salary(**overrides):
    values = dict(
        calendar_days=30, payable=D("30"), basic=D("0"), hra=D("0"), allowances=D("0"),
        overtime=D("0"), incentives=D("0"), bonus=D("0"), arrears=D("0"), tds=D("0"),
        salary_advance=D("0"), loan_recovery=D("0"), other_deductions=D("0"),
    )
    values.update(overrides)
    return calc.compute_salary(**values)


def test_employer_epf_is_the_3_67_percent_share_not_12_percent():
    assert calc.EMPLOYER_EPF_RATE == D("0.0367")


def test_full_month_above_pf_ceiling_uses_capped_wage_and_no_esi():
    result = _salary(basic=D("30000"), hra=D("12000"))
    assert result["gross"] == D("42000.00")
    assert result["employee_pf"] == D("1800.00")      # 12% of capped 15000
    assert result["employee_esi"] == D("0.00")        # gross above 21000
    assert result["professional_tax"] == D("200")
    assert result["net"] == D("40000.00")
    # employer: EPF 3.67% = 550.50, EPS 8.33% = 1249.50, EDLI 0.5% = 75.00
    assert result["employer_contributions"] == D("1875.00")
    assert result["employer_cost"] == D("43875.00")


def test_esi_applies_below_ceiling_with_both_shares():
    result = _salary(basic=D("12000"), hra=D("4000"))
    assert result["gross"] == D("16000.00")
    assert result["employee_pf"] == D("1440.00")
    assert result["employee_esi"] == D("120.00")
    assert result["professional_tax"] == D("200")  # gross above 15000 slab
    assert result["net"] == D("14240.00")  # 16000 - (1440 + 120 + 200)
    # EPF 440.40 + EPS 999.60 + EDLI 60.00 + ESI 520.00
    assert result["employer_contributions"] == D("2020.00")


def test_esi_ceiling_is_inclusive():
    assert _salary(basic=D("21000"))["employee_esi"] == D("157.50")
    assert _salary(basic=D("21000.01"))["employee_esi"] == D("0.00")


def test_fixed_pay_is_prorated_but_variable_pay_is_not():
    result = _salary(basic=D("30000"), payable=D("15"), incentives=D("5000"))
    assert result["gross"] == D("20000.00")  # 15000 prorated + 5000 incentive in full
    assert _salary(basic=D("30000"), payable=D("15"))["employee_pf"] == D("1800.00")


def test_half_month_pf_wage_is_prorated_basic():
    result = _salary(basic=D("30000"), payable=D("15"))
    assert result["gross"] == D("15000.00")
    assert result["employee_pf"] == D("1800.00")   # prorated basic 15000 is at the ceiling
    assert result["employee_esi"] == D("112.50")   # 15000 is within ESI ceiling
    assert result["net"] == D("12937.50")


def test_deductions_recoveries_and_tds_reduce_net():
    result = _salary(basic=D("12000"), hra=D("4000"), tds=D("500"), salary_advance=D("1000"), loan_recovery=D("250"), other_deductions=D("100"))
    assert result["other_deductions"] == D("1350.00")
    assert result["net"] == D("12390.00")  # 16000 - (1440 + 120 + 200 + 500 + 1350)


def test_employed_days_for_joiner_and_leaver():
    assert calc.employed_days(2026, 11, date(2026, 11, 16), None) == 15
    assert calc.employed_days(2026, 11, None, date(2026, 11, 10)) == 10
    assert calc.employed_days(2026, 11, date(2026, 10, 1), None) == 30
    assert calc.employed_days(2026, 11, date(2026, 12, 1), None) == 0


def test_payable_days_without_attendance_deducts_lop_once():
    days = calc.payable_days(calendar_days=30, employed=30, lop_days=D("2"), attendance=None)
    assert days.payable == D("28.00")


def test_payable_days_with_attendance_includes_weekly_offs_and_does_not_double_deduct_lop():
    attendance = {"working_days": D("22"), "paid_holidays": D("2"), "weekly_offs": D("6")}
    days = calc.payable_days(calendar_days=30, employed=30, lop_days=D("3"), attendance=attendance)
    assert days.payable == D("30.00")
    assert days.lop_with_attendance is True


def test_company_wide_attendance_is_capped_to_employed_days_and_deducts_lop():
    attendance = {"working_days": D("26"), "paid_holidays": D("0"), "weekly_offs": D("4")}
    # joined 16 Nov -> 15 employed days; the blanket 30-day figure must not pay him for days before joining
    days = calc.payable_days(calendar_days=30, employed=15, lop_days=D("1"), attendance=attendance, attendance_is_company_wide=True)
    assert days.payable == D("14.00")
    assert days.lop_with_attendance is False


def test_payable_days_over_calendar_is_clamped_and_flagged():
    attendance = {"working_days": D("28"), "paid_holidays": D("2"), "weekly_offs": D("4")}
    days = calc.payable_days(calendar_days=30, employed=30, lop_days=D("0"), attendance=attendance)
    assert days.payable == D("30.00")
    assert days.raw == D("34")
    codes = [code for code, _, _ in calc.exception_items(
        net=D("1"), payable_raw=days.raw, calendar_days=30, has_attendance=True, has_salary_revision=True, lop_with_attendance=False,
    )]
    assert codes == ["incorrect_payable_days"]


def test_missing_data_and_bad_net_produce_exceptions():
    codes = {code: severity for code, severity, _ in calc.exception_items(
        net=D("-10"), payable_raw=D("0"), calendar_days=30, has_attendance=False, has_salary_revision=False, lop_with_attendance=False,
    )}
    assert codes == {"missing_attendance": "error", "missing_salary_structure": "error", "negative_net_pay": "error"}


def test_to_decimal_rejects_non_numeric_values():
    import pytest

    with pytest.raises(ValueError):
        calc.to_decimal("abc")
    assert calc.to_decimal(None) == D("0")
    assert calc.to_decimal("12.5") == D("12.5")
