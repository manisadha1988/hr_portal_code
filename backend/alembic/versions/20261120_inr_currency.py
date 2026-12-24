"""default currency INR

Revision ID: 20261120_inr_currency
Revises: 20261120_payroll_workflow
"""
from alembic import op

revision = "20261120_inr_currency"
down_revision = "20261120_payroll_workflow"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("organizations", "default_currency", server_default="INR")
    op.alter_column("payroll_periods", "currency", server_default="INR")
    op.execute("UPDATE organizations SET default_currency = 'INR' WHERE default_currency = 'USD'")
    op.execute("UPDATE payroll_periods SET currency = 'INR' WHERE currency = 'USD'")


def downgrade() -> None:
    op.alter_column("payroll_periods", "currency", server_default="USD")
    op.alter_column("organizations", "default_currency", server_default="USD")
