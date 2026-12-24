import pytest
from pydantic import ValidationError

from app.schemas.organization import OrganizationCreate, OrganizationUpdate


def registration(**overrides):
    payload = {
        "name": "Acme Technologies",
        "legal_entity_name": "Acme Technologies Private Limited",
        "registered_address": "12 MG Road, Bengaluru 560001",
        "work_locations": ["Bengaluru HQ", "Pune"],
        "pan": "abcde1234f",
        "tan": "blra12345e",
        "gstin": "29abcde1234f1z5",
        "pf_establishment_code": "KA/BNG/12345",
        "esi_employer_code": "5101234567",
        "professional_tax_registration": "PT-KA-001",
        "labour_welfare_fund_registration": "LWF-KA-001",
        "payroll_cutoff_day": 25,
        "salary_payment_day": 1,
        "financial_year_start_month": 4,
        "contact_person": "Ravi Kumar",
        "company_email": "hr@acme.example.com",
    }
    payload.update(overrides)
    return payload


def test_registration_normalises_statutory_identifiers():
    data = OrganizationCreate(**registration())
    assert data.pan == "ABCDE1234F"
    assert data.tan == "BLRA12345E"
    assert data.gstin == "29ABCDE1234F1Z5"
    assert data.work_locations == ["Bengaluru HQ", "Pune"]


def test_work_locations_drop_blanks_and_duplicates():
    data = OrganizationCreate(**registration(work_locations=[" Pune ", "pune", "", "Chennai"]))
    assert data.work_locations == ["Pune", "Chennai"]


@pytest.mark.parametrize("field,value,message", [
    ("pan", "ABCD1234F", "PAN must look like"),
    ("tan", "ABCDE1234F", "TAN must look like"),
    ("gstin", "29ABCDE1234", "GSTIN must be 15 characters"),
    ("company_email", "not-an-email", "valid email"),
    ("payroll_cutoff_day", 32, "less than or equal to 31"),
    ("payroll_frequency", "daily", "Payroll frequency must be one of"),
])
def test_invalid_registration_values_are_rejected(field, value, message):
    with pytest.raises(ValidationError) as info:
        OrganizationCreate(**registration(**{field: value}))
    assert message in str(info.value)


def test_registration_lists_missing_required_fields():
    with pytest.raises(ValidationError) as info:
        OrganizationCreate(name="Acme", work_locations=[])
    text = str(info.value)
    assert "Legal entity name" in text and "PAN" in text and "Branch / work locations" in text
    assert "GSTIN" not in text  # GSTIN is only needed where applicable


def test_update_cannot_clear_required_registration_fields():
    with pytest.raises(ValidationError) as info:
        OrganizationUpdate(pan=None)
    assert "PAN" in str(info.value)
    assert OrganizationUpdate(contact_person="Meera").model_dump(exclude_unset=True) == {"contact_person": "Meera"}


def test_company_id_is_not_accepted_from_input():
    data = OrganizationCreate(**registration(company_id="CMP-9999"))
    assert "company_id" not in data.model_dump()


@pytest.mark.parametrize("value", ["javascript:alert(1)", "data:image/png;base64,AAAA", "ftp://example.com/logo.png"])
def test_logo_must_be_a_web_address(value):
    with pytest.raises(ValidationError) as info:
        OrganizationCreate(**registration(logo_url=value))
    assert "http or https" in str(info.value)


def test_logo_accepts_https_address():
    assert OrganizationCreate(**registration(logo_url="https://cdn.example.com/acme.png")).logo_url == "https://cdn.example.com/acme.png"
