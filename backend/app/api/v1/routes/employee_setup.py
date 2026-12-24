from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.schemas.employee_setup import MasterCreate, MasterUpdate
from app.services.employee_setup_service import EmployeeSetupService

router = APIRouter(prefix="/employee-setup", tags=["employee-setup"])


@router.get("")
async def list_setup(organization_id: UUID = Query(...), session: AsyncSession = Depends(get_session)):
    return await EmployeeSetupService(session).list(organization_id)


@router.post("", status_code=201)
async def add_setup(data: MasterCreate, session: AsyncSession = Depends(get_session)):
    master = await EmployeeSetupService(session).add(data.organization_id, data.kind, data.name)
    await session.commit()
    return {"id": str(master.id), "name": master.name, "is_active": master.is_active, "kind": master.kind}


@router.patch("/{master_id}")
async def update_setup(master_id: UUID, data: MasterUpdate, session: AsyncSession = Depends(get_session)):
    master = await EmployeeSetupService(session).update(master_id, name=data.name, is_active=data.is_active)
    await session.commit()
    return {"id": str(master.id), "name": master.name, "is_active": master.is_active, "kind": master.kind}


@router.delete("/{master_id}", status_code=204)
async def remove_setup(master_id: UUID, session: AsyncSession = Depends(get_session)):
    await EmployeeSetupService(session).remove(master_id)
    await session.commit()
