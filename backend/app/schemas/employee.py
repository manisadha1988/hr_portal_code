import re
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

Gender = Literal["Male", "Female", "Other"]
EmploymentType = Literal["Permanent", "Contract", "Intern", "Consultant", "Temporary"]
EmployeeStatus = Literal["active", "on_probation", "on_notice", "inactive", "exited"]

GENDERS: tuple[str, ...] = ("Male", "Female", "Other")
EMPLOYMENT_TYPES: tuple[str, ...] = ("Permanent", "Contract", "Intern", "Consultant", "Temporary")
EMPLOYEE_STATUSES: tuple[str, ...] = ("active", "on_probation", "on_notice", "inactive", "exited")

# Fields HR must complete to create a profile. Everything else can be filled in later.
REQUIRED_ON_CREATE: tuple[str, ...] = (
    "first_name", "last_name", "email", "hire_date", "date_of_birth", "gender",
    "mobile_number", "branch", "department", "designation", "employment_type", "work_location",
)
REQUIRED_LABELS: dict[str, str] = {
    "first_name": "First name", "last_name": "Last name", "email": "Email ID",
    "hire_date": "Date of joining", "date_of_birth": "Date of birth", "gender": "Gender", "mobile_number": "Mobile number",
    "branch": "Branch", "department": "Department", "designation": "Designation", "employment_type": "Employment type",
    "work_location": "Work location",
}

PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
IFSC_RE = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")

STRING_FIELDS = (
    "first_name", "last_name", "permanent_address", "communication_address",
    "emergency_contact_name", "emergency_contact_relation", "branch", "department", "designation",
    "work_location", "pf_number", "bank_name", "bank_branch", "account_holder_name", "account_number",
    "ifsc_code", "pan", "uan", "esi_ip_number", "mobile_number", "emergency_contact_phone",
)


def _blank_to_none(value: Any) -> Any:
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


def _digits(value: str, label: str, length: int | tuple[int, int]) -> str:
    compact = re.sub(r"[\s\-]", "", value)
    low, high = (length, length) if isinstance(length, int) else length
    if not compact.isdigit() or not (low <= len(compact) <= high):
        expected = f"{low}" if low == high else f"{low} to {high}"
        raise ValueError(f"{label} must be {expected} digits")
    return compact


def _choice(value: Any, options: tuple[str, ...], label: str) -> Any:
    if value is None:
        return None
    for option in options:
        if str(value).strip().lower() == option.lower():
            return option
    raise ValueError(f"{label} must be one of: {', '.join(options)}")


class SalaryInput(BaseModel):
    """Salary entered on the profile. Only the monthly CTC is typed; the components are derived from it."""
    effective_from: date | None = None
    monthly_ctc: Decimal = Field(gt=0)

    @field_validator("monthly_ctc", mode="before")
    @classmethod
    def _amount(cls, value: Any) -> Any:
        if isinstance(value, str):
            value = value.replace(",", "").strip()
            return value or None
        return value


