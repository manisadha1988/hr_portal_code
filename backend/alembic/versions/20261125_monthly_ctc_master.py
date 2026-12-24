"""compensation master driven by monthly CTC; company statutory settings; PF/ESI opt-in by default

Revision ID: 20261125_monthly_ctc_master
Revises: 20261124_employee_setup
"""
from alembic import op
import sqlalchemy as sa

revision = "20261125_monthly_ctc_master"
down_revision = "20261124_employee_setup"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("employee_compensations", sa.Column("monthly_ctc", sa.Numeric(19, 4), nullable=True))
    op.add_column("employee_compensations", sa.Column("breakdown", sa.JSON(), nullable=True))
    # Existing revisions: monthly CTC is the stored gross plus employer contributions as entered, so it is
    # taken from the annual figure when present, otherwise from the fixed pay already stored.
    op.execute("UPDATE employee_compensations SET monthly_ctc = COALESCE(ctc_annual / 12, basic_salary + hra + allowances) WHERE monthly_ctc IS NULL")
    op.add_column("organizations", sa.Column("statutory_settings", sa.JSON(), nullable=True))
    # New profiles start with PF and ESI off. Existing profiles keep their current choice.
    op.alter_column("employees", "pf_applicable", server_default=sa.false())
    op.alter_column("employees", "esi_applicable", server_default=sa.false())


def downgrade() -> None:
    op.alter_column("employees", "esi_applicable", server_default=sa.true())
    op.alter_column("employees", "pf_applicable", server_default=sa.true())
    op.drop_column("organizations", "statutory_settings")
    op.drop_column("employee_compensations", "breakdown")
    op.drop_column("employee_compensations", "monthly_ctc")
