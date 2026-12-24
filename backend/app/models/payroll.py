from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import String, Date, Numeric
from sqlalchemy.orm import Mapped, mapped_column
from app.db.base import Base, AuditMixin


class PayrollPeriod(AuditMixin, Base):
    __tablename__ = "payroll_periods"

    organization_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    period_start: Mapped[date] = mapped_column(Date)
    period_end: Mapped[date] = mapped_column(Date)
    payment_date: Mapped[date] = mapped_column(Date)
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    status: Mapped[str] = mapped_column(String(30), default="draft", index=True)
    idempotency_key: Mapped[str] = mapped_column(String(255), unique=True)


class PayrollRun(AuditMixin, Base):
    __tablename__ = "payroll_runs"

    period_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    run_number: Mapped[int] = mapped_column(nullable=False)
    run_type: Mapped[str] = mapped_column(String(30), default="regular")
    status: Mapped[str] = mapped_column(String(30), default="draft", index=True)
    idempotency_key: Mapped[str] = mapped_column(String(255), unique=True)


class SalaryStructure(AuditMixin, Base):
    __tablename__ = "salary_structures"

    organization_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    frequency: Mapped[str] = mapped_column(String(30), default="Monthly")
    rounding_mode: Mapped[str] = mapped_column(String(30), default="HALF_UP")
    currency: Mapped[str] = mapped_column(String(3), default="INR")


class SalaryComponent(AuditMixin, Base):
    __tablename__ = "salary_components"

    organization_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    structure_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    code: Mapped[str] = mapped_column(String(50), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    category: Mapped[str] = mapped_column(String(30), nullable=False)
    calculation_type: Mapped[str] = mapped_column(String(30), default="fixed")
    taxable: Mapped[bool] = mapped_column(nullable=False, default=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False, default=Decimal("0"))


class EmployeeSalary(AuditMixin, Base):
    __tablename__ = "employee_salaries"

    organization_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    employee_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    structure_id: Mapped[UUID | None] = mapped_column(nullable=True, index=True)
    base_salary: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    effective_date: Mapped[date] = mapped_column(Date, nullable=False)


class PayrollInput(AuditMixin, Base):
    __tablename__ = "legacy_payroll_inputs"

    organization_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    employee_id: Mapped[UUID | None] = mapped_column(nullable=True, index=True)
    payroll_month: Mapped[int] = mapped_column(nullable=False)
    payroll_year: Mapped[int] = mapped_column(nullable=False)
    input_type: Mapped[str] = mapped_column(String(50), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False, default=Decimal("0"))
    days: Mapped[Decimal] = mapped_column(Numeric(9, 4), nullable=False, default=Decimal("0"))
    status: Mapped[str] = mapped_column(String(30), default="draft", index=True)
    remarks: Mapped[str | None] = mapped_column(String(500), nullable=True)


class PayrollResult(AuditMixin, Base):
    __tablename__ = "payroll_results"

    organization_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    run_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    employee_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    calendar_days: Mapped[Decimal] = mapped_column(Numeric(9, 4), default=Decimal("0"))
    payable_days: Mapped[Decimal] = mapped_column(Numeric(9, 4), default=Decimal("0"))
    lop_days: Mapped[Decimal] = mapped_column(Numeric(9, 4), default=Decimal("0"))
    basic_salary: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    gross_earnings: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    employee_pf: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    employer_pf: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    eps: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    edli: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    employee_esi: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    employer_esi: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    professional_tax: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    lwf: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    tds: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    other_deductions: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    net_salary: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    employer_cost: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    exception_messages: Mapped[str | None] = mapped_column(String(2000), nullable=True)


class PayslipTemplate(AuditMixin, Base):
    __tablename__ = "legacy_payslip_templates"

    organization_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    layout: Mapped[str] = mapped_column(String(20), default="A4")
    config_json: Mapped[str] = mapped_column(String(10000), default="{}")


class PayrollLine(AuditMixin, Base):
    __tablename__ = "payroll_lines"

    run_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    employee_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    component_code: Mapped[str] = mapped_column(String(50))
    amount: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