class EmployeeFields(BaseModel):
    """Every employee master field. Create and update share these rules."""
    first_name: str | None = Field(default=None, max_length=100)
    last_name: str | None = Field(default=None, max_length=100)
    email: EmailStr | None = None
    hire_date: date | None = None

    date_of_birth: date | None = None
    gender: Gender | None = None
    mobile_number: str | None = None
    permanent_address: str | None = Field(default=None, max_length=1000)
    communication_address: str | None = Field(default=None, max_length=1000)
    emergency_contact_name: str | None = Field(default=None, max_length=100)
    emergency_contact_relation: str | None = Field(default=None, max_length=50)
    emergency_contact_phone: str | None = None

    branch: str | None = Field(default=None, max_length=100)
    department: str | None = Field(default=None, max_length=100)
    designation: str | None = Field(default=None, max_length=100)
    employment_type: EmploymentType | None = None
    reporting_manager_id: UUID | None = None
    work_location: str | None = Field(default=None, max_length=150)
    probation_months: int | None = Field(default=None, ge=0, le=24)
    confirmation_date: date | None = None
    notice_period_days: int | None = Field(default=None, ge=0, le=365)
    status: EmployeeStatus | None = None

    pan: str | None = None
    uan: str | None = None
    pf_number: str | None = Field(default=None, max_length=30)
    pf_applicable: bool | None = None
    esi_ip_number: str | None = None
    esi_applicable: bool | None = None

    bank_name: str | None = Field(default=None, max_length=100)
    bank_branch: str | None = Field(default=None, max_length=100)
    account_holder_name: str | None = Field(default=None, max_length=150)
    account_number: str | None = None
    ifsc_code: str | None = None
    bank_verified: bool | None = None

    salary: SalaryInput | None = None

    @field_validator(*STRING_FIELDS, mode="before")
    @classmethod
    def _strings(cls, value: Any) -> Any:
        return _blank_to_none(value)

    @field_validator("gender", mode="before")
    @classmethod
    def _gender(cls, value: Any) -> Any:
        return _choice(_blank_to_none(value), GENDERS, "Gender")

    @field_validator("employment_type", mode="before")
    @classmethod
    def _employment_type(cls, value: Any) -> Any:
        return _choice(_blank_to_none(value), EMPLOYMENT_TYPES, "Employment type")

    @field_validator("status", mode="before")
    @classmethod
    def _status(cls, value: Any) -> Any:
        value = _blank_to_none(value)
        return _choice(value.lower() if isinstance(value, str) else value, EMPLOYEE_STATUSES, "Status")

    @field_validator("mobile_number", "emergency_contact_phone", mode="before")
    @classmethod
    def _phone(cls, value: Any) -> Any:
        value = _blank_to_none(value)
        if value is None:
            return None
        compact = re.sub(r"[\s\-]", "", str(value))
        if compact.startswith("+91"):
            compact = compact[3:]
        return _digits(compact, "Mobile number", 10)

    @field_validator("uan", mode="before")
    @classmethod
    def _uan(cls, value: Any) -> Any:
        value = _blank_to_none(value)
        return _digits(str(value), "UAN", 12) if value is not None else None

    @field_validator("esi_ip_number", mode="before")
    @classmethod
    def _esi(cls, value: Any) -> Any:
        value = _blank_to_none(value)
        return _digits(str(value), "ESI IP number", 10) if value is not None else None

    @field_validator("account_number", mode="before")
    @classmethod
    def _account(cls, value: Any) -> Any:
        value = _blank_to_none(value)
        return _digits(str(value), "Account number", (6, 18)) if value is not None else None

    @field_validator("pan", mode="before")
    @classmethod
    def _pan(cls, value: Any) -> Any:
        value = _blank_to_none(value)
        if value is None:
            return None
        value = str(value).upper().replace(" ", "")
        if not PAN_RE.match(value):
            raise ValueError("PAN must look like ABCDE1234F")
        return value

    @field_validator("ifsc_code", mode="before")
    @classmethod
    def _ifsc(cls, value: Any) -> Any:
        value = _blank_to_none(value)
        if value is None:
            return None
        value = str(value).upper().replace(" ", "")
        if not IFSC_RE.match(value):
            raise ValueError("IFSC must look like SBIN0001234")
        return value

    @model_validator(mode="after")
    def _dates_are_consistent(self):
        if self.date_of_birth and self.hire_date:
            if (self.hire_date - self.date_of_birth).days < 18 * 365.25:
                raise ValueError("Employee must be at least 18 years old on the date of joining")
        if self.confirmation_date and self.hire_date and self.confirmation_date < self.hire_date:
            raise ValueError("Confirmation date cannot be before the date of joining")
        return self


class EmployeeCreate(EmployeeFields):
    organization_id: UUID

    @model_validator(mode="after")
    def _required(self):
        missing = [REQUIRED_LABELS[name] for name in REQUIRED_ON_CREATE if getattr(self, name) in (None, "")]
        if missing:
            raise ValueError(f"Required: {', '.join(missing)}")
        return self


class EmployeeUpdate(EmployeeFields):
    @model_validator(mode="after")
    def _required_not_cleared(self):
        cleared = [REQUIRED_LABELS[name] for name in REQUIRED_ON_CREATE if name in self.model_fields_set and getattr(self, name) is None]
        if cleared:
            raise ValueError(f"Cannot be empty: {', '.join(cleared)}")
        return self


class EmployeeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    organization_id: UUID
    employee_number: str
    first_name: str
    last_name: str
    email: str
    hire_date: date
    status: str = "active"
    approval_status: str = "approved"
    approved_at: datetime | None = None
    approved_by: str | None = None
    date_of_birth: date | None = None
    gender: str | None = None
    mobile_number: str | None = None
    permanent_address: str | None = None
    communication_address: str | None = None
    emergency_contact_name: str | None = None
    emergency_contact_relation: str | None = None
    emergency_contact_phone: str | None = None
    branch: str | None = None
    department: str | None = None
    designation: str | None = None
    employment_type: str | None = None
    reporting_manager_id: UUID | None = None
    work_location: str | None = None
    probation_months: int | None = None
    confirmation_date: date | None = None
    notice_period_days: int | None = None
    pan: str | None = None
    uan: str | None = None
    pf_number: str | None = None
    pf_applicable: bool = True
    esi_ip_number: str | None = None
    esi_applicable: bool = True
    bank_name: str | None = None
    bank_branch: str | None = None
    account_holder_name: str | None = None
    account_number: str | None = None
    ifsc_code: str | None = None
    bank_verified: bool = False


class EmployeeBulkCreate(BaseModel):
    organization_id: UUID
    employees: list[EmployeeCreate]


class SalaryRevisionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    effective_from: date
    monthly_ctc: Decimal | None = None
    basic_salary: Decimal
    hra: Decimal
    allowances: Decimal
    ctc_annual: Decimal | None = None
    breakdown: dict | None = None


class EmployeeDetailResponse(EmployeeResponse):
    salary: SalaryRevisionResponse | None = None
    checklist: list[dict] = Field(default_factory=list)
    ready_to_approve: bool = False


class EmployeeApprove(BaseModel):
    approved_by: str | None = Field(default=None, max_length=255)
