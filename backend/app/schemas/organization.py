import re
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.schemas.employee import PAN_RE

TAN_RE = re.compile(r"^[A-Z]{4}[0-9]{5}[A-Z]$")
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")

PAYROLL_FREQUENCIES: tuple[str, ...] = ("monthly",)
COMPANY_STATUSES: tuple[str, ...] = ("active", "inactive")

# Registration fields the Super Admin must fill in when a company is created.
REQUIRED_ON_REGISTER: dict[str, str] = {
    "name": "Company name",
    "legal_entity_name": "Legal entity name",
    "registered_address": "Registered address",
    "work_locations": "Branch / work locations",
    "pan": "PAN",
    "tan": "TAN",
    "pf_establishment_code": "PF establishment code",
    "esi_employer_code": "ESI employer code",
    "professional_tax_registration": "Professional tax registration",
    "labour_welfare_fund_registration": "Labour welfare fund registration",
    "payroll_cutoff_day": "Payroll cut-off date",
    "salary_payment_day": "Salary payment date",
    "financial_year_start_month": "Financial year",
    "contact_person": "Contact person",
    "company_email": "Company email ID",
}


def _blank_to_none(value: Any) -> Any:
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


def _upper(value: Any) -> Any:
    value = _blank_to_none(value)
    return value.upper().replace(" ", "") if isinstance(value, str) else value


class OrganizationFields(BaseModel):
    """Company registration and configuration. Create and update share these rules."""
    name: str | None = Field(default=None, max_length=255)
    legal_entity_name: str | None = Field(default=None, max_length=255)
    code: str | None = Field(default=None, max_length=50)
    logo_url: str | None = Field(default=None, max_length=2000)
    registered_address: str | None = Field(default=None, max_length=1000)
    work_locations: list[str] | None = None

    pan: str | None = None
    tan: str | None = None
    gstin: str | None = None
    pf_establishment_code: str | None = Field(default=None, max_length=30)
    esi_employer_code: str | None = Field(default=None, max_length=30)
    professional_tax_registration: str | None = Field(default=None, max_length=50)
    labour_welfare_fund_registration: str | None = Field(default=None, max_length=50)

    payroll_frequency: str | None = None
    payroll_cutoff_day: int | None = Field(default=None, ge=1, le=31)
    salary_payment_day: int | None = Field(default=None, ge=1, le=31)
    financial_year_start_month: int | None = Field(default=None, ge=1, le=12)

    contact_person: str | None = Field(default=None, max_length=150)
    company_email: EmailStr | None = None
    company_status: str | None = None

    employee_id_prefix: str | None = Field(default=None, max_length=20)
    employee_id_digits: int | None = Field(default=None, ge=1, le=10)

    default_currency: str | None = None
    timezone: str | None = Field(default=None, max_length=100)
    enforce_statutory_uniqueness: bool | None = None

    @field_validator(
        "name", "legal_entity_name", "code", "logo_url", "registered_address", "pf_establishment_code",
        "esi_employer_code", "professional_tax_registration", "labour_welfare_fund_registration",
        "contact_person", "employee_id_prefix", "timezone", mode="before",
    )
    @classmethod
    def _strings(cls, value: Any) -> Any:
        return _blank_to_none(value)

    @field_validator("logo_url", mode="after")
    @classmethod
    def _logo(cls, value: str | None) -> str | None:
        # Only web addresses: the logo is rendered in payslips and the company screen, so no javascript: or data: URLs.
        if value is not None and not re.match(r"^https?://[^\s]+$", value, re.IGNORECASE):
            raise ValueError("Company logo must be an http or https web address")
        return value

    @field_validator("code", mode="after")
    @classmethod
    def _code_upper(cls, value: str | None) -> str | None:
        return value.upper() if value else value

    @field_validator("pan", "tan", "gstin", mode="before")
    @classmethod
    def _ids(cls, value: Any) -> Any:
        return _upper(value)

    @field_validator("pan", mode="after")
    @classmethod
    def _pan(cls, value: str | None) -> str | None:
        if value is not None and not PAN_RE.match(value):
            raise ValueError("PAN must look like ABCDE1234F")
        return value

    @field_validator("tan", mode="after")
    @classmethod
    def _tan(cls, value: str | None) -> str | None:
        if value is not None and not TAN_RE.match(value):
            raise ValueError("TAN must look like ABCD12345E")
        return value

    @field_validator("gstin", mode="after")
    @classmethod
    def _gstin(cls, value: str | None) -> str | None:
        if value is not None and not GSTIN_RE.match(value):
            raise ValueError("GSTIN must be 15 characters, for example 29ABCDE1234F1Z5")
        return value

    @field_validator("work_locations", mode="before")
    @classmethod
    def _locations(cls, value: Any) -> Any:
        if value is None:
            return None
        if isinstance(value, str):  # allow a comma-separated string from simple clients
            value = value.split(",")
        names: list[str] = []
        for item in value:
            name = _blank_to_none(str(item)) if item is not None else None
            if name and name.lower() not in {existing.lower() for existing in names}:
                names.append(name[:100])
        return names

    @field_validator("payroll_frequency", mode="before")
    @classmethod
    def _frequency(cls, value: Any) -> Any:
        value = _blank_to_none(value)
        if value is None:
            return None
        if str(value).lower() not in PAYROLL_FREQUENCIES:
            raise ValueError(f"Payroll frequency must be one of: {', '.join(PAYROLL_FREQUENCIES)}")
        return str(value).lower()

    @field_validator("company_status", mode="before")
    @classmethod
    def _status(cls, value: Any) -> Any:
        value = _blank_to_none(value)
        if value is None:
            return None
        if str(value).lower() not in COMPANY_STATUSES:
            raise ValueError(f"Company status must be one of: {', '.join(COMPANY_STATUSES)}")
        return str(value).lower()

    @field_validator("default_currency", mode="before")
    @classmethod
    def _currency(cls, value: Any) -> Any:
        value = _blank_to_none(value)
        return value.upper() if isinstance(value, str) else value


class OrganizationCreate(OrganizationFields):
    @model_validator(mode="after")
    def _required(self):
        missing = []
        for name, label in REQUIRED_ON_REGISTER.items():
            value = getattr(self, name)
            if value is None or value == "" or value == []:
                missing.append(label)
        if missing:
            raise ValueError(f"Required: {', '.join(missing)}")
        return self


class OrganizationUpdate(OrganizationFields):
    @model_validator(mode="after")
    def _required_not_cleared(self):
        cleared = [label for name, label in REQUIRED_ON_REGISTER.items() if name in self.model_fields_set and getattr(self, name) in (None, "", [])]
        if cleared:
            raise ValueError(f"Cannot be empty: {', '.join(cleared)}")
        return self


class OrganizationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    company_id: str
    name: str
    legal_entity_name: str | None = None
    code: str
    logo_url: str | None = None
    registered_address: str | None = None
    work_locations: list[str] | None = None
    pan: str | None = None
    tan: str | None = None
    gstin: str | None = None
    pf_establishment_code: str | None = None
    esi_employer_code: str | None = None
    professional_tax_registration: str | None = None
    labour_welfare_fund_registration: str | None = None
    payroll_frequency: str = "monthly"
    payroll_cutoff_day: int | None = None
    salary_payment_day: int | None = None
    financial_year_start_month: int | None = None
    contact_person: str | None = None
    company_email: str | None = None
    company_status: str = "active"
    employee_id_prefix: str = "EMP-"
    employee_id_digits: int = 4
    default_currency: str = "INR"
    timezone: str = "UTC"
    enforce_statutory_uniqueness: bool = True
