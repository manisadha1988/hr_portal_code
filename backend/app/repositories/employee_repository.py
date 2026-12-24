from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.employee import Employee


class EmployeeRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def create(self, employee: Employee) -> Employee:
        self.session.add(employee)
        await self.session.flush()
        return employee

    async def get(self, employee_id: UUID) -> Employee | None:
        return await self.session.get(Employee, employee_id)

    async def list(self, limit: int = 50, offset: int = 0, organization_id: UUID | None = None, approval_status: str | None = None) -> list[Employee]:
        statement = select(Employee).where(Employee.is_deleted.is_(False))
        if organization_id is not None:
            statement = statement.where(Employee.organization_id == organization_id)
        if approval_status is not None:
            statement = statement.where(Employee.approval_status == approval_status)
        statement = statement.order_by(Employee.first_name, Employee.last_name, Employee.employee_number).limit(limit).offset(offset)
        result = await self.session.scalars(statement)
        return list(result)

    async def get_by_email(self, email: str) -> Employee | None:
        statement = select(Employee).where(Employee.email == email, Employee.is_deleted.is_(False))
        return await self.session.scalar(statement)

    async def get_by_number(self, employee_number: str) -> Employee | None:
        statement = select(Employee).where(Employee.employee_number == employee_number, Employee.is_deleted.is_(False))
        return await self.session.scalar(statement)
