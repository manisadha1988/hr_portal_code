from datetime import date, datetime, timezone
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError
from app.models.audit import AuditTrail
from app.models.compensation import EmployeeCompensation
from app.models.employee import Employee
from app.models.organization import Organization
from app.repositories.employee_repository import EmployeeRepository
from app.schemas.employee import EmployeeCreate, EmployeeUpdate, SalaryInput, REQUIRED_LABELS
from app.services.compensation_service import breakdown_text, derive, rates_for
from app.services.employee_setup_service import MASTER_FIELDS, EmployeeSetupService

# Columns that are never written from the form.
NON_COLUMN_FIELDS = {"organization_id", "salary"}
# Any of these changing means HR must verify the bank details again. The first four are needed for approval.
BANK_FIELDS = ("account_holder_name", "bank_name", "bank_branch", "account_number", "ifsc_code")
BANK_REQUIRED = ("account_holder_name", "bank_name", "account_number", "ifsc_code")
STATUTORY_FIELDS = (("pan", "PAN"), ("uan", "UAN"), ("esi_ip_number", "ESI IP number"))
DEFAULT_TRUE_FLAGS = ("pf_applicable", "esi_applicable")

def _tracked_fields() -> tuple[str, ...]:
    columns = [column.key for column in Employee.__table__.columns]
    skip = {"id", "created_at", "updated_at", "is_deleted", "organization_id", "approval_status", "approved_at", "approved_by"}
    return tuple(name for name in columns if name not in skip)


TRACKED = _tracked_fields()


def serialize(value):
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, UUID):
        return str(value)
    return value


def add_months(start: date, months: int) -> date:
    month_index = start.month - 1 + months
    year = start.year + month_index // 12
    month = month_index % 12 + 1
    # Clamp the day for short months (31 Jan + 1 month = 28/29 Feb).
    for day in (start.day, 30, 29, 28):
        try:
            return date(year, month, day)
        except ValueError:
            continue
    raise ValueError("invalid date")


async def allocate_employee_number(session: AsyncSession, organization_id: UUID) -> str:
    """Hands out the next Employee ID for a company, e.g. EMP-1002.

    The company row is locked while the counter moves, so two concurrent creates cannot get the same number.
    Numbers are never reused, even after an employee is deleted.
    """
    organization = await session.scalar(select(Organization).where(Organization.id == organization_id).with_for_update())
    if organization is None:
        raise NotFoundError("Company not found")
    prefix = organization.employee_id_prefix or ""
    digits = organization.employee_id_digits or 4
    while True:
        number = f"{prefix}{str(organization.employee_id_next).zfill(digits)}"
        organization.employee_id_next += 1
        taken = await session.scalar(select(Employee.id).where(
            Employee.organization_id == organization_id, Employee.employee_number == number,
        ).limit(1))
        if taken is None:
            return number


