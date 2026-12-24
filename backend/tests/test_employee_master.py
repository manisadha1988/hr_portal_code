import io
import uuid
from datetime import date
from decimal import Decimal

import pytest
from openpyxl import load_workbook
from pydantic import ValidationError

from app.schemas.employee import EmployeeCreate, EmployeeUpdate
from app.services import employee_import as importer
from app.services import payroll_calc as calc


def base_payload(**overrides):
    payload = {
        "organization_id": uuid.uuid4(),
        "employee_number": "EMP-1",
        "first_name": "Asha",
        "last_name": "Rao",
        "email": "asha@example.com",
        "hire_date": date(2026, 1, 15),
        "date_of_birth": date(1992, 3, 14),
        "gender": "female",
        "mobile_number": "+91 98765 43210",
        "branch": "HQ",
        "department": "Engineering",
        "designation": "Engineer",
        "employment_type": "permanent",
        "work_location": "Bengaluru",
    }
    payload.update(overrides)
    return payload


def test_create_normalises_identifiers_and_choices():
    data = EmployeeCreate(**base_payload(pan="abcde1234f", ifsc_code="hdfc0001234", uan="100 123 456 789", account_number="5010-0123456"))
    assert data.gender == "Female"
    assert data.employment_type == "Permanent"
    assert data.mobile_number == "9876543210"
    assert data.pan == "ABCDE1234F"
    assert data.ifsc_code == "HDFC0001234"
    assert data.uan == "100123456789"
    assert data.account_number == "50100123456"


@pytest.mark.parametrize("field,value,message", [
    ("pan", "ABCD1234F", "PAN must look like"),
    ("ifsc_code", "HDFC1001234", "IFSC must look like"),
    ("uan", "12345", "UAN must be 12 digits"),
    ("mobile_number", "12345", "Mobile number must be 10 digits"),
    ("esi_ip_number", "12AB", "ESI IP number must be 10 digits"),
])
def test_statutory_formats_are_rejected(field, value, message):
    with pytest.raises(ValidationError) as info:
        EmployeeCreate(**base_payload(**{field: value}))
    assert message in str(info.value)


def test_required_fields_are_listed_on_create():
    with pytest.raises(ValidationError) as info:
        EmployeeCreate(**base_payload(date_of_birth=None, department=None))
    assert "Date of birth" in str(info.value) and "Department" in str(info.value)


def test_employee_must_be_adult_on_joining():
    with pytest.raises(ValidationError) as info:
        EmployeeCreate(**base_payload(date_of_birth=date(2010, 1, 1), hire_date=date(2026, 1, 15)))
    assert "18 years" in str(info.value)


def test_confirmation_cannot_precede_joining():
    with pytest.raises(ValidationError):
        EmployeeCreate(**base_payload(confirmation_date=date(2025, 12, 1)))


def test_update_rejects_clearing_a_required_field_but_allows_partial_changes():
    with pytest.raises(ValidationError):
        EmployeeUpdate(department=None)
    assert EmployeeUpdate(designation="Senior Engineer").model_dump(exclude_unset=True) == {"designation": "Senior Engineer"}


def test_pf_and_esi_not_applicable_produce_no_statutory_deduction():
    common = dict(
        calendar_days=30, payable=Decimal("30"), basic=Decimal("12000"), hra=Decimal("6000"), allowances=Decimal("2000"),
        overtime=Decimal("0"), incentives=Decimal("0"), bonus=Decimal("0"), arrears=Decimal("0"), tds=Decimal("0"),
        salary_advance=Decimal("0"), loan_recovery=Decimal("0"), other_deductions=Decimal("0"),
    )
    with_pf = calc.compute_salary(**common)
    without = calc.compute_salary(**common, pf_applicable=False, esi_applicable=False)
    assert with_pf["employee_pf"] > 0 and with_pf["employer_contributions"] > 0
    assert without["employee_pf"] == Decimal("0.00")
    assert without["employee_esi"] == Decimal("0.00")
    assert without["employer_contributions"] == Decimal("0.00")
    assert without["net"] == without["gross"] - without["professional_tax"]


def test_template_headers_round_trip_through_parser():
    stream = importer.build_template()
    header, rows = importer.read_rows("employee_import_template.xlsx", stream.getvalue())
    mapping, unknown, missing = importer.map_headers(list(header))
    assert missing == []
    assert unknown == []
    assert len(rows) == 1
    row_number, cells = rows[0]
    assert row_number == 2
    payload, errors = importer.build_row(mapping, cells)
    assert errors == []
    data = EmployeeCreate(organization_id=uuid.uuid4(), salary=importer.salary_from(payload, payload.get("hire_date")), **importer.schema_payload(payload))
    assert "employee_number" not in importer.schema_payload(payload)
    assert data.salary is not None and data.salary.monthly_ctc == Decimal("60000")


def test_template_has_instructions_sheet_and_required_markers():
    workbook = load_workbook(io.BytesIO(importer.build_template().getvalue()))
    assert workbook.sheetnames == ["Employees", "Instructions"]
    headers = [cell.value for cell in workbook["Employees"][1]]
    assert "Email ID *" in headers and "Monthly CTC" in headers
    assert "Employee ID" not in headers and "Employee ID *" not in headers


def test_import_reports_unknown_and_missing_columns():
    mapping, unknown, missing = importer.map_headers(["Employee ID", "First name", "Nickname"])
    assert "Nickname" in unknown
    # Employee IDs are generated per company, so an old file with that column has it reported, not used.
    assert "Employee ID" in unknown
    assert "Last name" in missing and "Email ID" in missing


def test_employee_id_is_not_accepted_from_input():
    data = EmployeeCreate(**base_payload(employee_number="TYPED-1"))
    assert "employee_number" not in data.model_dump()
