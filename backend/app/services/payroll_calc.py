"""Payroll calculation rules.

Pure functions only (no database access) so the arithmetic can be unit-tested.
The rates and ceilings follow the Indian statutory set-up used by this portal
(EPF / EPS / EDLI, ESI, professional tax). Confirm them against the current
notifications and the employee's state before go-live.
"""

from calendar import monthrange
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any, ClassVar

CENT = Decimal("0.01")
ZERO = Decimal("0")

EPF_WAGE_CEILING = Decimal("15000")
ESI_WAGE_CEILING = Decimal("21000")
EMPLOYEE_EPF_RATE = Decimal("0.12")
EMPLOYER_EPS_RATE = Decimal("0.0833")
# The employer's 12% EPF share is split: 8.33% goes to EPS, the rest (3.67%) stays in EPF.
EMPLOYER_EPF_RATE = EMPLOYEE_EPF_RATE - EMPLOYER_EPS_RATE
EDLI_RATE = Decimal("0.005")
EMPLOYEE_ESI_RATE = Decimal("0.0075")
EMPLOYER_ESI_RATE = Decimal("0.0325")


@dataclass(frozen=True)
class StatutoryRates:
    """Company-specific salary structure and statutory rates. Defaults are the standard Indian values."""
    basic_percent: Decimal = Decimal("50")          # basic as a share of monthly gross
    hra_percent: Decimal = Decimal("50")            # HRA as a share of basic
    pf_wage_ceiling: Decimal = Decimal("15000")
    employee_pf_percent: Decimal = Decimal("12")
    employer_epf_percent: Decimal = Decimal("3.67")
    employer_eps_percent: Decimal = Decimal("8.33")
    edli_percent: Decimal = Decimal("0.5")
    esi_wage_ceiling: Decimal = Decimal("21000")
    employee_esi_percent: Decimal = Decimal("0.75")
    employer_esi_percent: Decimal = Decimal("3.25")

    FIELDS: ClassVar[tuple[str, ...]] = (
        "basic_percent", "hra_percent", "pf_wage_ceiling", "employee_pf_percent", "employer_epf_percent",
        "employer_eps_percent", "edli_percent", "esi_wage_ceiling", "employee_esi_percent", "employer_esi_percent",
    )

    @classmethod
    def from_settings(cls, data: dict | None) -> "StatutoryRates":
        values = {name: Decimal(str(data[name])) for name in cls.FIELDS if data and data.get(name) not in (None, "")}
        return cls(**values)

    def as_settings(self) -> dict[str, str]:
        return {name: str(getattr(self, name)) for name in self.FIELDS}


DEFAULT_RATES = StatutoryRates()


