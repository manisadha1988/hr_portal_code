import io
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError
from app.db.session import get_session
from app.models.employee import Employee
from app.models.organization import Organization
from app.schemas.employee import (
    EMPLOYEE_STATUSES,
    EMPLOYMENT_TYPES,
    GENDERS,
    EmployeeApprove,
    EmployeeBulkCreate,
    EmployeeCreate,
    EmployeeDetailResponse,
    EmployeeResponse,
    EmployeeUpdate,
    SalaryRevisionResponse,
)
from app.services import employee_import as importer
from app.services.employee_service import EmployeeService
from app.services.employee_setup_service import EmployeeSetupService
from app.core.exceptions import DomainError

router = APIRouter(prefix="/employees", tags=["employees"])

MAX_UPLOAD_BYTES = 5 * 1024 * 1024
XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


async def _detail(service: EmployeeService, employee: Employee) -> EmployeeDetailResponse:
    checklist = await service.checklist(employee)
    salary = await service.current_salary(employee)
    return EmployeeDetailResponse(
        **EmployeeResponse.model_validate(employee).model_dump(),
        salary=SalaryRevisionResponse.model_validate(salary) if salary else None,
        checklist=checklist,
        ready_to_approve=all(item["ok"] for item in checklist),
    )


# Static routes are declared before /{employee_id} so they are not read as ids.

@router.get("/options")
async def employee_options(organization_id: UUID, session: AsyncSession = Depends(get_session)):
    """Choices for the employee form: the company's active Setup entries, plus the fixed lists."""
    setup = await EmployeeSetupService(session).active_names(organization_id)
    return {
        "branches": setup["branch"],
        "departments": setup["department"],
        "designations": setup["designation"],
        "work_locations": setup["work_location"],
        "genders": list(GENDERS),
        "employment_types": list(EMPLOYMENT_TYPES),
        "statuses": list(EMPLOYEE_STATUSES),
    }


@router.get("/template/download")
async def download_employee_template():
    return StreamingResponse(
        importer.build_template(),
        media_type=XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": "attachment; filename=employee_import_template.xlsx"},
    )


@router.post("/bulk-upload")
async def bulk_upload_employees(
    organization_id: UUID = Form(...),
    file: UploadFile = File(...),
    session: AsyncSession = Depends(get_session),
):
    """Imports employees from an XLSX or CSV file. Valid rows are saved as pending approval; invalid rows are reported with reasons."""
    filename = (file.filename or "").lower()
    if not filename.endswith((".xlsx", ".csv")):
        raise HTTPException(status_code=400, detail="Upload an .xlsx or .csv file. Use the template to get the right columns.")
    content = await file.read()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="The file is larger than 5 MB. Split it into smaller files.")
    if await session.get(Organization, organization_id) is None:
        raise HTTPException(status_code=404, detail="Company not found")

    try:
        header, rows = importer.read_rows(filename, content)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="This file could not be read. Save it as .xlsx or .csv and try again.") from exc
    if not header:
        raise HTTPException(status_code=400, detail="The file is empty.")
    mapping, unknown, missing = importer.map_headers(list(header))
    if missing:
        raise HTTPException(status_code=400, detail=f"Missing required column(s): {', '.join(missing)}. Download the template to see the expected headers.")
    if len(rows) > importer.MAX_ROWS:
        raise HTTPException(status_code=400, detail=f"A file can hold at most {importer.MAX_ROWS} employees. This one has {len(rows)}.")

    service = EmployeeService(session)
    # A reporting manager can be named by Employee ID or Email ID, both looked up in lower case.
    managers: dict[str, UUID] = {}
    for row in await session.scalars(select(Employee).where(Employee.organization_id == organization_id, Employee.is_deleted.is_(False))):
        managers[row.employee_number.lower()] = row.id
        managers[row.email.lower()] = row.id
    seen: dict[str, set[str]] = {"email": set(), "pan": set(), "uan": set(), "esi_ip_number": set()}
    labels = {"email": "Email ID", "pan": "PAN", "uan": "UAN", "esi_ip_number": "ESI IP number"}
    results: list[dict[str, object]] = []
    created = 0

    for row_number, cells in rows:
        payload, cell_errors = importer.build_row(mapping, cells)
        email = str(payload.get("email") or "").lower()
        name = " ".join(part for part in (payload.get("first_name"), payload.get("last_name")) if part)

        def record(status: str, reason: str, number: str = "") -> None:
            results.append({"row": row_number, "name": name, "employee_number": number, "email": email, "status": status, "reason": reason})

        if cell_errors:
            record("error", "; ".join(cell_errors))
            continue

        manager_ref = payload.get("reporting_manager")
        manager_id = None
        if manager_ref:
            manager_id = managers.get(str(manager_ref).lower())
            if manager_id is None:
                record("error", f"Reporting manager {manager_ref} is not in the system or earlier in this file")
                continue

        try:
            data = EmployeeCreate(
                organization_id=organization_id,
                reporting_manager_id=manager_id,
                salary=importer.salary_from(payload, payload.get("hire_date")),
                **importer.schema_payload(payload),
            )
        except ValidationError as exc:
            record("error", importer.explain(exc))
            continue

        clash = None
        for field, label in labels.items():
            value = getattr(data, field, None)
            if value and str(value).lower() in seen[field]:
                clash = f"{label} repeats an earlier row in this file"
                break
        if clash:
            record("duplicate", clash)
            continue

        try:
            employee = await service.create(data, actor=None)
        except DomainError as exc:
            record("duplicate" if isinstance(exc, ConflictError) else "error", str(exc))
            continue
        except Exception as exc:  # keep importing the remaining rows
            record("error", str(exc))
            continue

        created += 1
        managers[employee.employee_number.lower()] = employee.id
        managers[email] = employee.id
        for field in labels:
            value = getattr(data, field, None)
            if value:
                seen[field].add(str(value).lower())
        record("created", "Created, pending approval", employee.employee_number)

    await session.commit()
    return {
        "total": len(rows),
        "created": created,
        "duplicates": sum(1 for row in results if row["status"] == "duplicate"),
        "errors": sum(1 for row in results if row["status"] == "error"),
        "unknown_columns": unknown,
        "rows": results,
    }


