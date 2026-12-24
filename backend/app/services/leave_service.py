"""Leave queries shared by the leave API, payroll and the company summary."""

import calendar
from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.leave import Holiday, LeaveRequest, LeaveType
from app.services.leave_calc import ZERO, days_in_month, format_days, is_working_day

APPROVED = "approved"
PENDING = "pending"


async def holidays_between(session: AsyncSession, organization_id: UUID, start: date, end: date) -> frozenset[date]:
    rows = await session.scalars(select(Holiday.holiday_date).where(
        Holiday.organization_id == organization_id, Holiday.holiday_date >= start, Holiday.holiday_date <= end, Holiday.is_deleted.is_(False),
    ))
    return frozenset(rows)


async def approved_requests_overlapping(session: AsyncSession, organization_id: UUID, start: date, end: date) -> list[LeaveRequest]:
    return list(await session.scalars(select(LeaveRequest).where(
        LeaveRequest.organization_id == organization_id, LeaveRequest.status == APPROVED,
        LeaveRequest.start_date <= end, LeaveRequest.end_date >= start, LeaveRequest.is_deleted.is_(False),
    )))


async def period_leave(session: AsyncSession, organization_id: UUID, year: int, month: int) -> dict[UUID, tuple[Decimal, Decimal]]:
    """Approved leave days inside the month per employee: (paid days, unpaid days). Weekends and holidays excluded."""
    first = date(year, month, 1)
    last = date(year, month, calendar.monthrange(year, month)[1])
    holidays = await holidays_between(session, organization_id, first, last)
    types = {item.id: item for item in await session.scalars(select(LeaveType).where(LeaveType.organization_id == organization_id))}
    totals: dict[UUID, tuple[Decimal, Decimal]] = {}
    for request in await approved_requests_overlapping(session, organization_id, first, last):
        days = days_in_month(request.start_date, request.end_date, holidays, year, month, request.half_day)
        if not days:
            continue
        leave_type = types.get(request.leave_type_id)
        paid, unpaid = totals.get(request.employee_id, (ZERO, ZERO))
        if leave_type is not None and leave_type.is_paid:
            totals[request.employee_id] = (paid + days, unpaid)
        else:
            totals[request.employee_id] = (paid, unpaid + days)
    return totals


async def used_days(session: AsyncSession, employee_id: UUID, leave_type_id: UUID, year: int, statuses: tuple[str, ...]) -> Decimal:
    total = await session.scalar(select(func.coalesce(func.sum(LeaveRequest.day_count), 0)).where(
        LeaveRequest.employee_id == employee_id, LeaveRequest.leave_type_id == leave_type_id,
        LeaveRequest.status.in_(statuses), func.extract("year", LeaveRequest.start_date) == year, LeaveRequest.is_deleted.is_(False),
    ))
    return Decimal(total or 0)


async def leave_summary(session: AsyncSession, organization_id: UUID, today: date, year: int, month: int) -> dict:
    """Figures for the company tail: who is on approved leave today, and approved leave days this month."""
    holidays_today = await holidays_between(session, organization_id, today, today)
    on_leave_today = 0
    if is_working_day(today, holidays_today):
        on_leave_today = len({
            request.employee_id for request in await approved_requests_overlapping(session, organization_id, today, today)
        })
    month_first = date(year, month, 1)
    month_last = date(year, month, calendar.monthrange(year, month)[1])
    holidays = await holidays_between(session, organization_id, month_first, month_last)
    approved_days = Decimal("0")
    for request in await approved_requests_overlapping(session, organization_id, month_first, month_last):
        approved_days += days_in_month(request.start_date, request.end_date, holidays, year, month, request.half_day)
    pending = await session.scalar(select(func.count(LeaveRequest.id)).where(
        LeaveRequest.organization_id == organization_id, LeaveRequest.status == PENDING, LeaveRequest.is_deleted.is_(False),
    ))
    return {
        "on_leave_today": on_leave_today,
        "approved_leave_days_month": format_days(approved_days),
        "pending_leave_requests": int(pending or 0),
    }