def money(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def to_decimal(value: Any) -> Decimal:
    """Parse a payload value. Empty values are zero; anything else must be a finite number."""
    if value is None or value == "":
        return ZERO
    try:
        result = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Invalid number: {value!r}") from exc
    if not result.is_finite():
        raise ValueError(f"Invalid number: {value!r}")
    return result


def professional_tax(gross: Decimal) -> Decimal:
    # Placeholder slab schedule. Replace with the schedule for the employee's state.
    if gross <= Decimal("10000"):
        return ZERO
    if gross <= Decimal("15000"):
        return Decimal("150")
    return Decimal("200")


def employed_days(year: int, month: int, joining_date: date | None, exit_date: date | None) -> int:
    """Number of calendar days in the month on which the employee is employed."""
    calendar_days = monthrange(year, month)[1]
    period_start = date(year, month, 1)
    period_end = date(year, month, calendar_days)
    start = max(period_start, joining_date) if joining_date else period_start
    end = min(period_end, exit_date) if exit_date else period_end
    if end < start:
        return 0
    return (end - start).days + 1


@dataclass(frozen=True)
class PayableDays:
    payable: Decimal
    raw: Decimal
    lop_with_attendance: bool


def payable_days(
    *,
    calendar_days: int,
    employed: int,
    lop_days: Decimal,
    attendance: dict[str, Decimal] | None,
    attendance_is_company_wide: bool = False,
    paid_leave: Decimal = ZERO,
    unpaid_leave: Decimal = ZERO,
) -> PayableDays:
    """Payable days for the month.

    Approved paid leave is payable. Approved unpaid leave is LOP.

    With employee-level attendance: the figure is days physically worked + paid holidays + weekly
    offs, so unpaid leave is already excluded and only paid leave is added. A manual LOP entry
    raises a warning rather than being deducted twice.
    With company-wide attendance: a blanket figure that cannot know an individual's leave, so
    paid leave is added and manual LOP and unpaid leave are deducted.
    In both cases attendance is capped at the days the employee was employed in the month.
    Without attendance: employed days minus manual LOP and unpaid leave.
    """
    cal = Decimal(calendar_days)
    if attendance is not None:
        worked = attendance["working_days"] + attendance["paid_holidays"] + attendance["weekly_offs"]
        capped = min(max(worked + paid_leave, ZERO), Decimal(employed))
        if attendance_is_company_wide:
            payable = max(ZERO, capped - lop_days - unpaid_leave)
            lop_with_attendance = False
        else:
            payable = capped
            lop_with_attendance = lop_days > 0
        return PayableDays(payable=money(min(payable, cal)), raw=worked + paid_leave, lop_with_attendance=lop_with_attendance)
    raw = Decimal(employed) - lop_days - unpaid_leave
    payable = min(max(raw, ZERO), cal)
    return PayableDays(payable=money(payable), raw=raw, lop_with_attendance=False)


def pf_wage_for(basic: Decimal, payable: Decimal, calendar_days: int, rates: StatutoryRates = DEFAULT_RATES) -> Decimal:
    """EPF/EPS/EDLI wage: prorated basic, capped at the statutory ceiling."""
    ratio = payable / Decimal(calendar_days) if calendar_days else ZERO
    return min(money(basic * ratio), rates.pf_wage_ceiling)


def employer_contributions(gross: Decimal, pf_wage: Decimal, esi_applicable: bool = True, rates: StatutoryRates = DEFAULT_RATES) -> dict[str, Decimal]:
    epf = money(pf_wage * rates.employer_epf_percent / 100)
    eps = money(pf_wage * rates.employer_eps_percent / 100)
    edli = money(pf_wage * rates.edli_percent / 100)
    esi = money(gross * rates.employer_esi_percent / 100) if esi_applicable and gross <= rates.esi_wage_ceiling else ZERO
    total = money(epf + eps + edli + esi)
    return {"employer_epf": epf, "eps": eps, "edli": edli, "employer_esi": esi, "total": total}


def compute_salary(
    *,
    calendar_days: int,
    payable: Decimal,
    basic: Decimal,
    hra: Decimal,
    allowances: Decimal,
    overtime: Decimal,
    incentives: Decimal,
    bonus: Decimal,
    arrears: Decimal,
    tds: Decimal,
    salary_advance: Decimal,
    loan_recovery: Decimal,
    other_deductions: Decimal,
    pf_applicable: bool = True,
    esi_applicable: bool = True,
    rates: StatutoryRates = DEFAULT_RATES,
) -> dict[str, Decimal]:
    ratio = payable / Decimal(calendar_days) if calendar_days else ZERO

    # Fixed pay is prorated by payable days; variable pay is paid in full for the employee.
    prorated_fixed = money((basic + hra + allowances) * ratio)
    gross = money(prorated_fixed + overtime + incentives + bonus + arrears)

    # PF and ESI follow the employee's applicability set on the profile. ESI also stops above the wage ceiling.
    pf_wage = pf_wage_for(basic, payable, calendar_days, rates) if pf_applicable else ZERO
    employee_pf = money(pf_wage * rates.employee_pf_percent / 100)
    employee_esi = money(gross * rates.employee_esi_percent / 100) if esi_applicable and gross <= rates.esi_wage_ceiling else ZERO
    pt = professional_tax(gross)
    other = money(salary_advance + loan_recovery + other_deductions)  # total of recoveries; split in breakdown
    tds_amount = money(tds)

    employee_deductions = money(employee_pf + employee_esi + pt + tds_amount + other)
    net = money(gross - employee_deductions)

    employer = employer_contributions(gross, pf_wage, esi_applicable=esi_applicable, rates=rates)
    employer_cost = money(gross + employer["total"])

    # Component split for the payslip. Allowances absorb rounding so the parts add up to the prorated fixed pay.
    basic_prorated = money(basic * ratio)
    hra_prorated = money(hra * ratio)
    breakdown = {
        "basic": basic_prorated,
        "hra": hra_prorated,
        "allowances": prorated_fixed - basic_prorated - hra_prorated,
        "overtime": overtime,
        "incentives": incentives,
        "bonus": bonus,
        "arrears": arrears,
        "employee_pf": employee_pf,
        "employee_esi": employee_esi,
        "professional_tax": pt,
        "tds": tds_amount,
        "salary_advance": salary_advance,
        "loan_recovery": loan_recovery,
        "other_deductions": other_deductions,
        "employer_epf": employer["employer_epf"],
        "employer_eps": employer["eps"],
        "employer_edli": employer["edli"],
        "employer_esi": employer["employer_esi"],
    }

    return {
        "breakdown": breakdown,
        "gross": gross,
        "employee_pf": employee_pf,
        "employee_esi": employee_esi,
        "professional_tax": pt,
        "tds": tds_amount,
        "other_deductions": other,
        "net": net,
        "employer_contributions": employer["total"],
        "employer_cost": employer_cost,
    }


def exception_items(
    *,
    net: Decimal,
    payable_raw: Decimal,
    calendar_days: int,
    has_attendance: bool,
    has_salary_revision: bool,
    lop_with_attendance: bool,
) -> list[tuple[str, str, str]]:
    """Return (code, severity, message) for each data problem found for one employee."""
    items: list[tuple[str, str, str]] = []
    if payable_raw > Decimal(calendar_days):
        items.append(("incorrect_payable_days", "error", "Payable days exceed calendar days in this month."))
    if not has_attendance:
        items.append(("missing_attendance", "error", "Approved attendance data is missing."))
    if not has_salary_revision:
        items.append(("missing_salary_structure", "error", "No compensation effective on or before the end of the month. Add it in the Compensation master."))
    if lop_with_attendance:
        items.append((
            "lop_with_attendance",
            "warning",
            "LOP days were entered alongside attendance and were not deducted again. Confirm the attendance figure excludes LOP.",
        ))
    if net < 0:
        items.append(("negative_net_pay", "error", "Net salary is negative."))
    elif net == 0:
        items.append(("zero_salary", "warning", "Net salary is zero."))
    return items


def derive_components(
    *,
    monthly_ctc: Decimal,
    pf_applicable: bool,
    esi_applicable: bool,
    rates: StatutoryRates = DEFAULT_RATES,
) -> dict[str, Decimal]:
    """Splits a monthly CTC into gross pay and its components.

    CTC = gross pay + employer PF/EPS/EDLI + employer ESI. The employer share depends on basic pay,
    which depends on gross, so the gross is solved by iterating until it stops changing.
    Basic is a share of gross, HRA a share of basic, and special allowance is what remains.
    """
    ctc = money(monthly_ctc)
    if ctc <= 0:
        raise ValueError("Monthly CTC must be more than zero")

    gross = ctc
    for _ in range(60):
        basic = money(gross * rates.basic_percent / 100)
        pf_wage = min(basic, rates.pf_wage_ceiling) if pf_applicable else ZERO
        employer = employer_contributions(gross, pf_wage, esi_applicable=esi_applicable, rates=rates)
        next_gross = money(ctc - employer["total"])
        if next_gross == gross:
            break
        gross = next_gross
    if gross <= 0:
        raise ValueError("Monthly CTC is too small to cover the statutory contributions")

    basic = money(gross * rates.basic_percent / 100)
    hra = money(basic * rates.hra_percent / 100)
    special = money(gross - basic - hra)
    pf_wage = min(basic, rates.pf_wage_ceiling) if pf_applicable else ZERO
    employee_pf = money(pf_wage * rates.employee_pf_percent / 100)
    employee_esi = money(gross * rates.employee_esi_percent / 100) if esi_applicable and gross <= rates.esi_wage_ceiling else ZERO
    employer = employer_contributions(gross, pf_wage, esi_applicable=esi_applicable, rates=rates)
    return {
        "monthly_ctc": ctc,
        "gross": gross,
        "basic": basic,
        "hra": hra,
        "special_allowance": special,
        "employee_pf": employee_pf,
        "employee_esi": employee_esi,
        "employer_epf": employer["employer_epf"],
        "employer_eps": employer["eps"],
        "employer_edli": employer["edli"],
        "employer_esi": employer["employer_esi"],
        "employer_contributions": employer["total"],
        "estimated_net": money(gross - employee_pf - employee_esi - professional_tax(gross)),
    }
