from uuid import UUID

from sqlalchemy import Boolean, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import AuditMixin, Base


class EmployeeMaster(AuditMixin, Base):
    """Company-specific choices for employee profiles: branch, department, designation and work location."""

    __tablename__ = "employee_masters"
    __table_args__ = (UniqueConstraint("organization_id", "kind", "name", name="uq_employee_master_name"),)

    organization_id: Mapped[UUID] = mapped_column(index=True)
    kind: Mapped[str] = mapped_column(String(20), index=True)
    name: Mapped[str] = mapped_column(String(100))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
