import calendar
from datetime import date, datetime, timezone
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.models.employee import Employee
from app.models.leave import Holiday, LeaveRequest, LeaveType
from app.schemas.leave import HolidayCreate, LeaveDecision, LeaveReject, LeaveRequestCreate, LeaveTypeCreate, LeaveTypeUpdate
from app.services import leave_service as service
from app.services.leave_calc import ZERO, count_working_days, format_days, is_working_day, remaining_balance

router = APIRouter(prefix="/leave", tags=["leave"])

DEFAULT_LEAVE_TYPES = [
    ("CL", "Casual leave", True, Decimal("12")),
    ("SL", "Sick leave", True, Decimal("12")),
    ("EL", "Earned leave", True, Decimal("15")),
    ("LWP", "Leave without pay", False, Decimal("0")),
]


def _type_out(item: LeaveType) -> dict:
    return {
        "id": str(item.id), "organization_id": str(item.organization_id), "code": item.code, "name": item.name,
        "is_paid": item.is_paid, "annual_quota": format_days(item.annual_quota), "is_active": item.is_active,
    }


async def _ensure_default_types(session: AsyncSession, organization_id: UUID) -> None:
    """A company starts with a standard set of leave types. Runs once; afterwards HR manages the list."""
    existing = await session.scalar(select(func.count(LeaveType.id)).where(LeaveType.organization_id == organization_id))
    if existing:
        return
    for code, name, is_paid, quota in DEFAULT_LEAVE_TYPES:
        session.add(LeaveType(organization_id=organization_id, code=code, name=name, is_paid=is_paid, annual_quota=quota, is_active=True))
    await session.flush()


# ---------------------------------------------------------------- leave types

@router.get("/types")
async def list_leave_types(organization_id: UUID, session: AsyncSession = Depends(get_session)):
    await _ensure_default_types(session, organization_id)
    await session.commit()
    rows = await session.scalars(select(LeaveType).where(LeaveType.organization_id == organization_id, LeaveType.is_deleted.is_(False)).order_by(LeaveType.code))
    return [_type_out(item) for item in rows]


@router.post("/types", status_code=201)
async def create_leave_type(data: LeaveTypeCreate, session: AsyncSession = Depends(get_session)):
    exists = await session.scalar(select(LeaveType.id).where(LeaveType.organization_id == data.organization_id, LeaveType.code == data.code))
    if exists:
        raise HTTPException(status_code=409, detail=f"Leave type {data.code} already exists")
    item = LeaveType(**data.model_dump(), is_active=True)
    session.add(item)
    await session.commit()
    return _type_out(item)


@router.patch("/types/{type_id}")
async def update_leave_type(type_id: UUID, data: LeaveTypeUpdate, session: AsyncSession = Depends(get_session)):
    item = await session.get(LeaveType, type_id)
    if item is None or item.is_deleted:
        raise HTTPException(status_code=404, detail="Leave type not found")
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(item, field, value)
    await session.commit()
    return _type_out(item)


# ---------------------------------------------------------------- holidays

@router.get("/holidays")
async def list_holidays(organization_id: UUID, year: int = Query(ge=2000, le=2100), session: AsyncSession = Depends(get_session)):
    rows = await session.scalars(select(Holiday).where(
        Holiday.organization_id == organization_id, Holiday.is_deleted.is_(False),
        Holiday.holiday_date >= date(year, 1, 1), Holiday.holiday_date <= date(year, 12, 31),
    ).order_by(Holiday.holiday_date))
    return [{"id": str(item.id), "holiday_date": item.holiday_date.isoformat(), "name": item.name} for item in rows]


@router.post("/holidays", status_code=201)
async def create_holiday(data: HolidayCreate, session: AsyncSession = Depends(get_session)):
    exists = await session.scalar(select(Holiday.id).where(Holiday.organization_id == data.organization_id, Holiday.holiday_date == data.holiday_date, Holiday.is_deleted.is_(False)))
    if exists:
        raise HTTPException(status_code=409, detail="A holiday already exists on this date")
    item = Holiday(**data.model_dump())
    session.add(item)
    await session.commit()
    return {"id": str(item.id), "holiday_date": item.holiday_date.isoformat(), "name": item.name}


