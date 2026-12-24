import calendar
import io
import zipfile
from datetime import date
from decimal import Decimal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.models.compensation import EmployeeCompensation
from app.models.organization import Organization
from app.models.employee import Employee
from app.models.payroll_workflow import PayrollException, PayrollInput, PayrollRunResult, PayslipTemplate
from app.schemas.payroll import PayrollPeriodCreate, PayrollPeriodResponse
from app.schemas.payroll_workflow import (
    CompensationCreate,
    CompensationPreview,
    StatutorySettingsUpdate,
    CompensationResponse,
    PayrollInputBulkCreate,
    PayrollInputCreate,
    PayrollInputResponse,
    PayrollResultOverride,
    PayslipTemplateCreate,
    PayslipTemplateResponse,
)
from app.schemas.payroll_workflow import PayslipLayout
from app.services import payroll_calc as calc
from app.services import leave_service
from app.services import compensation_service
from app.services.payslip_pdf import render_payslip
from app.services.payroll_service import PayrollService

router = APIRouter(prefix="/payroll", tags=["payroll"])



@router.post("/periods", response_model=PayrollPeriodResponse, status_code=201)
async def create_period(data: PayrollPeriodCreate, session: AsyncSession = Depends(get_session)):
    return await PayrollService(session).create_period(data)


@router.get("/periods", response_model=list[PayrollPeriodResponse])
async def list_periods(limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0), session: AsyncSession = Depends(get_session)):
    return await PayrollService(session).list_periods(limit, offset)


# ---------------------------------------------------------------- compensation master

@router.get("/compensation", response_model=list[CompensationResponse])
async def list_compensation(organization_id: UUID, as_of: date = Query(...), session: AsyncSession = Depends(get_session)):
    """Compensation in force on `as_of` for each employee (latest revision effective on or before that date)."""
    rows = await session.scalars(
        select(EmployeeCompensation)
        .where(EmployeeCompensation.organization_id == organization_id, EmployeeCompensation.effective_from <= as_of, EmployeeCompensation.is_deleted.is_(False))
        .order_by(EmployeeCompensation.effective_from.desc())
    )
    current: dict[UUID, EmployeeCompensation] = {}
    for row in rows:
        current.setdefault(row.employee_id, row)
    return list(current.values())


@router.get("/compensation/history", response_model=list[CompensationResponse])
async def compensation_history(organization_id: UUID, employee_id: UUID, session: AsyncSession = Depends(get_session)):
    statement = (
        select(EmployeeCompensation)
        .where(EmployeeCompensation.organization_id == organization_id, EmployeeCompensation.employee_id == employee_id, EmployeeCompensation.is_deleted.is_(False))
        .order_by(EmployeeCompensation.effective_from.desc())
    )
    return list(await session.scalars(statement))


@router.post("/compensation", response_model=CompensationResponse, status_code=201)
async def add_compensation_revision(data: CompensationCreate, session: AsyncSession = Depends(get_session)):
    """Adds a revision from the monthly CTC. Existing revisions are never changed or deleted; a correction is a new effective date."""
    employee = await session.get(Employee, data.employee_id)
    if employee is None or employee.organization_id != data.organization_id or employee.is_deleted:
        raise HTTPException(status_code=404, detail="Employee not found in this company")
    existing = await session.scalar(select(EmployeeCompensation).where(
        EmployeeCompensation.employee_id == data.employee_id, EmployeeCompensation.effective_from == data.effective_from,
    ))
    if existing is not None:
        raise HTTPException(status_code=409, detail=f"A compensation revision already exists for {data.effective_from.isoformat()}")
    rates = await compensation_service.rates_for(session, data.organization_id)
    derived = compensation_service.derive(data.monthly_ctc, bool(employee.pf_applicable), bool(employee.esi_applicable), rates)
    revision = EmployeeCompensation(
        organization_id=data.organization_id, employee_id=data.employee_id, effective_from=data.effective_from,
        monthly_ctc=derived["monthly_ctc"], basic_salary=derived["basic"], hra=derived["hra"],
        allowances=derived["special_allowance"], ctc_annual=derived["monthly_ctc"] * 12,
        breakdown=compensation_service.breakdown_text(derived),
    )
    session.add(revision)
    await session.commit()
    await session.refresh(revision)
    return revision


