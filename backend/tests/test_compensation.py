from decimal import Decimal

import pytest

from app.services import payroll_calc as calc

D = Decimal


@pytest.mark.parametrize("ctc", [D("20000"), D("50000"), D("100000"), D("250000")])
@pytest.mark.parametrize("pf,esi", [(True, True), (True, False), (False, False)])
def test_components_reconcile_to_ctc(ctc, pf, esi):
    result = calc.derive_components(monthly_ctc=ctc, pf_applicable=pf, esi_applicable=esi)
    assert result["gross"] + result["employer_contributions"] == ctc
    assert result["basic"] + result["hra"] + result["special_allowance"] == result["gross"]


def test_standard_split_basic_is_half_gross_and_hra_half_basic():
    result = calc.derive_components(monthly_ctc=D("43875"), pf_applicable=True, esi_applicable=False)
    assert result["gross"] == D("42000.00")
    assert result["basic"] == D("21000.00")
    assert result["hra"] == D("10500.00")
    assert result["special_allowance"] == D("10500.00")
    assert result["employee_pf"] == D("1800.00")  # 12% of the 15000 wage ceiling
    assert result["employer_contributions"] == D("1875.00")


def test_esi_only_when_gross_within_ceiling():
    low = calc.derive_components(monthly_ctc=D("20000"), pf_applicable=False, esi_applicable=True)
    high = calc.derive_components(monthly_ctc=D("50000"), pf_applicable=False, esi_applicable=True)
    assert low["employer_esi"] > 0 and low["employee_esi"] > 0
    assert high["employer_esi"] == 0 and high["employee_esi"] == 0


def test_pf_and_esi_off_means_gross_equals_ctc():
    result = calc.derive_components(monthly_ctc=D("30000"), pf_applicable=False, esi_applicable=False)
    assert result["gross"] == D("30000.00")
    assert result["employer_contributions"] == D("0.00")


def test_company_rates_change_the_split():
    rates = calc.StatutoryRates.from_settings({"basic_percent": "40", "hra_percent": "40", "employee_pf_percent": "10"})
    result = calc.derive_components(monthly_ctc=D("50000"), pf_applicable=True, esi_applicable=False, rates=rates)
    assert result["basic"] == (result["gross"] * D("0.40")).quantize(D("0.01"))
    assert result["hra"] == (result["basic"] * D("0.40")).quantize(D("0.01"))
    assert result["employee_pf"] == (min(result["basic"], D("15000")) * D("0.10")).quantize(D("0.01"))


def test_defaults_are_standard_values():
    rates = calc.StatutoryRates()
    assert rates.employee_pf_percent == D("12") and rates.employer_esi_percent == D("3.25")
    assert rates.pf_wage_ceiling == D("15000") and rates.esi_wage_ceiling == D("21000")


def test_too_small_ctc_is_rejected():
    with pytest.raises(ValueError):
        calc.derive_components(monthly_ctc=D("0"), pf_applicable=True, esi_applicable=True)