@router.delete("/holidays/{holiday_id}", status_code=204)
async def delete_holiday(holiday_id: UUID, session: AsyncSession = Depends(get_session)):
    item = await session.get(Holiday, holiday_id)
    if item is None or item.is_deleted:
        raise HTTPException(status_code=404, detail="Holiday not found")
    item.is_deleted = True
    await session.commit()
    return Response(status_code=204)


# ---------------------------------------------------------------- requests

async def _request_out(session: AsyncSession, item: LeaveRequest, employees: dict[UUID, Employee], types: dict[UUID, LeaveType]) -> dict:
    employee = employees.get(item.employee_id)
    leave_type = types.get(item.leave_type_id)
    return {
        "id": str(item.id), "organization_id": str(item.organization_id), "employee_id": str(item.employee_id),
        "employee_name": f"{employee.first_name} {employee.last_name}" if employee else "",
        "employee_number": employee.employee_number if employee else "",
        "leave_type_id": str(item.leave_type_id), "leave_type_code": leave_type.code if leave_type else "",
        "leave_type_name": leave_type.name if leave_type else "", "is_paid": bool(leave_type and leave_type.is_paid),
        "start_date": item.start_date.isoformat(), "end_date": item.end_date.isoformat(), "half_day": item.half_day,
        "day_count": format_days(item.day_count), "reason": item.reason, "status": item.status, "requested_by": item.requested_by,
        "decided_by": item.decided_by, "decided_at": item.decided_at.isoformat() if item.decided_at else None,
        "decision_note": item.decision_note,
    }


async def _lookup(session: AsyncSession, organization_id: UUID) -> tuple[dict[UUID, Employee], dict[UUID, LeaveType]]:
    employees = {row.id: row for row in await session.scalars(select(Employee).where(Employee.organization_id == organization_id))}
    types = {row.id: row for row in await session.scalars(select(LeaveType).where(LeaveType.organization_id == organization_id))}
    return employees, types


@router.get("/requests")
async def list_leave_requests(
    organization_id: UUID,
    status: str | None = Query(default=None, pattern="^(pending|approved|rejected|cancelled)$"),
    employee_id: UUID | None = None,
    limit: int = Query(200, ge=1, le=500),
    offset: int = Query(0, ge=0),
    session: AsyncSession = Depends(get_session),
):
    statement = select(LeaveRequest).where(LeaveRequest.organization_id == organization_id, LeaveRequest.is_deleted.is_(False))
    if status:
        statement = statement.where(LeaveRequest.status == status)
    if employee_id:
        statement = statement.where(LeaveRequest.employee_id == employee_id)
    rows = list(await session.scalars(statement.order_by(LeaveRequest.created_at.desc()).limit(limit).offset(offset)))
    employees, types = await _lookup(session, organization_id)
    return [await _request_out(session, item, employees, types) for item in rows]


async def _overlap(session: AsyncSession, employee_id: UUID, start: date, end: date, exclude: UUID | None = None) -> bool:
    statement = select(LeaveRequest.id).where(
        LeaveRequest.employee_id == employee_id, LeaveRequest.status.in_(("pending", "approved")),
        LeaveRequest.start_date <= end, LeaveRequest.end_date >= start, LeaveRequest.is_deleted.is_(False),
    )
    if exclude:
        statement = statement.where(LeaveRequest.id != exclude)
    return await session.scalar(statement) is not None


