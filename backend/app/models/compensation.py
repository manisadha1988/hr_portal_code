from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import JSON, Date, Numeric, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import AuditMixin, Base


class EmployeeCompensation(AuditMixin, Base):
    """Permanent, effective-dated compensation master. A change is a new row, never an update."""

    __tablename__ = "employee_compensations"
    __table_args__ = (UniqueConstraint("employee_id", "effective_from", name="uq_employee_compensation_effective"),)

    organization_id: Mapped[UUID] = mapped_column(index=True)
    employee_id: Mapped[UUID] = mapped_column(index=True)
    effective_from: Mapped[date] = mapped_column(Date)
    basic_salary: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    hra: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    allowances: Mapped[Decimal] = mapped_column(Numeric(19, 4), default=Decimal("0"))
    ctc_annual: Mapped[Decimal | None] = mapped_column(Numeric(19, 4), nullable=True)
    # Monthly CTC is the master figure. Basic, HRA and special allowance are derived from it when the revision is saved.
    monthly_ctc: Mapped[Decimal | None] = mapped_column(Numeric(19, 4), nullable=True)
    breakdown: Mapped[dict | None] = mapped_column(JSON, nullable=True)
