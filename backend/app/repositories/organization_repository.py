from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization import Organization


class OrganizationRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def list(self) -> list[Organization]:
        result = await self.session.scalars(select(Organization).where(Organization.is_deleted.is_(False)).order_by(Organization.name))
        return list(result)

    async def get(self, organization_id: UUID) -> Organization | None:
        return await self.session.get(Organization, organization_id)

    async def get_by_code(self, code: str) -> Organization | None:
        return await self.session.scalar(select(Organization).where(Organization.code == code, Organization.is_deleted.is_(False)))

    async def add(self, organization: Organization) -> Organization:
        self.session.add(organization)
        await self.session.flush()
        return organization