class EmployeeService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.repository = EmployeeRepository(session)

    # ------------------------------------------------------------------ reads

    async def get(self, employee_id: UUID) -> Employee:
        employee = await self.repository.get(employee_id)
        if employee is None or employee.is_deleted:
            raise NotFoundError("Employee not found")
        return employee

    async def list(self, limit: int = 50, offset: int = 0, organization_id: UUID | None = None, approval_status: str | None = None) -> list[Employee]:
        return await self.repository.list(limit, offset, organization_id=organization_id, approval_status=approval_status)

    async def current_salary(self, employee: Employee) -> EmployeeCompensation | None:
        return await self.session.scalar(
            select(EmployeeCompensation)
            .where(EmployeeCompensation.employee_id == employee.id, EmployeeCompensation.is_deleted.is_(False))
            .order_by(EmployeeCompensation.effective_from.desc())
            .limit(1)
        )

    async def history(self, employee_id: UUID) -> list[AuditTrail]:
        return list(await self.session.scalars(
            select(AuditTrail)
            .where(AuditTrail.entity_type == "employee", AuditTrail.entity_id == str(employee_id))
            .order_by(AuditTrail.created_at.desc())
            .limit(200)
        ))

    # ------------------------------------------------------------------ writes

    async def create(self, data: EmployeeCreate, actor: str | None = None) -> Employee:
        values = data.model_dump(exclude=NON_COLUMN_FIELDS)
        setup = EmployeeSetupService(self.session)
        for kind, field in MASTER_FIELDS.items():
            if values.get(field):
                values[field] = await setup.resolve(data.organization_id, kind, values[field])
        await self._check_unique(data.organization_id, values)
        values["employee_number"] = await allocate_employee_number(self.session, data.organization_id)

        for flag in DEFAULT_TRUE_FLAGS:
            if values.get(flag) is None:
                values[flag] = False  # PF and ESI are opt-in at creation
        values["bank_verified"] = bool(values.get("bank_verified"))
        values["status"] = values.get("status") or "active"
        if values.get("confirmation_date") is None and values.get("probation_months") is not None:
            values["confirmation_date"] = add_months(values["hire_date"], values["probation_months"])

        employee = Employee(organization_id=data.organization_id, approval_status="pending", **values)
        await self.repository.create(employee)
        if data.salary is not None:
            await self._set_salary(employee, data.salary, actor)
        await self._audit(employee, "create", actor, before=None, after={key: serialize(getattr(employee, key)) for key in TRACKED})
        return employee

    async def update(self, employee: Employee, data: EmployeeUpdate, actor: str | None = None) -> Employee:
        changes = data.model_dump(exclude_unset=True, exclude=NON_COLUMN_FIELDS)
        for flag in DEFAULT_TRUE_FLAGS + ("bank_verified",):
            if flag in changes and changes[flag] is None:
                del changes[flag]
        setup = EmployeeSetupService(self.session)
        for kind, field in MASTER_FIELDS.items():
            if changes.get(field):
                changes[field] = await setup.resolve(employee.organization_id, kind, changes[field])
        await self._check_unique(employee.organization_id, changes, exclude_id=employee.id)

        before = {key: serialize(getattr(employee, key)) for key in TRACKED}
        for key, value in changes.items():
            setattr(employee, key, value)
        # Any change to bank details needs HR to verify them again, unless the same update verifies them.
        if any(key in changes for key in BANK_FIELDS) and "bank_verified" not in changes:
            employee.bank_verified = False
        if "confirmation_date" not in changes and "probation_months" in changes and changes["probation_months"] is not None:
            employee.confirmation_date = add_months(employee.hire_date, changes["probation_months"])

        after = {key: serialize(getattr(employee, key)) for key in TRACKED}
        diff_before = {key: before[key] for key in TRACKED if before[key] != after[key]}
        diff_after = {key: after[key] for key in TRACKED if before[key] != after[key]}
        if diff_after:
            await self._audit(employee, "update", actor, before=diff_before, after=diff_after)

        if data.salary is not None:
            await self._set_salary(employee, data.salary, actor)
        return employee

    async def delete(self, employee: Employee, actor: str | None = None) -> None:
        employee.is_deleted = True
        await self._audit(employee, "delete", actor, before={"employee_number": employee.employee_number}, after=None)

    async def approve(self, employee: Employee, actor: str | None = None) -> Employee:
        if employee.approval_status == "approved":
            raise ConflictError("This employee is already approved")
        blockers = [item["label"] for item in await self.checklist(employee) if not item["ok"]]
        if blockers:
            raise ConflictError("Cannot approve yet: " + "; ".join(blockers))
        employee.approval_status = "approved"
        employee.approved_at = datetime.now(timezone.utc)
        employee.approved_by = actor or None
        await self._audit(employee, "approve", actor, before={"approval_status": "pending"}, after={"approval_status": "approved"})
        return employee

    async def checklist(self, employee: Employee) -> list[dict]:
        """What must be true before an HR admin can approve the profile. Each item lists what is still missing."""
        def missing(names: tuple[str, ...]) -> list[str]:
            return [LABELS[name] for name in names if getattr(employee, name) in (None, "")]

        personal = missing(("date_of_birth", "gender", "mobile_number", "permanent_address", "emergency_contact_name", "emergency_contact_phone"))
        employment = missing(("branch", "department", "designation", "employment_type", "work_location"))
        statutory = missing(("pan",))
        if employee.pf_applicable and not employee.uan:
            statutory.append("UAN (PF applies)")
        if employee.esi_applicable and not employee.esi_ip_number:
            statutory.append("ESI IP number (ESI applies)")
        bank = missing(BANK_REQUIRED)
        if not employee.bank_verified:
            bank.append("Bank details verified by HR")
        salary = [] if await self.current_salary(employee) is not None else ["Salary structure"]

        def item(key: str, label: str, gaps: list[str]) -> dict:
            return {"key": key, "label": label, "ok": not gaps, "missing": gaps}

        return [
            item("personal", "Personal details", personal),
            item("employment", "Employment details", employment),
            item("statutory", "PAN, PF and ESI", statutory),
            item("bank", "Bank details", bank),
            item("salary", "Salary structure", salary),
        ]

    # ------------------------------------------------------------------ helpers

    async def _check_unique(self, organization_id: UUID, values: dict, exclude_id: UUID | None = None) -> None:
        if values.get("email"):
            other = await self.repository.get_by_email(str(values["email"]))
            if other is not None and other.id != exclude_id:
                raise ConflictError("An employee with this email already exists")

        organization = await self.session.get(Organization, organization_id)
        if organization is not None and not organization.enforce_statutory_uniqueness:
            return
        for field, label in STATUTORY_FIELDS:
            value = values.get(field)
            if not value:
                continue
            statement = select(Employee).where(
                Employee.organization_id == organization_id, getattr(Employee, field) == value, Employee.is_deleted.is_(False),
            )
            if exclude_id is not None:
                statement = statement.where(Employee.id != exclude_id)
            other = await self.session.scalar(statement.limit(1))
            if other is not None:
                raise ConflictError(f"{label} {value} is already used by {other.first_name} {other.last_name} ({other.employee_number})")

    async def _set_salary(self, employee: Employee, salary: SalaryInput, actor: str | None) -> None:
        effective = salary.effective_from or employee.hire_date
        rates = await rates_for(self.session, employee.organization_id)
        derived = derive(salary.monthly_ctc, bool(employee.pf_applicable), bool(employee.esi_applicable), rates)
        values = {
            "monthly_ctc": derived["monthly_ctc"],
            "basic_salary": derived["basic"],
            "hra": derived["hra"],
            "allowances": derived["special_allowance"],
            "ctc_annual": money_ctc_annual(derived["monthly_ctc"]),
            "breakdown": breakdown_text(derived),
        }
        latest = await self.current_salary(employee)
        if latest is not None and latest.effective_from == effective:
            existing = latest
        else:
            existing = await self.session.scalar(select(EmployeeCompensation).where(
                EmployeeCompensation.employee_id == employee.id, EmployeeCompensation.effective_from == effective,
            ))

        if existing is not None:
            current = {key: getattr(existing, key) for key in values}
            if all(_same(current[key], values[key]) for key in values if key != "breakdown"):
                return
            if employee.approval_status == "approved":
                # Approved salary is permanent master data. A change needs a new effective date.
                raise ConflictError(f"A salary revision already exists for {effective.isoformat()}. Use a later effective date to revise an approved employee's salary.")
            before = {key: serialize(current[key]) for key in ("monthly_ctc", "basic_salary", "hra", "allowances")}
            for key, value in values.items():
                setattr(existing, key, value)
            await self._audit_salary(employee, actor, before, {key: serialize(values[key]) for key in before}, effective)
            return

        revision = EmployeeCompensation(organization_id=employee.organization_id, employee_id=employee.id, effective_from=effective, **values)
        self.session.add(revision)
        await self.session.flush()
        before = {key: serialize(getattr(latest, key)) for key in ("monthly_ctc", "basic_salary", "hra", "allowances")} if latest is not None else None
        await self._audit_salary(employee, actor, before, {key: serialize(values[key]) for key in ("monthly_ctc", "basic_salary", "hra", "allowances")}, effective)

    async def _audit_salary(self, employee: Employee, actor: str | None, before: dict | None, after: dict, effective: date) -> None:
        after = {"effective_from": effective.isoformat(), **after}
        await self._audit(employee, "salary_revision", actor, before=before, after=after)

    async def _audit(self, employee: Employee, action: str, actor: str | None, before: dict | None, after: dict | None) -> None:
        self.session.add(AuditTrail(
            entity_type="employee", entity_id=str(employee.id), action=action, actor_id=actor,
            before_data=before, after_data=after,
        ))


LABELS = {
    **REQUIRED_LABELS,
    "permanent_address": "Permanent address",
    "emergency_contact_name": "Emergency contact name",
    "emergency_contact_phone": "Emergency contact phone",
    "account_holder_name": "Account holder name",
    "bank_name": "Bank name",
    "account_number": "Account number",
    "ifsc_code": "IFSC code",
    "pan": "PAN",
    "bank_branch": "Bank branch",
}


def money_ctc_annual(monthly: Decimal) -> Decimal:
    return (monthly * 12).quantize(Decimal("0.01"))


def _same(a, b) -> bool:
    if a is None or b is None:
        return (a or 0) == (b or 0)
    return Decimal(str(a)) == Decimal(str(b))