@router.post("/compensation/preview")
async def preview_compensation(data: CompensationPreview, session: AsyncSession = Depends(get_session)):
    """What a monthly CTC splits into under this company's rates. Shown live while HR types, and saved as-is when the revision is saved."""
    rates = await compensation_service.rates_for(session, data.organization_id)
    derived = compensation_service.derive(data.monthly_ctc, data.pf_applicable, data.esi_applicable, rates)
    return compensation_service.breakdown_text(derived)


@router.get("/statutory-settings")
async def get_statutory_settings(organization_id: UUID, session: AsyncSession = Depends(get_session)):
    rates = await compensation_service.rates_for(session, organization_id)
    return {"values": rates.as_settings(), "defaults": calc.StatutoryRates().as_settings()}


@router.put("/statutory-settings")
async def update_statutory_settings(organization_id: UUID, data: StatutorySettingsUpdate, session: AsyncSession = Depends(get_session)):
    """Saves this company's PF/ESI rates. Existing revisions keep the values they were derived with; new revisions use these."""
    organization = await session.get(Organization, organization_id)
    if organization is None:
        raise HTTPException(status_code=404, detail="Company not found")
    current = calc.StatutoryRates.from_settings(organization.statutory_settings).as_settings()
    current.update({key: str(value) for key, value in data.model_dump(exclude_unset=True).items() if value is not None})
    rates = calc.StatutoryRates.from_settings(current)
    if rates.esi_wage_ceiling <= 0 or rates.pf_wage_ceiling <= 0:
        raise HTTPException(status_code=422, detail="Wage ceilings must be more than zero")
    organization.statutory_settings = rates.as_settings()
    await session.commit()
    return {"values": rates.as_settings(), "defaults": calc.StatutoryRates().as_settings()}


# ---------------------------------------------------------------- inputs

async def _get_input(session: AsyncSession, input_id: UUID) -> PayrollInput:
    payroll_input = await session.get(PayrollInput, input_id)
    if payroll_input is None or payroll_input.is_deleted:
        raise HTTPException(status_code=404, detail="Payroll input not found")
    return payroll_input


@router.post("/inputs", response_model=PayrollInputResponse, status_code=201)
async def create_payroll_input(data: PayrollInputCreate, session: AsyncSession = Depends(get_session)):
    payroll_input = PayrollInput(**data.model_dump(), status="draft")
    session.add(payroll_input)
    await session.commit()
    await session.refresh(payroll_input)
    return payroll_input


@router.post("/inputs/bulk", status_code=201)
async def bulk_create_payroll_inputs(data: PayrollInputBulkCreate, session: AsyncSession = Depends(get_session)):
    # All-or-nothing: validation of every row happens before any row is written.
    for item in data.inputs:
        session.add(PayrollInput(**item.model_dump(), status="draft"))
    await session.commit()
    return {"created": len(data.inputs)}


@router.get("/inputs", response_model=list[PayrollInputResponse])
async def list_payroll_inputs(
    organization_id: UUID,
    month: int = Query(ge=1, le=12),
    year: int = Query(ge=2000, le=2100),
    session: AsyncSession = Depends(get_session),
):
    statement = (
        select(PayrollInput)
        .where(PayrollInput.organization_id == organization_id, PayrollInput.month == month, PayrollInput.year == year, PayrollInput.is_deleted.is_(False))
        .order_by(PayrollInput.created_at.desc())
    )
    return list(await session.scalars(statement))


@router.delete("/inputs/{input_id}", status_code=204)
async def delete_payroll_input(input_id: UUID, session: AsyncSession = Depends(get_session)):
    payroll_input = await _get_input(session, input_id)
    if payroll_input.status == "approved":
        raise HTTPException(status_code=409, detail="Approved payroll input is locked and cannot be deleted")
    payroll_input.is_deleted = True
    await session.commit()
    return Response(status_code=204)


@router.post("/inputs/{input_id}/submit", response_model=PayrollInputResponse)
async def submit_payroll_input(input_id: UUID, session: AsyncSession = Depends(get_session)):
    payroll_input = await _get_input(session, input_id)
    if payroll_input.status not in ("draft", "rejected"):
        raise HTTPException(status_code=409, detail=f"Input in status '{payroll_input.status}' cannot be submitted")
    payroll_input.status = "submitted"
    payroll_input.submitted_at = date.today()
    await session.commit()
    await session.refresh(payroll_input)
    return payroll_input


