from datetime import date
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class PayrollPeriodCreate(BaseModel):
    organization_id: UUID
    period_start: date
    period_end: date
    payment_date: date
    currency: str = "INR"
    idempotency_key: str


class PayrollPeriodResponse(PayrollPeriodCreate):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    status: str


class PayrollInputCreate(BaseModel):
    organization_id: UUID
    employee_id: UUID | None = None
    payroll_month: int
    payroll_year: int
    input_type: str
    amount: Decimal = Decimal("0")
    days: Decimal = Decimal("0")
    remarks: str | None = None


class PayrollInputResponse(PayrollInputCreate):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    status: str


class PayrollInitiate(BaseModel):
    organization_id: UUID
    month: int
    year: int
    frequency: str = "Monthly"
    processing_type: str = "Regular"
    cut_off_date: date


class PayslipTemplateCreate(BaseModel):
    organization_id: UUID
    name: str
    layout: str = "A4"
    config_json: str = "{}"


class PayslipTemplateResponse(PayslipTemplateCreate):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
