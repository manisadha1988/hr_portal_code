from datetime import date
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.services.leave_calc import validate_range


class LeaveTypeCreate(BaseModel):
    organization_id: UUID
    code: str = Field(min_length=1, max_length=20, pattern=r"^[A-Za-z0-9_-]+$")
    name: str = Field(min_length=1, max_length=100)
    is_paid: bool = True
    annual_quota: Decimal = Field(default=Decimal("0"), ge=0, le=366)

    @field_validator("code")
    @classmethod
    def _upper(cls, value: str) -> str:
        return value.strip().upper()


class LeaveTypeUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    is_paid: bool | None = None
    annual_quota: Decimal | None = Field(default=None, ge=0, le=366)
    is_active: bool | None = None


class HolidayCreate(BaseModel):
    organization_id: UUID
    holiday_date: date
    name: str = Field(min_length=1, max_length=120)


class LeaveRequestCreate(BaseModel):
    organization_id: UUID
    employee_id: UUID
    leave_type_id: UUID
    start_date: date
    end_date: date
    half_day: bool = False
    reason: str | None = Field(default=None, max_length=500)
    requested_by: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def _check_range(self):
        validate_range(self.start_date, self.end_date, self.half_day)
        return self


class LeaveDecision(BaseModel):
    decided_by: str = Field(min_length=1, max_length=255)
    note: str | None = Field(default=None, max_length=500)


class LeaveReject(LeaveDecision):
    note: str = Field(min_length=1, max_length=500)
