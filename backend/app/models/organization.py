from sqlalchemy import JSON, Boolean, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, AuditMixin


class Organization(AuditMixin, Base):
    __tablename__ = "organizations"

    # Auto-generated when the company is registered (CMP-0001, CMP-0002, ...). Never typed in.
    company_id: Mapped[str] = mapped_column(String(20), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    legal_entity_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Short unique code shown in the company switcher. Defaults to the company_id.
    code: Mapped[str] = mapped_column(String(50), unique=True, index=True)
    logo_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    registered_address: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Branch / work locations as a list of names.
    work_locations: Mapped[list | None] = mapped_column(JSON, nullable=True)

    # Statutory registrations
    pan: Mapped[str | None] = mapped_column(String(10), nullable=True)
    tan: Mapped[str | None] = mapped_column(String(10), nullable=True)
    gstin: Mapped[str | None] = mapped_column(String(15), nullable=True)
    pf_establishment_code: Mapped[str | None] = mapped_column(String(30), nullable=True)
    esi_employer_code: Mapped[str | None] = mapped_column(String(30), nullable=True)
    professional_tax_registration: Mapped[str | None] = mapped_column(String(50), nullable=True)
    labour_welfare_fund_registration: Mapped[str | None] = mapped_column(String(50), nullable=True)

    # Payroll calendar
    payroll_frequency: Mapped[str] = mapped_column(String(20), default="monthly", server_default="monthly")
    payroll_cutoff_day: Mapped[int | None] = mapped_column(Integer, nullable=True)
    salary_payment_day: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Month the financial year starts in (4 = April).
    financial_year_start_month: Mapped[int | None] = mapped_column(Integer, nullable=True, server_default="4")

    # Contacts and status
    contact_person: Mapped[str | None] = mapped_column(String(150), nullable=True)
    company_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    company_status: Mapped[str] = mapped_column(String(20), default="active", server_default="active")

    # Employee ID format. Each company numbers its own employees: prefix + zero-padded counter.
    employee_id_prefix: Mapped[str] = mapped_column(String(20), default="EMP-", server_default="EMP-")
    employee_id_digits: Mapped[int] = mapped_column(Integer, default=4, server_default="4")
    # Next counter value to hand out. Advanced under a row lock, so IDs are never reused, even after deletes.
    employee_id_next: Mapped[int] = mapped_column(Integer, default=1, server_default="1")

    default_currency: Mapped[str] = mapped_column(String(3), default="INR")
    timezone: Mapped[str] = mapped_column(String(100), default="UTC")
    # When on, PAN, UAN and ESI IP numbers must be unique within the company.
    enforce_statutory_uniqueness: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    # Company PF/ESI rates and salary-structure percentages. Missing keys use the standard values.
    statutory_settings: Mapped[dict | None] = mapped_column(JSON, nullable=True)