@router.post("/inputs/{input_id}/approve", response_model=PayrollInputResponse)
async def approve_payroll_input(input_id: UUID, session: AsyncSession = Depends(get_session)):
    payroll_input = await _get_input(session, input_id)
    if payroll_input.status != "submitted":
        raise HTTPException(status_code=409, detail=f"Only submitted inputs can be approved (current status: '{payroll_input.status}')")
    payroll_input.status = "approved"
    payroll_input.approved_at = date.today()
    await session.commit()
    await session.refresh(payroll_input)
    return payroll_input


@router.post("/inputs/{input_id}/reject", response_model=PayrollInputResponse)
async def reject_payroll_input(input_id: UUID, reason: str = Query("Returned for correction", max_length=300), session: AsyncSession = Depends(get_session)):
    payroll_input = await _get_input(session, input_id)
    if payroll_input.status != "submitted":
        raise HTTPException(status_code=409, detail=f"Only submitted inputs can be returned (current status: '{payroll_input.status}')")
    payroll_input.status = "rejected"
    payroll_input.payload = {**(payroll_input.payload or {}), "rejection_reason": reason}
    await session.commit()
    await session.refresh(payroll_input)
    return payroll_input


# ---------------------------------------------------------------- calculation

def _of(rows: list[PayrollInput], input_type: str) -> list[PayrollInput]:
    return [row for row in rows if row.input_type == input_type]


def _latest(rows: list[PayrollInput]) -> PayrollInput | None:
    if not rows:
        return None
    return max(rows, key=lambda row: (row.payload.get("effective_date") or "", row.created_at))


def _sum(rows: list[PayrollInput], key: str) -> Decimal:
    total = Decimal("0")
    for row in rows:
        total += calc.to_decimal(row.payload.get(key))
    return total


def _payload_date(row: PayrollInput | None, key: str) -> date | None:
    if row is None or not row.payload.get(key):
        return None
    return date.fromisoformat(row.payload[key])


