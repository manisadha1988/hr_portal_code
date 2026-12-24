from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.services.payslip_pdf import PAYSLIP_FIELDS

InputType = Literal[
    "new_joiners", "employee_exits", "attendance", "lop", "overtime", "incentives",
    "bonus", "arrears", "salary_advance", "loan_recovery", "other_deductions", "tds", "bank_changes",
]

# input_type -> {payload field: (kind, required)}. kind is one of: amount, days, date, text.
_AMOUNT_TYPES = ("overtime", "incentives", "bonus", "arrears", "salary_advance", "loan_recovery", "other_deductions", "tds")
INPUT_FIELD_RULES: dict[str, dict[str, tuple[str, bool]]] = {
    "new_joiners": {"joining_date": ("date", True)},
    "employee_exits": {"last_working_date": ("date", True)},
    "attendance": {
        "working_days": ("days", True),
        "paid_holidays": ("days", False),
        "weekly_offs": ("days", False),
    },
    "lop": {"lop_days": ("days", True)},
    "bank_changes": {
        "account_holder": ("text", True),
        "bank_name": ("text", True),
        "account_number": ("text", True),
        "ifsc": ("text", True),
    },
    **{code: {"amount": ("amount", True)} for code in _AMOUNT_TYPES},
}

# Only attendance may be entered once for the whole company; every other input is per employee.
COMPANY_WIDE_TYPES = frozenset({"attendance"})


def normalize_payload(input_type: str, payload: dict[str, Any]) -> dict[str, str]:
    rules = INPUT_FIELD_RULES[input_type]
    unknown = set(payload) - set(rules)
    if unknown:
        raise ValueError(f"Unknown field(s) for {input_type}: {', '.join(sorted(unknown))}")

    normalized: dict[str, str] = {}
    for field, (kind, required) in rules.items():
        raw = payload.get(field)
        if raw is None or (isinstance(raw, str) and not raw.strip()):
            if required:
                raise ValueError(f"{field} is required for {input_type}")
            continue
        if kind == "date":
            try:
                normalized[field] = date.fromisoformat(str(raw).strip()).isoformat()
            except ValueError as exc:
                raise ValueError(f"{field} must be a date in YYYY-MM-DD format") from exc
        elif kind == "text":
            normalized[field] = str(raw).strip()[:100]
        else:
            try:
                value = Decimal(str(raw))
            except InvalidOperation as exc:
                raise ValueError(f"{field} must be a number") from exc
            if not value.is_finite() or value < 0:
                raise ValueError(f"{field} must be zero or a positive number")
            if kind == "days" and value > 31:
                raise ValueError(f"{field} cannot exceed 31 days")
            normalized[field] = str(value)
    return normalized


class PayrollInputCreate(BaseModel):
    organization_id: UUID
    employee_id: UUID | None = None
    month: int = Field(ge=1, le=12)
    year: int = Field(ge=2000, le=2100)
    input_type: InputType
    payload: dict = Field(default_factory=dict)

    @model_validator(mode="after")
    def _check_payload(self):
        if self.employee_id is None and self.input_type not in COMPANY_WIDE_TYPES:
            raise ValueError(f"{self.input_type} must be entered for a specific employee")
        self.payload = normalize_payload(self.input_type, self.payload)
        return self


class PayrollInputBulkCreate(BaseModel):
    inputs: list[PayrollInputCreate] = Field(min_length=1, max_length=5000)


class PayrollInputResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    organization_id: UUID
    employee_id: UUID | None
    month: int
    year: int
    input_type: str
    payload: dict
    status: str


class PayslipLayout(BaseModel):
    """Layout sent with a download, so the PDF always matches what is on screen."""
    visible_fields: list[str] = Field(default_factory=lambda: list(PAYSLIP_FIELDS))
    logo: str = ""


class CompensationCreate(BaseModel):
    """Monthly CTC is the master figure. Basic, HRA and special allowance are derived from it using the company's rates."""
    organization_id: UUID
    employee_id: UUID
    effective_from: date
    monthly_ctc: Decimal = Field(gt=0)


class CompensationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    organization_id: UUID
    employee_id: UUID
    effective_from: date
    monthly_ctc: Decimal | None = None
    basic_salary: Decimal
    hra: Decimal
    allowances: Decimal
    ctc_annual: Decimal | None = None
    breakdown: dict | None = None


class PayrollResultOverride(BaseModel):
    """Manual corrections to a calculated row. Only the fields provided are changed."""
    payable_days: Decimal | None = Field(default=None, ge=0, le=31)
    lop_days: Decimal | None = Field(default=None, ge=0, le=31)
    basic_salary: Decimal | None = Field(default=None, ge=0)
    gross_salary: Decimal | None = Field(default=None, ge=0)
    employee_pf: Decimal | None = Field(default=None, ge=0)
    employee_esi: Decimal | None = Field(default=None, ge=0)
    professional_tax: Decimal | None = Field(default=None, ge=0)
    tds: Decimal | None = Field(default=None, ge=0)
    other_deductions: Decimal | None = Field(default=None, ge=0)


class PayslipTemplateCreate(BaseModel):
    organization_id: UUID
    name: str
    is_default: bool = False
    layout: dict = Field(default_factory=dict)


class PayslipTemplateResponse(PayslipTemplateCreate):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class PayrollRunCreate(BaseModel):
    organization_id: UUID
    month: int = Field(ge=1, le=12)
    year: int = Field(ge=2000, le=2100)
    frequency: Literal["monthly", "fortnightly", "weekly"] = "monthly"
    processing_type: Literal["regular", "supplementary", "retroactive", "reversal"] = "regular"
    idempotency_key: str


class PayrollRunResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    organization_id: UUID
    month: int
    year: int
    frequency: str
    processing_type: str
    status: str


class CompensationPreview(BaseModel):
    organization_id: UUID
    monthly_ctc: Decimal = Field(gt=0)
    pf_applicable: bool = False
    esi_applicable: bool = False


class StatutorySettingsUpdate(BaseModel):
    """Company PF/ESI rates and the salary structure split. Percentages are 0 to 100; ceilings are monthly amounts."""
    basic_percent: Decimal | None = Field(default=None, ge=1, le=100)
    hra_percent: Decimal | None = Field(default=None, ge=0, le=100)
    pf_wage_ceiling: Decimal | None = Field(default=None, ge=0)
    employee_pf_percent: Decimal | None = Field(default=None, ge=0, le=100)
    employer_epf_percent: Decimal | None = Field(default=None, ge=0, le=100)
    employer_eps_percent: Decimal | None = Field(default=None, ge=0, le=100)
    edli_percent: Decimal | None = Field(default=None, ge=0, le=100)
    esi_wage_ceiling: Decimal | None = Field(default=None, ge=0)
    employee_esi_percent: Decimal | None = Field(default=None, ge=0, le=100)
    employer_esi_percent: Decimal | None = Field(default=None, ge=0, le=100)
