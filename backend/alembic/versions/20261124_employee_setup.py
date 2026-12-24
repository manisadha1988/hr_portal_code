"""employee setup: company-specific branches, departments, designations and work locations

Revision ID: 20261124_employee_setup
Revises: 20261123_employee_master
"""
from uuid import uuid4

from alembic import op
import sqlalchemy as sa

revision = "20261124_employee_setup"
down_revision = "20261123_employee_master"
branch_labels = None
depends_on = None

KINDS = {"branch": "branch", "department": "department", "designation": "designation", "work_location": "work_location"}


def upgrade() -> None:
    op.create_table(
        "employee_masters",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("organization_id", "kind", "name", name="uq_employee_master_name"),
    )
    op.create_index("ix_employee_masters_organization_id", "employee_masters", ["organization_id"])
    op.create_index("ix_employee_masters_kind", "employee_masters", ["kind"])

    # Seed each company's list from the values already used on its employee profiles, so existing data stays valid.
    bind = op.get_bind()
    masters = sa.table(
        "employee_masters",
        sa.column("id", sa.Uuid()), sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)), sa.column("is_deleted", sa.Boolean()),
        sa.column("organization_id", sa.Uuid()), sa.column("kind", sa.String()),
        sa.column("name", sa.String()), sa.column("is_active", sa.Boolean()),
    )
    seen: set[tuple] = set()
    for kind, column in KINDS.items():
        rows = bind.execute(sa.text(
            f"SELECT DISTINCT organization_id, TRIM({column}) AS value FROM employees "
            f"WHERE {column} IS NOT NULL AND TRIM({column}) <> '' AND is_deleted = false"
        )).fetchall()
        for organization_id, value in rows:
            key = (organization_id, kind, value.lower())
            if key in seen:
                continue
            seen.add(key)
            bind.execute(masters.insert().values(
                id=uuid4(), created_at=sa.func.now(), updated_at=sa.func.now(), is_deleted=False,
                organization_id=organization_id, kind=kind, name=value[:100], is_active=True,
            ))


def downgrade() -> None:
    op.drop_index("ix_employee_masters_kind", table_name="employee_masters")
    op.drop_index("ix_employee_masters_organization_id", table_name="employee_masters")
    op.drop_table("employee_masters")
