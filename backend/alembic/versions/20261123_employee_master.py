"""employee master: personal, employment, statutory, bank, approval; CTC; statutory uniqueness setting

Revision ID: 20261123_employee_master
Revises: 20261122_leave_module
"""
from alembic import op
import sqlalchemy as sa

revision = "20261123_employee_master"
down_revision = "20261122_leave_module"
branch_labels = None
depends_on = None

EMPLOYEE_COLUMNS = [
    sa.Column("date_of_birth", sa.Date(), nullable=True),
    sa.Column("gender", sa.String(length=20), nullable=True),
    sa.Column("mobile_number", sa.String(length=10), nullable=True),
    sa.Column("permanent_address", sa.Text(), nullable=True),
    sa.Column("communication_address", sa.Text(), nullable=True),
    sa.Column("emergency_contact_name", sa.String(length=100), nullable=True),
    sa.Column("emergency_contact_relation", sa.String(length=50), nullable=True),
    sa.Column("emergency_contact_phone", sa.String(length=10), nullable=True),
    sa.Column("branch", sa.String(length=100), nullable=True),
    sa.Column("department", sa.String(length=100), nullable=True),
    sa.Column("designation", sa.String(length=100), nullable=True),
    sa.Column("employment_type", sa.String(length=30), nullable=True),
    sa.Column("reporting_manager_id", sa.Uuid(), nullable=True),
    sa.Column("work_location", sa.String(length=150), nullable=True),
    sa.Column("probation_months", sa.Integer(), nullable=True),
    sa.Column("confirmation_date", sa.Date(), nullable=True),
    sa.Column("notice_period_days", sa.Integer(), nullable=True),
    sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
    sa.Column("approved_by", sa.String(length=255), nullable=True),
    sa.Column("pan", sa.String(length=10), nullable=True),
    sa.Column("uan", sa.String(length=12), nullable=True),
    sa.Column("pf_number", sa.String(length=30), nullable=True),
    sa.Column("pf_applicable", sa.Boolean(), nullable=False, server_default=sa.true()),
    sa.Column("esi_ip_number", sa.String(length=10), nullable=True),
    sa.Column("esi_applicable", sa.Boolean(), nullable=False, server_default=sa.true()),
    sa.Column("bank_name", sa.String(length=100), nullable=True),
    sa.Column("bank_branch", sa.String(length=100), nullable=True),
    sa.Column("account_holder_name", sa.String(length=150), nullable=True),
    sa.Column("account_number", sa.String(length=18), nullable=True),
    sa.Column("ifsc_code", sa.String(length=11), nullable=True),
    sa.Column("bank_verified", sa.Boolean(), nullable=False, server_default=sa.false()),
]


def upgrade() -> None:
    for column in EMPLOYEE_COLUMNS:
        op.add_column("employees", column)
    # Existing employees were already on payroll, so they count as approved. New rows are set to pending by the application.
    op.add_column("employees", sa.Column("approval_status", sa.String(length=20), nullable=False, server_default="approved"))
    op.create_index("ix_employees_approval_status", "employees", ["approval_status"])

    op.add_column("employee_compensations", sa.Column("ctc_annual", sa.Numeric(19, 4), nullable=True))
    op.add_column("organizations", sa.Column("enforce_statutory_uniqueness", sa.Boolean(), nullable=False, server_default=sa.true()))


def downgrade() -> None:
    op.drop_column("organizations", "enforce_statutory_uniqueness")
    op.drop_column("employee_compensations", "ctc_annual")
    op.drop_index("ix_employees_approval_status", table_name="employees")
    op.drop_column("employees", "approval_status")
    for column in reversed(EMPLOYEE_COLUMNS):
        op.drop_column("employees", column.name)
