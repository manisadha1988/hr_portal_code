"""employee compensation master

Revision ID: 20261120_employee_compensation
Revises: 20261120_inr_currency
"""
from alembic import op
import sqlalchemy as sa

revision = "20261120_employee_compensation"
down_revision = "20261120_inr_currency"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "employee_compensations",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("effective_from", sa.Date(), nullable=False),
        sa.Column("basic_salary", sa.Numeric(19, 4), nullable=False, server_default="0"),
        sa.Column("hra", sa.Numeric(19, 4), nullable=False, server_default="0"),
        sa.Column("allowances", sa.Numeric(19, 4), nullable=False, server_default="0"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("employee_id", "effective_from", name="uq_employee_compensation_effective"),
    )
    op.create_index("ix_employee_compensations_organization_id", "employee_compensations", ["organization_id"])
    op.create_index("ix_employee_compensations_employee_id", "employee_compensations", ["employee_id"])


def downgrade() -> None:
    op.drop_index("ix_employee_compensations_employee_id", table_name="employee_compensations")
    op.drop_index("ix_employee_compensations_organization_id", table_name="employee_compensations")
    op.drop_table("employee_compensations")
