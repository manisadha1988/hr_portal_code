from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError
from app.models.organization import Organization
from app.repositories.organization_repository import OrganizationRepository
from app.schemas.organization import OrganizationCreate, OrganizationUpdate

# Applied when the request leaves a setting out. Each company keeps its own copy of these values.
DEFAULTS: dict[str, object] = {
    "default_currency": "INR",
    "timezone": "UTC",
    "enforce_statutory_uniqueness": True,
    "payroll_frequency": "monthly",
    "company_status": "active",
    "employee_id_prefix": "EMP-",
    "employee_id_digits": 4,
    "financial_year_start_month": 4,
}


async def next_company_id(session: AsyncSession) -> str:
    """Company IDs come from a database sequence, so they are unique and never reused."""
    value = await session.scalar(text("SELECT nextval('company_id_seq')"))
    return f"CMP-{int(value):04d}"


class OrganizationService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.repository = OrganizationRepository(session)

    async def list(self) -> list[Organization]:
        return await self.repository.list()

    async def create(self, data: OrganizationCreate) -> Organization:
        values = data.model_dump(exclude_none=True)
        for key, default in DEFAULTS.items():
            values.setdefault(key, default)

        values["company_id"] = await next_company_id(self.session)
        # The short code defaults to the company ID when the Super Admin does not set one.
        values["code"] = (values.get("code") or values["company_id"]).upper()
        if await self.repository.get_by_code(values["code"]):
            raise ConflictError("A company with this code already exists")

        organization = Organization(**values)
        return await self.repository.add(organization)

    async def update(self, organization_id: UUID, data: OrganizationUpdate) -> Organization:
        organization = await self.repository.get(organization_id)
        if organization is None or organization.is_deleted:
            raise NotFoundError("Company not found")
        changes = data.model_dump(exclude_unset=True)
        if "code" in changes and changes["code"]:
            other = await self.repository.get_by_code(changes["code"])
            if other is not None and other.id != organization.id:
                raise ConflictError("A company with this code already exists")
        for field, value in changes.items():
            if value is None and (field in DEFAULTS or field == "code"):
                continue  # a blank setting that cannot be empty keeps the company's current value
            setattr(organization, field, value)
        await self.repository.session.flush()
        return organization

    async def delete(self, organization_id: UUID) -> None:
        organization = await self.repository.get(organization_id)
        if organization is None:
            raise NotFoundError("Company not found")
        organization.is_deleted = True
        await self.repository.session.flush()