async def _check_balance(session: AsyncSession, leave_type: LeaveType, employee_id: UUID, year: int, days: Decimal, include_pending: bool) -> None:
    if not leave_type.is_paid or leave_type.annual_quota <= 0:
        return
    statuses = ("approved", "pending") if include_pending else ("approved",)
    used = await service.used_days(session, employee_id, leave_type.id, year, statuses)
    left = remaining_balance(leave_type.annual_quota, used, Decimal("0"))
    if days > left:
        raise HTTPException(status_code=422, detail=f"Insufficient {leave_type.code} balance: {left} day(s) left in {year}, {days} requested")


@router.post("/requests", status_code=201)
async def create_leave_request(data: LeaveRequestCreate, session: AsyncSession = Depends(get_session)):
    employee = await session.get(Employee, data.employee_id)
    if employee is None or employee.organization_id != data.organization_id or employee.is_deleted:
        raise HTTPException(status_code=404, detail="Employee not found in this company")
    leave_type = await session.get(LeaveType, data.leave_type_id)
    if leave_type is None or leave_type.organization_id != data.organization_id or leave_type.is_deleted or not leave_type.is_active:
        raise HTTPException(status_code=422, detail="Leave type is not available")

    holidays = await service.holidays_between(session, data.organization_id, data.start_date, data.end_date)
    days = count_working_days(data.start_date, data.end_date, holidays, data.half_day)
    if days <= 0:
        raise HTTPException(status_code=422, detail="The selected dates contain no working days")
    if await _overlap(session, data.employee_id, data.start_date, data.end_date):
        raise HTTPException(status_code=409, detail="This employee already has leave or a pending request for these dates")
    await _check_balance(session, leave_type, data.employee_id, data.start_date.year, days, include_pending=True)

    item = LeaveRequest(
        organization_id=data.organization_id, employee_id=data.employee_id, leave_type_id=data.leave_type_id,
        start_date=data.start_date, end_date=data.end_date, half_day=data.half_day, day_count=days,
        reason=data.reason, requested_by=data.requested_by, status="pending",
    )
    session.add(item)
    await session.commit()
    await session.refresh(item)
    employees, types = await _lookup(session, data.organization_id)
    return await _request_out(session, item, employees, types)


async def _decide(session: AsyncSession, request_id: UUID, action: str, decision: LeaveDecision | None) -> dict:
    item = await session.get(LeaveRequest, request_id)
    if item is None or item.is_deleted:
        raise HTTPException(status_code=404, detail="Leave request not found")
    today = date.today()
    if action == "approve":
        if item.status != "pending":
            raise HTTPException(status_code=409, detail=f"Only pending requests can be approved (current status: {item.status})")
        leave_type = await session.get(LeaveType, item.leave_type_id)
        if leave_type is not None:
            await _check_balance(session, leave_type, item.employee_id, item.start_date.year, item.day_count, include_pending=False)
        item.status = "approved"
    elif action == "reject":
        if item.status != "pending":
            raise HTTPException(status_code=409, detail=f"Only pending requests can be rejected (current status: {item.status})")
        item.status = "rejected"
    elif action == "cancel":
        if item.status not in ("pending", "approved"):
            raise HTTPException(status_code=409, detail=f"Request in status '{item.status}' cannot be cancelled")
        if item.status == "approved" and item.end_date < today:
            raise HTTPException(status_code=409, detail="Leave that has already ended cannot be cancelled")
        item.status = "cancelled"
    item.decided_by = decision.decided_by if decision else None
    item.decided_at = datetime.now(timezone.utc)
    item.decision_note = decision.note if decision else None
    await session.commit()
    await session.refresh(item)
    employees, types = await _lookup(session, item.organization_id)
    return await _request_out(session, item, employees, types)


@router.post("/requests/{request_id}/approve")
async def approve_leave_request(request_id: UUID, decision: LeaveDecision, session: AsyncSession = Depends(get_session)):
    return await _decide(session, request_id, "approve", decision)


@router.post("/requests/{request_id}/reject")
async def reject_leave_request(request_id: UUID, decision: LeaveReject, session: AsyncSession = Depends(get_session)):
    return await _decide(session, request_id, "reject", decision)