@router.post("/runs/{organization_id}/calculate")
async def calculate_payroll(
    organization_id: UUID,
    month: int = Query(ge=1, le=12),
    year: int = Query(ge=2000, le=2100),
    session: AsyncSession = Depends(get_session),
):
    approved = list(await session.scalars(select(PayrollInput).where(
        PayrollInput.organization_id == organization_id,
        PayrollInput.month == month,
        PayrollInput.year == year,
        PayrollInput.status == "approved",
        PayrollInput.is_deleted.is_(False),
    )))
    if not approved:
        raise HTTPException(status_code=400, detail="At least one approved payroll input is required before calculation.")

    # Only approved profiles are on payroll. Pending profiles are waiting for HR approval.
    employees = list(await session.scalars(select(Employee).where(
        Employee.organization_id == organization_id,
        Employee.is_deleted.is_(False),
        Employee.approval_status == "approved",
    ).order_by(Employee.employee_number)))
    if not employees:
        raise HTTPException(status_code=400, detail="No approved employees found for this company. Approve employee profiles first.")

    run_id = uuid4()
    calendar_days = calendar.monthrange(year, month)[1]
    period_end = date(year, month, calendar_days)
    compensation_rows = await session.scalars(
        select(EmployeeCompensation)
        .where(EmployeeCompensation.organization_id == organization_id, EmployeeCompensation.effective_from <= period_end, EmployeeCompensation.is_deleted.is_(False))
        .order_by(EmployeeCompensation.effective_from)
    )
    leave_by_employee = await leave_service.period_leave(session, organization_id, year, month)
    rates = await compensation_service.rates_for(session, organization_id)
    compensation_by_employee: dict[UUID, EmployeeCompensation] = {}
    for row in compensation_rows:  # ascending by date, so the latest revision on or before period end wins
        compensation_by_employee[row.employee_id] = row
    company_attendance = [row for row in approved if row.employee_id is None and row.input_type == "attendance"]

    for employee in employees:
        # Employee-specific inputs only. Company-wide rows are limited to attendance (validated on entry),
        # so a company-wide amount is never added to every employee.
        mine = [row for row in approved if row.employee_id == employee.id]

        employee_attendance = _of(mine, "attendance")
        attendance_row = _latest(employee_attendance or company_attendance)
        attendance = None
        if attendance_row is not None:
            attendance = {
                "working_days": calc.to_decimal(attendance_row.payload.get("working_days")),
                "paid_holidays": calc.to_decimal(attendance_row.payload.get("paid_holidays")),
                "weekly_offs": calc.to_decimal(attendance_row.payload.get("weekly_offs")),
            }
        lop = _sum(_of(mine, "lop"), "lop_days")

        joining_row = _latest(_of(mine, "new_joiners"))
        joining = _payload_date(joining_row, "joining_date") or employee.hire_date
        exit_row = _latest(_of(mine, "employee_exits"))
        exit_date = _payload_date(exit_row, "last_working_date")
        employed = calc.employed_days(year, month, joining, exit_date)
        paid_leave, unpaid_leave = leave_by_employee.get(employee.id, (calc.ZERO, calc.ZERO))
        days = calc.payable_days(
            calendar_days=calendar_days,
            employed=employed,
            lop_days=lop,
            attendance=attendance,
            attendance_is_company_wide=not employee_attendance,
            paid_leave=paid_leave,
            unpaid_leave=unpaid_leave,
        )

        compensation = compensation_by_employee.get(employee.id)
        basic = calc.to_decimal(compensation.basic_salary) if compensation else calc.ZERO
        hra = calc.to_decimal(compensation.hra) if compensation else calc.ZERO
        allowances = calc.to_decimal(compensation.allowances) if compensation else calc.ZERO

        salary = calc.compute_salary(
            calendar_days=calendar_days,
            payable=days.payable,
            basic=basic,
            hra=hra,
            allowances=allowances,
            overtime=_sum(_of(mine, "overtime"), "amount"),
            incentives=_sum(_of(mine, "incentives"), "amount"),
            bonus=_sum(_of(mine, "bonus"), "amount"),
            arrears=_sum(_of(mine, "arrears"), "amount"),
            tds=_sum(_of(mine, "tds"), "amount"),
            salary_advance=_sum(_of(mine, "salary_advance"), "amount"),
            loan_recovery=_sum(_of(mine, "loan_recovery"), "amount"),
            other_deductions=_sum(_of(mine, "other_deductions"), "amount"),
            pf_applicable=employee.pf_applicable,
            esi_applicable=employee.esi_applicable,
            rates=rates,
        )

        session.add(PayrollRunResult(
            organization_id=organization_id, employee_id=employee.id, payroll_run_id=run_id,
            month=month, year=year, calendar_days=Decimal(calendar_days), payable_days=days.payable,
            lop_days=calc.money(lop + unpaid_leave), basic_salary=calc.money(basic), gross_salary=salary["gross"],
            employee_pf=salary["employee_pf"], employee_esi=salary["employee_esi"],
            professional_tax=salary["professional_tax"], tds=salary["tds"],
            other_deductions=salary["other_deductions"], net_salary=salary["net"],
            employer_contributions=salary["employer_contributions"], employer_cost=salary["employer_cost"],
            components={key: str(calc.money(value)) for key, value in salary["breakdown"].items()},
        ))

        for code, severity, message in calc.exception_items(
            net=salary["net"],
            payable_raw=days.raw,
            calendar_days=calendar_days,
            has_attendance=attendance is not None,
            has_salary_revision=compensation is not None,
            lop_with_attendance=days.lop_with_attendance,
        ):
            session.add(PayrollException(
                organization_id=organization_id, payroll_run_id=run_id, employee_id=employee.id,
                code=code, severity=severity, message=message, status="open",
            ))

    await session.commit()
    payload = await _run_payload(session, run_id)
    payload["employees_processed"] = len(employees)
    return payload


async def _employees_by_id(session: AsyncSession, employee_ids: list[UUID]) -> dict[UUID, Employee]:
    unique_ids = list(set(employee_ids))
    if not unique_ids:
        return {}
    rows = await session.scalars(select(Employee).where(Employee.id.in_(unique_ids)))
    return {employee.id: employee for employee in rows}


def _money_str(value: Decimal | None) -> str:
    return str(calc.money(Decimal(value or 0)))


