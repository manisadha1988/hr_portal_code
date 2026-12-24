"""company registration fields, auto company IDs, per-company employee IDs

Revision ID: 20261126_company_registration
Revises: 20261125_monthly_ctc_master
"""
from alembic import op
import sqlalchemy as sa

revision = "20261126_company_registration"
down_revision = "20261125_monthly_ctc_master"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("company_id", sa.String(length=20), nullable=True))
    op.add_column("organizations", sa.Column("legal_entity_name", sa.String(length=255), nullable=True))
    op.add_column("organizations", sa.Column("logo_url", sa.Text(), nullable=True))
    op.add_column("organizations", sa.Column("registered_address", sa.Text(), nullable=True))
    op.add_column("organizations", sa.Column("work_locations", sa.JSON(), nullable=True))
    op.add_column("organizations", sa.Column("pan", sa.String(length=10), nullable=True))
    op.add_column("organizations", sa.Column("tan", sa.String(length=10), nullable=True))
    op.add_column("organizations", sa.Column("gstin", sa.String(length=15), nullable=True))
    op.add_column("organizations", sa.Column("pf_establishment_code", sa.String(length=30), nullable=True))
    op.add_column("organizations", sa.Column("esi_employer_code", sa.String(length=30), nullable=True))
    op.add_column("organizations", sa.Column("professional_tax_registration", sa.String(length=50), nullable=True))
    op.add_column("organizations", sa.Column("labour_welfare_fund_registration", sa.String(length=50), nullable=True))
    op.add_column("organizations", sa.Column("payroll_frequency", sa.String(length=20), nullable=False, server_default="monthly"))
    op.add_column("organizations", sa.Column("payroll_cutoff_day", sa.Integer(), nullable=True))
    op.add_column("organizations", sa.Column("salary_payment_day", sa.Integer(), nullable=True))
    op.add_column("organizations", sa.Column("financial_year_start_month", sa.Integer(), nullable=True, server_default="4"))
    op.add_column("organizations", sa.Column("contact_person", sa.String(length=150), nullable=True))
    op.add_column("organizations", sa.Column("company_email", sa.String(length=320), nullable=True))
    op.add_column("organizations", sa.Column("company_status", sa.String(length=20), nullable=False, server_default="active"))
    op.add_column("organizations", sa.Column("employee_id_prefix", sa.String(length=20), nullable=False, server_default="EMP-"))
    op.add_column("organizations", sa.Column("employee_id_digits", sa.Integer(), nullable=False, server_default="4"))
    op.add_column("organizations", sa.Column("employee_id_next", sa.Integer(), nullable=False, server_default="1"))

    # Existing companies get CMP-0001, CMP-0002, ... in the order they were created.
    op.execute("CREATE SEQUENCE IF NOT EXISTS company_id_seq START 1")
    op.execute(
        """
        UPDATE organizations o SET company_id = 'CMP-' || lpad(s.rn::text, 4, '0')
        FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) AS rn FROM organizations) s
        WHERE o.id = s.id
        """
    )
    op.execute(
        """
        SELECT setval('company_id_seq',
            (SELECT COALESCE(max(substring(company_id from 5)::bigint), 0) + 1 FROM organizations), false)
        """
    )
    op.alter_column("organizations", "company_id", nullable=False)
    op.create_index("ix_organizations_company_id", "organizations", ["company_id"], unique=True)

    # Continue each company's employee numbering after its highest existing numeric suffix.
    op.execute(
        """
        UPDATE organizations o SET employee_id_next = 1 + COALESCE((
            SELECT max(substring(e.employee_number from '([0-9]{1,12})$')::bigint)
            FROM employees e
            WHERE e.organization_id = o.id AND e.employee_number ~ '[0-9]$'
        ), 0)
        """
    )

    # Employee IDs are unique per company now, not across the whole system.
    op.drop_index("ix_employees_employee_number", table_name="employees")
    op.create_index("ix_employees_employee_number", "employees", ["employee_number"], unique=False)
    op.create_unique_constraint("uq_employee_number_per_org", "employees", ["organization_id", "employee_number"])


def downgrade() -> None:
    op.drop_constraint("uq_employee_number_per_org", "employees", type_="unique")
    op.drop_index("ix_employees_employee_number", table_name="employees")
    op.create_index("ix_employees_employee_number", "employees", ["employee_number"], unique=True)

    op.drop_index("ix_organizations_company_id", table_name="organizations")
    op.drop_column("organizations", "employee_id_next")
    op.drop_column("organizations", "employee_id_digits")
    op.drop_column("organizations", "employee_id_prefix")
    op.drop_column("organizations", "company_status")
    op.drop_column("organizations", "company_email")
    op.drop_column("organizations", "contact_person")
    op.drop_column("organizations", "financial_year_start_month")
    op.drop_column("organizations", "salary_payment_day")
    op.drop_column("organizations", "payroll_cutoff_day")
    op.drop_column("organizations", "payroll_frequency")
    op.drop_column("organizations", "labour_welfare_fund_registration")
    op.drop_column("organizations", "professional_tax_registration")
    op.drop_column("organizations", "esi_employer_code")
    op.drop_column("organizations", "pf_establishment_code")
    op.drop_column("organizations", "gstin")
    op.drop_column("organizations", "tan")
    op.drop_column("organizations", "pan")
    op.drop_column("organizations", "work_locations")
    op.drop_column("organizations", "registered_address")
    op.drop_column("organizations", "logo_url")
    op.drop_column("organizations", "legal_entity_name")
    op.drop_column("organizations", "company_id")
    op.execute("DROP SEQUENCE IF EXISTS company_id_seq")
