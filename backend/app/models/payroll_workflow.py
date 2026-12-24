from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import JSON, Date, Integer, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import AuditMixin, Base


class PayrollInput(AuditMixin, Base):
    __tablename__ = "payroll_inputs"

    organization_id: Mapped[UUID] = mapped_column(index=True)
    employee_id: Mapped[UUID | None] = mapped_column(nullable=True, index=True)
    month: Mapped[int] = mapped_column(Integer)
    year: Mapped[int] = mapped_column(Integer)
    input_type: Mapped[str] = mapped_column(String(50), index=True)
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(30), default="draft", index=True)
    submitted_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    approved_at: Mapped[date | None] = mapped_column(Date, nullable=True)

    __table_args__ = {"extend_existing": True}


class PayrollRunResult(AuditMixin, Base):
    __tablename__ = "payroll_run_results"

    organization_id: Mapped[UUID] = mapped_column(index=True)
    employee_id: Mapped[UUID] = mapped_column(index=True)
    payroll_run_id: Mapped[UUID] = mapped_column(index=True)
    month: Mapped[int] = mapped_column(Integer)
    year: Mapped[int] = mapped_column(Integer)
    calendar_days: Mapped[Decimal] = mapped_column(Numeric(9, 2), default=Decimal("0"))
    payable_days: Mapped[Decimal] = mapped_column(Numeric(9, 2), default=Decimal("0"))
    lop_days: Mapped[Decimal] = mapped_column(Numeric(9, 2), default=Decimal("0"))
    basic_salary: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    gross_salary: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    employee_pf: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    employee_esi: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    professional_tax: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    tds: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    other_deductions: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    net_salary: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    employer_contributions: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    employer_cost: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    components: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    __table_args__ = {"extend_existing": True}


class PayrollException(AuditMixin, Base):
    __tablename__ = "payroll_exceptions"

    organization_id: Mapped[UUID] = mapped_column(index=True)
    payroll_run_id: Mapped[UUID | None] = mapped_column(nullable=True, index=True)
    employee_id: Mapped[UUID | None] = mapped_column(nullable=True, index=True)
    code: Mapped[str] = mapped_column(String(100), index=True)
    severity: Mapped[str] = mapped_column(String(20), default="warning")
    message: Mapped[str] = mapped_column(String(500))
    status: Mapped[str] = mapped_column(String(30), default="open", index=True)

    __table_args__ = {"extend_existing": True}


class PayslipTemplate(AuditMixin, Base):
    __tablename__ = "payslip_templates"

    organization_id: Mapped[UUID] = mapped_column(index=True)
    name: Mapped[str] = mapped_column(String(255))
    is_default: Mapped[bool] = mapped_column(default=False)
    layout: Mapped[dict] = mapped_column(JSON, default=dict)

    __table_args__ = {"extend_existing": True}