@router.post("/bulk")
async def create_employees_bulk(data: EmployeeBulkCreate, session: AsyncSession = Depends(get_session)):
    service = EmployeeService(session)
    results = []
    created = 0

    for index, employee_data in enumerate(data.employees, start=1):
        employee_data.organization_id = data.organization_id
        try:
            employee = await service.create(employee_data)
            created += 1
            results.append({"row": index, "employee_number": employee.employee_number, "email": str(employee_data.email), "status": "created", "reason": "Created, pending approval"})
        except ConflictError as exc:
            results.append({"row": index, "employee_number": "", "email": str(employee_data.email), "status": "duplicate", "reason": str(exc)})
        except Exception as exc:
            results.append({"row": index, "employee_number": "", "email": str(employee_data.email), "status": "error", "reason": str(exc)})

    await session.commit()
    duplicates = sum(row["status"] == "duplicate" for row in results)
    errors = sum(row["status"] == "error" for row in results)
    return {"total": len(results), "created": created, "duplicates": duplicates, "errors": errors, "rows": results}


@router.post("", response_model=EmployeeDetailResponse, status_code=201)
async def create_employee(
    data: EmployeeCreate,
    actor: str | None = Header(default=None, alias="X-Actor"),
    session: AsyncSession = Depends(get_session),
):
    service = EmployeeService(session)
    employee = await service.create(data, actor)
    await session.commit()
    return await _detail(service, employee)


@router.get("", response_model=list[EmployeeResponse])
async def list_employees(
    organization_id: UUID | None = None,
    approval_status: Literal["pending", "approved"] | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    session: AsyncSession = Depends(get_session),
):
    return await EmployeeService(session).list(limit, offset, organization_id=organization_id, approval_status=approval_status)


@router.get("/{employee_id}", response_model=EmployeeDetailResponse)
async def get_employee(employee_id: UUID, session: AsyncSession = Depends(get_session)):
    service = EmployeeService(session)
    return await _detail(service, await service.get(employee_id))


@router.patch("/{employee_id}", response_model=EmployeeDetailResponse)
async def update_employee(
    employee_id: UUID,
    data: EmployeeUpdate,
    actor: str | None = Header(default=None, alias="X-Actor"),
    session: AsyncSession = Depends(get_session),
):
    service = EmployeeService(session)
    employee = await service.get(employee_id)
    await service.update(employee, data, actor)
    await session.commit()
    return await _detail(service, employee)


@router.post("/{employee_id}/approve", response_model=EmployeeDetailResponse)
async def approve_employee(
    employee_id: UUID,
    data: EmployeeApprove | None = None,
    session: AsyncSession = Depends(get_session),
):
    """Approves a profile once every checklist item is complete. Approved employees join payroll and attendance."""
    service = EmployeeService(session)
    employee = await service.get(employee_id)
    await service.approve(employee, data.approved_by if data else None)
    await session.commit()
    return await _detail(service, employee)


@router.get("/{employee_id}/history")
async def employee_history(employee_id: UUID, session: AsyncSession = Depends(get_session)):
    service = EmployeeService(session)
    await service.get(employee_id)
    rows = await service.history(employee_id)
    return [
        {
            "id": str(row.id), "action": row.action, "actor": row.actor_id,
            "at": row.created_at.isoformat() if row.created_at else None,
            "before": row.before_data, "after": row.after_data,
        }
        for row in rows
    ]


@router.delete("/{employee_id}", status_code=204)
async def delete_employee(
    employee_id: UUID,
    actor: str | None = Header(default=None, alias="X-Actor"),
    session: AsyncSession = Depends(get_session),
):
    service = EmployeeService(session)
    employee = await service.get(employee_id)
    await service.delete(employee, actor)
    await session.commit()