def _result_out(result: PayrollRunResult, employees: dict[UUID, Employee]) -> dict:
    employee = employees.get(result.employee_id)
    return {
        "id": str(result.id),
        "employee_id": str(result.employee_id),
        "employee_name": f"{employee.first_name} {employee.last_name}" if employee else "",
        "employee_number": employee.employee_number if employee else "",
        "calendar_days": _money_str(result.calendar_days),
        "payable_days": _money_str(result.payable_days),
        "lop_days": _money_str(result.lop_days),
        "basic_salary": _money_str(result.basic_salary),
        "gross_salary": _money_str(result.gross_salary),
        "employee_pf": _money_str(result.employee_pf),
        "employee_esi": _money_str(result.employee_esi),
        "professional_tax": _money_str(result.professional_tax),
        "tds": _money_str(result.tds),
        "other_deductions": _money_str(result.other_deductions),
        "net_salary": _money_str(result.net_salary),
        "employer_contributions": _money_str(result.employer_contributions),
        "employer_cost": _money_str(result.employer_cost),
        "components": {key: _money_str(Decimal(value)) for key, value in (result.components or {}).items()},
    }


async def _run_payload(session: AsyncSession, run_id: UUID) -> dict:
    results = list(await session.scalars(select(PayrollRunResult).where(
        PayrollRunResult.payroll_run_id == run_id, PayrollRunResult.is_deleted.is_(False),
    )))
    exceptions = list(await session.scalars(select(PayrollException).where(
        PayrollException.payroll_run_id == run_id, PayrollException.status == "open", PayrollException.is_deleted.is_(False),
    )))
    employees = await _employees_by_id(session, [row.employee_id for row in results] + [row.employee_id for row in exceptions if row.employee_id])

    rows = sorted((_result_out(row, employees) for row in results), key=lambda row: row["employee_name"])
    exception_rows = []
    for item in exceptions:
        employee = employees.get(item.employee_id) if item.employee_id else None
        exception_rows.append({
            "id": str(item.id),
            "employee_id": str(item.employee_id) if item.employee_id else None,
            "employee_name": f"{employee.first_name} {employee.last_name}" if employee else "",
            "code": item.code,
            "severity": item.severity,
            "message": item.message,
            "status": item.status,
        })

    def total(attribute: str) -> str:
        return str(calc.money(sum((getattr(row, attribute) for row in results), Decimal("0"))))

    open_errors = sum(1 for item in exceptions if item.severity == "error")
    return {
        "payroll_run_id": str(run_id),
        "month": results[0].month if results else None,
        "year": results[0].year if results else None,
        "status": "calculated",
        "rows": rows,
        "exceptions": exception_rows,
        "can_finalize": open_errors == 0,
        "totals": {
            "employees": len(results),
            "gross": total("gross_salary"),
            "net": total("net_salary"),
            "employee_deductions": str(calc.money(sum((row.gross_salary - row.net_salary for row in results), Decimal("0")))),
            "employer_cost": total("employer_cost"),
            "open_errors": open_errors,
            "open_warnings": len(exceptions) - open_errors,
        },
    }


@router.get("/runs/latest")
async def latest_payroll_run(
    organization_id: UUID,
    month: int = Query(ge=1, le=12),
    year: int = Query(ge=2000, le=2100),
    session: AsyncSession = Depends(get_session),
):
    run_id = await session.scalar(
        select(PayrollRunResult.payroll_run_id)
        .where(PayrollRunResult.organization_id == organization_id, PayrollRunResult.month == month, PayrollRunResult.year == year, PayrollRunResult.is_deleted.is_(False))
        .order_by(PayrollRunResult.created_at.desc())
        .limit(1)
    )
    if run_id is None:
        return {
            "payroll_run_id": None, "month": month, "year": year, "status": "not_calculated",
            "rows": [], "exceptions": [], "can_finalize": False,
            "totals": {"employees": 0, "gross": "0.00", "net": "0.00", "employee_deductions": "0.00", "employer_cost": "0.00", "open_errors": 0, "open_warnings": 0},
        }
    return await _run_payload(session, run_id)


@router.get("/runs/{payroll_run_id}/verification")
async def verify_payroll(payroll_run_id: UUID, session: AsyncSession = Depends(get_session)):
    return await _run_payload(session, payroll_run_id)