@router.post("/requests/{request_id}/cancel")
async def cancel_leave_request(request_id: UUID, decision: LeaveDecision, session: AsyncSession = Depends(get_session)):
    return await _decide(session, request_id, "cancel", decision)


# ---------------------------------------------------------------- balances, on-leave, attendance

@router.get("/balances")
async def leave_balances(organization_id: UUID, year: int = Query(ge=2000, le=2100), session: AsyncSession = Depends(get_session)):
    await _ensure_default_types(session, organization_id)
    await session.commit()
    employees = list(await session.scalars(select(Employee).where(Employee.organization_id == organization_id, Employee.is_deleted.is_(False)).order_by(Employee.first_name)))
    types = list(await session.scalars(select(LeaveType).where(LeaveType.organization_id == organization_id, LeaveType.is_active.is_(True), LeaveType.is_deleted.is_(False)).order_by(LeaveType.code)))
    rows = []
    for employee in employees:
        for leave_type in types:
            approved = await service.used_days(session, employee.id, leave_type.id, year, ("approved",))
            pending = await service.used_days(session, employee.id, leave_type.id, year, ("pending",))
            has_quota = leave_type.is_paid and leave_type.annual_quota > 0
            rows.append({
                "employee_id": str(employee.id), "employee_name": f"{employee.first_name} {employee.last_name}",
                "employee_number": employee.employee_number, "leave_type_id": str(leave_type.id), "leave_type_code": leave_type.code,
                "is_paid": leave_type.is_paid, "quota": format_days(leave_type.annual_quota) if has_quota else None,
                "approved": format_days(approved), "pending": format_days(pending),
                "remaining": format_days(remaining_balance(leave_type.annual_quota, approved, pending)) if has_quota else None,
            })
    return rows


@router.get("/on-leave")
async def on_leave(organization_id: UUID, on_date: date | None = None, session: AsyncSession = Depends(get_session)):
    """Employees on approved leave on a working day (default: today)."""
    day = on_date or date.today()
    holidays = await service.holidays_between(session, organization_id, day, day)
    if not is_working_day(day, holidays):
        return {"date": day.isoformat(), "employees": []}
    requests = await service.approved_requests_overlapping(session, organization_id, day, day)
    employees, types = await _lookup(session, organization_id)
    return {
        "date": day.isoformat(),
        "employees": [
            {"employee_id": str(item.employee_id), "employee_name": f"{employees[item.employee_id].first_name} {employees[item.employee_id].last_name}" if item.employee_id in employees else "",
             "leave_type_code": types[item.leave_type_id].code if item.leave_type_id in types else "", "half_day": item.half_day}
            for item in requests
        ],
    }


@router.get("/attendance-summary")
async def attendance_summary(
    organization_id: UUID,
    month: int = Query(ge=1, le=12),
    year: int = Query(ge=2000, le=2100),
    session: AsyncSession = Depends(get_session),
):
    """Per employee: working days in the month, approved leave (paid and unpaid) and the days expected at work."""
    first = date(year, month, 1)
    last = date(year, month, calendar.monthrange(year, month)[1])
    holidays = await service.holidays_between(session, organization_id, first, last)
    working_days = count_working_days(first, last, holidays)
    leave = await service.period_leave(session, organization_id, year, month)
    employees = list(await session.scalars(select(Employee).where(Employee.organization_id == organization_id, Employee.is_deleted.is_(False)).order_by(Employee.first_name)))
    rows = []
    for employee in employees:
        paid, unpaid = leave.get(employee.id, (ZERO, ZERO))
        rows.append({
            "employee_id": str(employee.id), "employee_name": f"{employee.first_name} {employee.last_name}",
            "employee_number": employee.employee_number, "working_days": format_days(working_days),
            "paid_leave_days": format_days(paid), "unpaid_leave_days": format_days(unpaid),
            "expected_attendance": format_days(max(ZERO, working_days - paid - unpaid)),
        })
    return {"month": month, "year": year, "working_days": working_days, "rows": rows}
