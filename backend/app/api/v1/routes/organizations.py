from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.models.employee import Employee
from app.models.payroll_workflow import PayrollRunResult
from app.services import leave_service
from app.schemas.organization import OrganizationCreate, OrganizationResponse, OrganizationUpdate
from app.services.organization_service import OrganizationService

router = APIRouter(prefix="/organizations", tags=["organizations"])


@router.get("", response_model=list[OrganizationResponse])
async def list_organizations(session: AsyncSession = Depends(get_session)):
    return await OrganizationService(session).list()


@router.get("/summary")
async def organization_summary(session: AsyncSession = Depends(get_session)):
    """High-level figures per company for the Companies screen."""
    organizations = await OrganizationService(session).list()

    employee_rows = await session.execute(
        select(
            Employee.organization_id,
            func.count(Employee.id),
            func.sum(case((Employee.status == "active", 1), else_=0)),
            func.sum(case((Employee.approval_status == "pending", 1), else_=0)),
        ).where(Employee.is_deleted.is_(False)).group_by(Employee.organization_id)
    )
    employees = {row[0]: {"employees": int(row[1]), "active_employees": int(row[2] or 0), "pending_approval": int(row[3] or 0)} for row in employee_rows}

    run_rows = await session.execute(
        select(
            PayrollRunResult.organization_id,
            PayrollRunResult.payroll_run_id,
            PayrollRunResult.month,
            PayrollRunResult.year,
            func.count(PayrollRunResult.id),
            func.sum(PayrollRunResult.gross_salary),
            func.sum(PayrollRunResult.net_salary),
            func.max(PayrollRunResult.created_at),
        ).where(PayrollRunResult.is_deleted.is_(False)).group_by(
            PayrollRunResult.organization_id, PayrollRunResult.payroll_run_id, PayrollRunResult.month, PayrollRunResult.year,
        )
    )
    today = date.today()
    latest: dict[UUID, tuple] = {}
    this_month: dict[UUID, tuple] = {}
    for row in run_rows:
        current = latest.get(row[0])
        if current is None or row[7] > current[7]:
            latest[row[0]] = row
        if row[2] == today.month and row[3] == today.year:
            # Executed for the current month: the most recent calculation for this month.
            current_month = this_month.get(row[0])
            if current_month is None or row[7] > current_month[7]:
                this_month[row[0]] = row

    summary = []
    for organization in organizations:
        counts = employees.get(organization.id, {"employees": 0, "active_employees": 0, "pending_approval": 0})
        run = latest.get(organization.id)
        leave = await leave_service.leave_summary(session, organization.id, today, today.year, today.month)
        summary.append({
            "organization_id": str(organization.id),
            **counts,
            **leave,
            "current_payroll": _current_payroll(this_month.get(organization.id), today),
            "latest_payroll": None if run is None else {
                "month": run[2], "year": run[3], "employees": int(run[4]),
                "gross": str(run[5] or 0), "net": str(run[6] or 0),
            },
        })
    return summary


@router.post("", response_model=OrganizationResponse, status_code=201)
async def create_organization(data: OrganizationCreate, session: AsyncSession = Depends(get_session)):
    organization = await OrganizationService(session).create(data)
    await session.commit()
    return organization


@router.patch("/{organization_id}", response_model=OrganizationResponse)
async def update_organization(organization_id: UUID, data: OrganizationUpdate, session: AsyncSession = Depends(get_session)):
    organization = await OrganizationService(session).update(organization_id, data)
    await session.commit()
    return organization


@router.delete("/{organization_id}", status_code=204)
async def delete_organization(organization_id: UUID, session: AsyncSession = Depends(get_session)):
    await OrganizationService(session).delete(organization_id)
    await session.commit()


def _current_payroll(run: tuple | None, today: date) -> dict:
    """Whether this month's payroll has been executed (calculated) for the company."""
    month_label = today.strftime("%B %Y")
    if run is None:
        return {"status": "not_executed", "month": today.month, "year": today.year, "label": month_label, "employees": 0, "executed_at": None}
    return {
        "status": "executed", "month": today.month, "year": today.year, "label": month_label,
        "employees": int(run[4]), "executed_at": run[7].isoformat() if run[7] else None,
    }
