from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import Boolean, Date, DateTime, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import AuditMixin, Base


class LeaveType(AuditMixin, Base):
    __tablename__ = "leave_types"
    __table_args__ = (UniqueConstraint("organization_id", "code", name="uq_leave_type_code"),)

    organization_id: Mapped[UUID] = mapped_column(index=True)
    code: Mapped[str] = mapped_column(String(20))
    name: Mapped[str] = mapped_column(String(100))
    is_paid: Mapped[bool] = mapped_column(Boolean, default=True)
    annual_quota: Mapped[Decimal] = mapped_column(Numeric(6, 1), default=Decimal("0"))  # 0 = no quota
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class LeaveRequest(AuditMixin, Base):
    __tablename__ = "leave_requests"

    organization_id: Mapped[UUID] = mapped_column(index=True)
    employee_id: Mapped[UUID] = mapped_column(index=True)
    leave_type_id: Mapped[UUID] = mapped_column(index=True)
    start_date: Mapped[date] = mapped_column(Date, index=True)
    end_date: Mapped[date] = mapped_column(Date, index=True)
    half_day: Mapped[bool] = mapped_column(Boolean, default=False)
    day_count: Mapped[Decimal] = mapped_column(Numeric(5, 1))
    reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    requested_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    decided_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    decision_note: Mapped[str | None] = mapped_column(String(500), nullable=True)


class Holiday(AuditMixin, Base):
    __tablename__ = "holidays"
    __table_args__ = (UniqueConstraint("organization_id", "holiday_date", name="uq_holiday_date"),)

    organization_id: Mapped[UUID] = mapped_column(index=True)
    holiday_date: Mapped[date] = mapped_column(Date)
    name: Mapped[str] = mapped_column(String(120))
