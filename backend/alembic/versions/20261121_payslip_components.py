"""payroll result component breakdown for payslips

Revision ID: 20261121_payslip_components
Revises: 20261120_employee_compensation
"""
from alembic import op
import sqlalchemy as sa

revision = "20261121_payslip_components"
down_revision = "20261120_employee_compensation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("payroll_run_results", sa.Column("components", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("payroll_run_results", "components")