@router.patch("/runs/{payroll_run_id}/employees/{employee_id}")
async def update_payroll_result(
    payroll_run_id: UUID,
    employee_id: UUID,
    values: PayrollResultOverride,
    session: AsyncSession = Depends(get_session),
):
    result = await session.scalar(select(PayrollRunResult).where(
        PayrollRunResult.payroll_run_id == payroll_run_id,
        PayrollRunResult.employee_id == employee_id,
        PayrollRunResult.is_deleted.is_(False),
    ))
    if result is None:
        raise HTTPException(status_code=404, detail="Payroll result not found")

    for field, value in values.model_dump(exclude_none=True).items():
        setattr(result, field, calc.money(value))
    if result.payable_days > result.calendar_days:
        raise HTTPException(status_code=422, detail="Payable days cannot exceed calendar days")

    # Keep totals consistent with the edited components.
    employee_deductions = calc.money(result.employee_pf + result.employee_esi + result.professional_tax + result.tds + result.other_deductions)
    result.net_salary = calc.money(result.gross_salary - employee_deductions)
    pf_wage = calc.pf_wage_for(result.basic_salary, result.payable_days, int(result.calendar_days))
    employer = calc.employer_contributions(result.gross_salary, pf_wage)
    result.employer_contributions = employer["total"]
    result.employer_cost = calc.money(result.gross_salary + employer["total"])

    await session.commit()
    await session.refresh(result)
    employees = await _employees_by_id(session, [employee_id])
    return _result_out(result, employees)


# ---------------------------------------------------------------- payslip templates

@router.post("/payslip-templates", response_model=PayslipTemplateResponse, status_code=201)
async def create_payslip_template(data: PayslipTemplateCreate, session: AsyncSession = Depends(get_session)):
    if data.is_default:
        await session.execute(
            update(PayslipTemplate)
            .where(PayslipTemplate.organization_id == data.organization_id, PayslipTemplate.is_default.is_(True))
            .values(is_default=False)
        )
    template = PayslipTemplate(**data.model_dump())
    session.add(template)
    await session.commit()
    await session.refresh(template)
    return template


@router.get("/payslip-templates", response_model=list[PayslipTemplateResponse])
async def list_payslip_templates(organization_id: UUID, session: AsyncSession = Depends(get_session)):
    statement = select(PayslipTemplate).where(PayslipTemplate.organization_id == organization_id, PayslipTemplate.is_deleted.is_(False)).order_by(PayslipTemplate.created_at.desc())
    return list(await session.scalars(statement))


async def _default_layout(session: AsyncSession, organization_id: UUID) -> dict:
    template = await session.scalar(
        select(PayslipTemplate)
        .where(PayslipTemplate.organization_id == organization_id, PayslipTemplate.is_default.is_(True), PayslipTemplate.is_deleted.is_(False))
        .order_by(PayslipTemplate.created_at.desc())
        .limit(1)
    )
    return template.layout if template else {}


# ---------------------------------------------------------------- payslips

async def _render_for(session: AsyncSession, employee: Employee, result: PayrollRunResult, layout: dict) -> bytes:
    organization = await session.get(Organization, result.organization_id)
    if organization is None:
        raise HTTPException(status_code=404, detail="Company not found")
    return render_payslip(
        employee=employee, result=result, organization=organization,
        components=result.components, layout=layout,
    )


