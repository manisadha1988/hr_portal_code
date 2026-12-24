"""leave module: leave types, leave requests, holidays

Revision ID: 20261122_leave_module
Revises: 20261121_payslip_components
"""
from alembic import op
import sqlalchemy as sa

revision = "20261122_leave_module"
down_revision = "20261121_payslip_components"
branch_labels = None
depends_on = None


def _audit() -> list:
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
    ]


def upgrade() -> None:
    op.create_table(
        "leave_types",
        *_audit(),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(length=20), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("is_paid", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("annual_quota", sa.Numeric(6, 1), nullable=False, server_default="0"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("organization_id", "code", name="uq_leave_type_code"),
    )
    op.create_index("ix_leave_types_organization_id", "leave_types", ["organization_id"])

    op.create_table(
        "leave_requests",
        *_audit(),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("leave_type_id", sa.Uuid(), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("half_day", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("day_count", sa.Numeric(5, 1), nullable=False),
        sa.Column("reason", sa.String(length=500), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="pending"),
        sa.Column("requested_by", sa.String(length=255), nullable=True),
        sa.Column("decided_by", sa.String(length=255), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_note", sa.String(length=500), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    for column in ("organization_id", "employee_id", "leave_type_id", "start_date", "end_date", "status"):
        op.create_index(f"ix_leave_requests_{column}", "leave_requests", [column])

    op.create_table(
        "holidays",
        *_audit(),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("holiday_date", sa.Date(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("organization_id", "holiday_date", name="uq_holiday_date"),
    )
    op.create_index("ix_holidays_organization_id", "holidays", ["organization_id"])


def downgrade() -> None:
    op.drop_table("holidays")
    for column in ("status", "end_date", "start_date", "leave_type_id", "employee_id", "organization_id"):
        op.drop_index(f"ix_leave_requests_{column}", table_name="leave_requests")
    op.drop_table("leave_requests")
    op.drop_index("ix_leave_types_organization_id", table_name="leave_types")
    op.drop_table("leave_types")
