from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError, UnknownOptionError
from app.models.employee import Employee
from app.models.employee_master import EmployeeMaster

# Setup kind -> the employee profile column that stores the chosen value.
MASTER_FIELDS: dict[str, str] = {"branch": "branch", "department": "department", "designation": "designation", "work_location": "work_location"}
KIND_LABELS: dict[str, str] = {"branch": "Branch", "department": "Department", "designation": "Designation", "work_location": "Work location"}


class EmployeeSetupService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def _usage(self, organization_id: UUID, kind: str, name: str) -> int:
        column = getattr(Employee, MASTER_FIELDS[kind])
        return int(await self.session.scalar(select(func.count(Employee.id)).where(
            Employee.organization_id == organization_id, Employee.is_deleted.is_(False), column == name,
        )) or 0)

    async def _get(self, master_id: UUID) -> EmployeeMaster:
        master = await self.session.get(EmployeeMaster, master_id)
        if master is None or master.is_deleted:
            raise NotFoundError("Setup entry not found")
        return master

    async def _find(self, organization_id: UUID, kind: str, name: str, exclude_id: UUID | None = None) -> EmployeeMaster | None:
        statement = select(EmployeeMaster).where(
            EmployeeMaster.organization_id == organization_id, EmployeeMaster.kind == kind,
            EmployeeMaster.is_deleted.is_(False), func.lower(EmployeeMaster.name) == name.lower(),
        )
        if exclude_id is not None:
            statement = statement.where(EmployeeMaster.id != exclude_id)
        return await self.session.scalar(statement.limit(1))

    async def list(self, organization_id: UUID) -> dict[str, list[dict]]:
        rows = await self.session.scalars(select(EmployeeMaster).where(
            EmployeeMaster.organization_id == organization_id, EmployeeMaster.is_deleted.is_(False),
        ).order_by(func.lower(EmployeeMaster.name)))
        result: dict[str, list[dict]] = {kind: [] for kind in MASTER_FIELDS}
        for row in rows:
            usage = await self._usage(organization_id, row.kind, row.name)
            result[row.kind].append({"id": str(row.id), "name": row.name, "is_active": row.is_active, "in_use": usage})
        return result

    async def add(self, organization_id: UUID, kind: str, name: str) -> EmployeeMaster:
        cleaned = " ".join(name.split())
        if await self._find(organization_id, kind, cleaned):
            raise ConflictError(f"{KIND_LABELS[kind]} '{cleaned}' is already in Setup")
        master = EmployeeMaster(organization_id=organization_id, kind=kind, name=cleaned[:100], is_active=True)
        self.session.add(master)
        await self.session.flush()
        return master

    async def update(self, master_id: UUID, name: str | None = None, is_active: bool | None = None) -> EmployeeMaster:
        master = await self._get(master_id)
        if name is not None:
            cleaned = " ".join(name.split())[:100]
            if cleaned != master.name:
                if await self._find(master.organization_id, master.kind, cleaned, exclude_id=master.id):
                    raise ConflictError(f"{KIND_LABELS[master.kind]} '{cleaned}' is already in Setup")
                old = master.name
                master.name = cleaned
                # Renaming carries through to every employee profile that used the old name.
                column = getattr(Employee, MASTER_FIELDS[master.kind])
                await self.session.execute(update(Employee).where(
                    Employee.organization_id == master.organization_id, column == old,
                ).values({MASTER_FIELDS[master.kind]: cleaned}))
        if is_active is not None:
            master.is_active = is_active
        return master

    async def remove(self, master_id: UUID) -> None:
        master = await self._get(master_id)
        usage = await self._usage(master.organization_id, master.kind, master.name)
        if usage:
            raise ConflictError(f"{usage} employee{'s' if usage != 1 else ''} use '{master.name}'. Deactivate it instead to hide it from new profiles.")
        master.is_deleted = True

    async def resolve(self, organization_id: UUID, kind: str, value: str) -> str:
        """Returns the stored spelling of an active Setup entry, or raises if the company has no such entry."""
        match = await self._find(organization_id, kind, value.strip())
        if match is None or not match.is_active:
            raise UnknownOptionError(f"{KIND_LABELS[kind]} '{value}' is not in Setup. Add it under Employees → Setup, or pick one from the list.")
        return match.name

    async def active_names(self, organization_id: UUID) -> dict[str, list[str]]:
        rows = await self.session.scalars(select(EmployeeMaster).where(
            EmployeeMaster.organization_id == organization_id, EmployeeMaster.is_deleted.is_(False), EmployeeMaster.is_active.is_(True),
        ).order_by(func.lower(EmployeeMaster.name)))
        result: dict[str, list[str]] = {kind: [] for kind in MASTER_FIELDS}
        for row in rows:
            result[row.kind].append(row.name)
        return result