@router.get("/runs/{payroll_run_id}/payslip/{employee_id}")
async def download_payslip(payroll_run_id: UUID, employee_id: UUID, session: AsyncSession = Depends(get_session)):
    """Payslip using the organization's default saved template."""
    employee = await session.get(Employee, employee_id)
    result = await session.scalar(select(PayrollRunResult).where(
        PayrollRunResult.payroll_run_id == payroll_run_id,
        PayrollRunResult.employee_id == employee_id,
        PayrollRunResult.is_deleted.is_(False),
    ))
    if employee is None or result is None:
        raise HTTPException(status_code=404, detail="Payslip or payroll result not found")
    layout = await _default_layout(session, result.organization_id)
    pdf = await _render_for(session, employee, result, layout)
    return Response(content=pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="payslip-{employee.employee_number}.pdf"'})


@router.post("/runs/{payroll_run_id}/payslip/{employee_id}")
async def download_payslip_with_layout(payroll_run_id: UUID, employee_id: UUID, layout: PayslipLayout, session: AsyncSession = Depends(get_session)):
    """Payslip rendered with the layout sent by the screen (so the PDF matches the preview)."""
    employee = await session.get(Employee, employee_id)
    result = await session.scalar(select(PayrollRunResult).where(
        PayrollRunResult.payroll_run_id == payroll_run_id,
        PayrollRunResult.employee_id == employee_id,
        PayrollRunResult.is_deleted.is_(False),
    ))
    if employee is None or result is None:
        raise HTTPException(status_code=404, detail="Payslip or payroll result not found")
    pdf = await _render_for(session, employee, result, layout.model_dump())
    return Response(content=pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="payslip-{employee.employee_number}.pdf"'})


async def _bulk_zip(session: AsyncSession, payroll_run_id: UUID, layout: dict) -> Response:
    results = list(await session.scalars(select(PayrollRunResult).where(
        PayrollRunResult.payroll_run_id == payroll_run_id,
        PayrollRunResult.is_deleted.is_(False),
    )))
    if not results:
        raise HTTPException(status_code=404, detail="No payroll results for this run")
    employees = await _employees_by_id(session, [row.employee_id for row in results])
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zip_file:
        for result in results:
            employee = employees.get(result.employee_id)
            if employee:
                zip_file.writestr(f"payslip-{employee.employee_number}.pdf", await _render_for(session, employee, result, layout))
    archive.seek(0)
    return Response(content=archive.getvalue(), media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="payslips-{payroll_run_id}.zip"'})


@router.get("/runs/{payroll_run_id}/payslips-bulk")
async def download_bulk_payslips(payroll_run_id: UUID, session: AsyncSession = Depends(get_session)):
    result = await session.scalar(select(PayrollRunResult.organization_id).where(PayrollRunResult.payroll_run_id == payroll_run_id).limit(1))
    if result is None:
        raise HTTPException(status_code=404, detail="No payroll results for this run")
    return await _bulk_zip(session, payroll_run_id, await _default_layout(session, result))


@router.post("/runs/{payroll_run_id}/payslips-bulk")
async def download_bulk_payslips_with_layout(payroll_run_id: UUID, layout: PayslipLayout, session: AsyncSession = Depends(get_session)):
    return await _bulk_zip(session, payroll_run_id, layout.model_dump())


# ---------------------------------------------------------------- comparison baseline

@router.get("/compensation-baseline")
async def compensation_baseline(
    organization_id: UUID,
    month: int = Query(ge=1, le=12),
    year: int = Query(ge=2000, le=2100),
    session: AsyncSession = Depends(get_session),
):
    """What each employee should receive from the compensation master alone for a full month,
    with no attendance adjustments and no monthly inputs. Comparisons measure against this."""
    calendar_days = calendar.monthrange(year, month)[1]
    period_end = date(year, month, calendar_days)
    rates = await compensation_service.rates_for(session, organization_id)
    employees = list(await session.scalars(select(Employee).where(
        Employee.organization_id == organization_id, Employee.is_deleted.is_(False), Employee.approval_status == "approved",
    )))
    compensation_rows = await session.scalars(
        select(EmployeeCompensation)
        .where(EmployeeCompensation.organization_id == organization_id, EmployeeCompensation.effective_from <= period_end, EmployeeCompensation.is_deleted.is_(False))
        .order_by(EmployeeCompensation.effective_from)
    )
    current: dict[UUID, EmployeeCompensation] = {}
    for row in compensation_rows:
        current[row.employee_id] = row

    rows = []
    zero = Decimal("0")
    for employee in employees:
        compensation = current.get(employee.id)
        if compensation is None:
            rows.append({"employee_id": str(employee.id), "has_compensation": False, "gross": "0.00", "net": "0.00", "employer_cost": "0.00"})
            continue
        salary = calc.compute_salary(
            calendar_days=calendar_days, payable=Decimal(calendar_days),
            basic=calc.to_decimal(compensation.basic_salary), hra=calc.to_decimal(compensation.hra),
            allowances=calc.to_decimal(compensation.allowances), overtime=zero, incentives=zero, bonus=zero, arrears=zero,
            tds=zero, salary_advance=zero, loan_recovery=zero, other_deductions=zero,
            pf_applicable=employee.pf_applicable, esi_applicable=employee.esi_applicable, rates=rates,
        )
        rows.append({
            "employee_id": str(employee.id), "has_compensation": True,
            "gross": str(salary["gross"]), "employee_pf": str(salary["employee_pf"]), "employee_esi": str(salary["employee_esi"]),
            "professional_tax": str(salary["professional_tax"]), "net": str(salary["net"]),
            "employer_contributions": str(salary["employer_contributions"]), "employer_cost": str(salary["employer_cost"]),
        })
    return rows
