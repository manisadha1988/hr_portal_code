"""payroll workflow tables

Revision ID: 20261120_payroll_workflow
Revises: 20261120_initial
"""
from alembic import op
import sqlalchemy as sa

revision = "20261120_payroll_workflow"
down_revision = "20261120_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "payroll_inputs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=True),
        sa.Column("month", sa.Integer(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("input_type", sa.String(length=50), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="draft"),
        sa.Column("submitted_at", sa.Date(), nullable=True),
        sa.Column("approved_at", sa.Date(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_payroll_inputs_organization_id", "payroll_inputs", ["organization_id"])
    op.create_index("ix_payroll_inputs_employee_id", "payroll_inputs", ["employee_id"])
    op.create_index("ix_payroll_inputs_input_type", "payroll_inputs", ["input_type"])
    op.create_index("ix_payroll_inputs_status", "payroll_inputs", ["status"])

    op.create_table(
        "payroll_run_results",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("payroll_run_id", sa.Uuid(), nullable=False),
        sa.Column("month", sa.Integer(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("calendar_days", sa.Numeric(9, 2), nullable=False),
        sa.Column("payable_days", sa.Numeric(9, 2), nullable=False),
        sa.Column("lop_days", sa.Numeric(9, 2), nullable=False),
        sa.Column("basic_salary", sa.Numeric(19, 4), nullable=False),
        sa.Column("gross_salary", sa.Numeric(19, 4), nullable=False),
        sa.Column("employee_pf", sa.Numeric(19, 4), nullable=False),
        sa.Column("employee_esi", sa.Numeric(19, 4), nullable=False),
        sa.Column("professional_tax", sa.Numeric(19, 4), nullable=False),
        sa.Column("tds", sa.Numeric(19, 4), nullable=False),
        sa.Column("other_deductions", sa.Numeric(19, 4), nullable=False),
        sa.Column("net_salary", sa.Numeric(19, 4), nullable=False),
        sa.Column("employer_contributions", sa.Numeric(19, 4), nullable=False),
        sa.Column("employer_cost", sa.Numeric(19, 4), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )

    op.create_table(
        "payroll_exceptions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("payroll_run_id", sa.Uuid(), nullable=True),
        sa.Column("employee_id", sa.Uuid(), nullable=True),
        sa.Column("code", sa.String(length=100), nullable=False),
        sa.Column("severity", sa.String(length=20), nullable=False),
        sa.Column("message", sa.String(length=500), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )

    op.create_table(
        "payslip_templates",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("layout", sa.JSON(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )


def downgrade() -> None:
    op.drop_table("payslip_templates")
    op.drop_table("payroll_exceptions")
    op.drop_table("payroll_run_results")
    op.drop_index("ix_payroll_inputs_status", table_name="payroll_inputs")
    op.drop_index("ix_payroll_inputs_input_type", table_name="payroll_inputs")
    op.drop_index("ix_payroll_inputs_employee_id", table_name="payroll_inputs")
    op.drop_index("ix_payroll_inputs_organization_id", table_name="payroll_inputs")
    op.drop_table("payroll_inputs")
