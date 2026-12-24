"""Bulk employee import: one column definition drives both the downloadable template and the parser."""

import csv
import io
import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from openpyxl import Workbook, load_workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation
from pydantic import ValidationError

from app.schemas.employee import EMPLOYEE_STATUSES, EMPLOYMENT_TYPES, GENDERS

MAX_ROWS = 2000
TEMPLATE_ROWS = 2000

GROUP_COLORS = {
    "Personal": "DBEAFE",
    "Employment": "DCFCE7",
    "Statutory": "FEF3C7",
    "Bank": "FCE7F3",
    "Salary": "EDE9FE",
}


@dataclass(frozen=True)
class Column:
    key: str          # attribute the value is written to (employee field, or a salary/manager helper)
    label: str        # header shown in the template
    group: str
    kind: str         # text | date | number | bool | choice | manager
    required: bool = False
    fmt: str = ""     # human-readable format hint for the instructions sheet
    choices: tuple[str, ...] = ()
    text_format: bool = False  # store as text in Excel so leading zeros and long numbers survive
    example: Any = None


COLUMNS: tuple[Column, ...] = (
    Column("first_name", "First name", "Personal", "text", True, "Up to 100 characters", example="Asha"),
    Column("last_name", "Last name", "Personal", "text", True, "Up to 100 characters", example="Rao"),
    Column("email", "Email ID", "Personal", "text", True, "Valid email, unique in the system", example="asha.rao@example.com"),
    Column("date_of_birth", "Date of birth", "Personal", "date", True, "DD-MM-YYYY. Must be 18 or older on the date of joining", example="14-03-1992"),
    Column("gender", "Gender", "Personal", "choice", True, "Male, Female or Other", choices=GENDERS, example="Female"),
    Column("mobile_number", "Mobile number", "Personal", "text", True, "10 digits, no country code", text_format=True, example="9876543210"),
    Column("permanent_address", "Permanent address", "Personal", "text", False, "Free text", example="12 MG Road, Bengaluru 560001"),
    Column("communication_address", "Communication address", "Personal", "text", False, "Free text", example="Flat 4B, Indiranagar, Bengaluru 560038"),
    Column("emergency_contact_name", "Emergency contact name", "Personal", "text", False, "Up to 100 characters", example="Ravi Rao"),
    Column("emergency_contact_relation", "Emergency contact relation", "Personal", "text", False, "e.g. Spouse, Father", example="Spouse"),
    Column("emergency_contact_phone", "Emergency contact phone", "Personal", "text", False, "10 digits", text_format=True, example="9123456780"),

    Column("branch", "Branch", "Employment", "text", True, "Must match an entry in Employees → Setup", example="Bengaluru HQ"),
    Column("department", "Department", "Employment", "text", True, "Must match an entry in Employees → Setup", example="Engineering"),
    Column("designation", "Designation", "Employment", "text", True, "Must match an entry in Employees → Setup", example="Software Engineer"),
    Column("employment_type", "Employment type", "Employment", "choice", True, "Permanent, Contract, Intern, Consultant or Temporary", choices=EMPLOYMENT_TYPES, example="Permanent"),
    Column("work_location", "Work location", "Employment", "text", True, "Must match an entry in Employees → Setup", example="Bengaluru"),
    Column("hire_date", "Date of joining", "Employment", "date", True, "DD-MM-YYYY", example="15-01-2026"),
    Column("reporting_manager", "Reporting manager", "Employment", "manager", False, "Employee ID or Email ID of a profile already in the company, or of an earlier row in this file", example="EMP-1000"),
    Column("probation_months", "Probation (months)", "Employment", "number", False, "0 to 24. Confirmation date is worked out from this unless given", example="6"),
    Column("confirmation_date", "Confirmation date", "Employment", "date", False, "DD-MM-YYYY", example="15-07-2026"),
    Column("notice_period_days", "Notice period (days)", "Employment", "number", False, "0 to 365", example="60"),
    Column("status", "Employee status", "Employment", "choice", False, "active, on_probation, on_notice, inactive or exited", choices=EMPLOYEE_STATUSES, example="on_probation"),

    Column("pan", "PAN", "Statutory", "text", True, "Format ABCDE1234F. Required for TDS", text_format=True, example="ABCDE1234F"),
    Column("uan", "UAN", "Statutory", "text", False, "12 digits. Required when PF applies", text_format=True, example="100123456789"),
    Column("pf_number", "PF membership number", "Statutory", "text", False, "Up to 30 characters", text_format=True, example="KA/BNG/12345/001"),
    Column("pf_applicable", "PF applicable", "Statutory", "bool", False, "Yes or No. Blank means Yes", choices=("Yes", "No"), example="Yes"),
    Column("esi_ip_number", "ESI IP number", "Statutory", "text", False, "10 digits. Required when ESI applies", text_format=True, example="1234567890"),
    Column("esi_applicable", "ESI applicable", "Statutory", "bool", False, "Yes or No. Blank means Yes", choices=("Yes", "No"), example="Yes"),

    Column("account_holder_name", "Account holder name", "Bank", "text", False, "As on the bank account", example="Asha Rao"),
    Column("bank_name", "Bank name", "Bank", "text", False, "Up to 100 characters", example="HDFC Bank"),
    Column("bank_branch", "Bank branch", "Bank", "text", False, "Up to 100 characters", example="Indiranagar"),
    Column("account_number", "Account number", "Bank", "text", False, "6 to 18 digits", text_format=True, example="50100123456789"),
    Column("ifsc_code", "IFSC code", "Bank", "text", False, "Format HDFC0001234", text_format=True, example="HDFC0001234"),
    Column("bank_verified", "Bank verified", "Bank", "bool", False, "Yes once HR has checked the bank details. Blank means No", choices=("Yes", "No"), example="No"),

    Column("salary_effective_from", "Salary effective date", "Salary", "date", False, "DD-MM-YYYY. Blank uses the date of joining", example="15-01-2026"),
    Column("monthly_ctc", "Monthly CTC", "Salary", "number", False, "Monthly CTC in INR. Gross, basic, HRA and allowances are worked out from it using the company's rates", example="60000"),
)

# Friendly labels and snake_case keys both work as headers, so files exported from other tools still import.
_LABEL_INDEX: dict[str, Column] = {}
for _column in COLUMNS:
    for _name in (_column.label, _column.key):
        _LABEL_INDEX[re.sub(r"[^a-z0-9]+", "_", _name.lower()).strip("_")] = _column

SALARY_KEYS = ("salary_effective_from", "monthly_ctc")
FIELD_LABELS = {column.key: column.label for column in COLUMNS}


def normalize_header(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(value or "").replace("*", "").lower()).strip("_")


def map_headers(headers: list[Any]) -> tuple[dict[int, Column], list[str], list[str]]:
    """Returns (column index -> definition, unknown header names, required labels that are missing)."""
    mapping: dict[int, Column] = {}
    unknown: list[str] = []
    for index, raw in enumerate(headers):
        if raw is None or str(raw).strip() == "":
            continue
        column = _LABEL_INDEX.get(normalize_header(raw))
        if column is None:
            unknown.append(str(raw).strip())
        else:
            mapping[index] = column
    present = {column.key for column in mapping.values()}
    missing = [column.label for column in COLUMNS if column.required and column.key not in present]
    return mapping, unknown, missing


def _text(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    if isinstance(value, int):
        return str(value)
    text = str(value).strip()
    return text or None


_DATE_FORMATS = ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y", "%d-%b-%Y", "%d %b %Y", "%d-%B-%Y")


def _date(value: Any) -> date | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value).strip()
    for pattern in _DATE_FORMATS:
        try:
            return datetime.strptime(text, pattern).date()
        except ValueError:
            continue
    raise ValueError(f"'{text}' is not a date. Use DD-MM-YYYY")


def _number(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    if isinstance(value, (int, float, Decimal)):
        return Decimal(str(value))
    text = str(value).replace(",", "").replace("₹", "").strip()
    if not text:
        return None
    try:
        return Decimal(text)
    except InvalidOperation as exc:
        raise ValueError(f"'{value}' is not a number") from exc


def _bool(value: Any) -> bool | None:
    if value is None or value == "":
        return None
    text = str(value).strip().lower()
    if text in ("yes", "y", "true", "1"):
        return True
    if text in ("no", "n", "false", "0"):
        return False
    raise ValueError(f"'{value}' must be Yes or No")


def _convert(column: Column, value: Any) -> Any:
    if column.kind == "date":
        return _date(value)
    if column.kind == "number":
        return _number(value)
    if column.kind == "bool":
        return _bool(value)
    return _text(value)


def build_row(mapping: dict[int, Column], cells: list[Any]) -> tuple[dict[str, Any], list[str]]:
    """Turn one spreadsheet row into a payload for the employee schema. Returns (payload, cell errors)."""
    payload: dict[str, Any] = {}
    errors: list[str] = []
    for index, column in mapping.items():
        raw = cells[index] if index < len(cells) else None
        try:
            payload[column.key] = _convert(column, raw)
        except ValueError as exc:
            errors.append(f"{column.label}: {exc}")
    return payload, errors


def salary_from(payload: dict[str, Any], hire_date: date | None) -> dict[str, Any] | None:
    if payload.get("monthly_ctc") in (None, ""):
        return None
    return {"effective_from": payload.get("salary_effective_from") or hire_date, "monthly_ctc": payload["monthly_ctc"]}


def schema_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Drop import-only helpers so the rest maps directly onto EmployeeCreate fields."""
    result = {key: value for key, value in payload.items() if key not in SALARY_KEYS and key != "reporting_manager"}
    for flag in ("pf_applicable", "esi_applicable", "bank_verified"):
        if result.get(flag) is None:
            result.pop(flag, None)
    return result


def explain(error: ValidationError) -> str:
    """Readable one-line reasons for a row, using the spreadsheet labels."""
    reasons = []
    for item in error.errors():
        loc = item.get("loc") or ()
        message = str(item.get("msg", "invalid")).replace("Value error, ", "")
        field = loc[0] if loc else None
        if field in FIELD_LABELS:
            reasons.append(f"{FIELD_LABELS[field]}: {message}")
        elif field == "salary":
            reasons.append(f"Salary: {message}")
        else:
            reasons.append(message)
    return "; ".join(dict.fromkeys(reasons))


def read_rows(filename: str, content: bytes) -> tuple[list[Any], list[tuple[int, list[Any]]]]:
    """Returns (header cells, [(spreadsheet row number, cells)]) for an XLSX or CSV file. Blank rows are dropped."""
    if filename.endswith(".csv"):
        text = content.decode("utf-8-sig")
        grid = [list(row) for row in csv.reader(io.StringIO(text))]
    else:
        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        sheet = workbook["Employees"] if "Employees" in workbook.sheetnames else workbook.active
        grid = [list(row) for row in sheet.iter_rows(values_only=True)]
    if not grid:
        return [], []
    header = grid[0]
    rows = [(index, row) for index, row in enumerate(grid[1:], start=2) if any(cell not in (None, "") for cell in row)]
    return header, rows


def build_template() -> io.BytesIO:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Employees"
    header_font = Font(bold=True, color="0F172A")
    for index, column in enumerate(COLUMNS, start=1):
        label = f"{column.label} *" if column.required else column.label
        cell = sheet.cell(row=1, column=index, value=label)
        cell.font = header_font
        cell.fill = PatternFill("solid", fgColor=GROUP_COLORS[column.group])
        cell.alignment = Alignment(wrap_text=True, vertical="center")
        cell.comment = Comment(f"{column.group}. {column.fmt}".strip(), "HR Portal")
        sheet.column_dimensions[cell.column_letter].width = max(18, min(34, len(label) + 4))
        if column.text_format:
            for row in range(2, TEMPLATE_ROWS + 1):
                sheet.cell(row=row, column=index).number_format = "@"
        elif column.kind == "date":
            for row in range(2, TEMPLATE_ROWS + 1):
                sheet.cell(row=row, column=index).number_format = "DD-MM-YYYY"
        if column.choices:
            validation = DataValidation(type="list", formula1='"' + ",".join(column.choices) + '"', allow_blank=True)
            validation.error = f"Choose one of: {', '.join(column.choices)}"
            validation.errorTitle = "Invalid value"
            sheet.add_data_validation(validation)
            letter = sheet.cell(row=1, column=index).column_letter
            validation.add(f"{letter}2:{letter}{TEMPLATE_ROWS}")
    sample = [column.example for column in COLUMNS]
    for index, value in enumerate(sample, start=1):
        sheet.cell(row=2, column=index, value=value)
    sheet.row_dimensions[1].height = 42
    sheet.freeze_panes = "B2"
    sheet.auto_filter.ref = f"A1:{sheet.cell(row=1, column=len(COLUMNS)).column_letter}1"

    notes = workbook.create_sheet("Instructions")
    notes.append(["Column", "Required", "Group", "Format and allowed values"])
    for cell in notes[1]:
        cell.font = Font(bold=True)
    for column in COLUMNS:
        notes.append([column.label, "Yes" if column.required else "No", column.group, column.fmt])
    notes.append([])
    notes.append(["How to use", "", "", "Keep row 1 as the header. Delete the sample row (row 2) or overwrite it. Rows that fail are listed with the reason and the rest still import."])
    notes.append(["Approval", "", "", "Imported profiles start as pending approval. An HR admin approves each one once personal, statutory, bank and salary details are complete."])
    notes.append(["Employee ID", "", "", "Generated automatically for the company when each row is imported. Do not add this column."])
    notes.append(["Duplicates", "", "", "Email ID must be unique in the system. PAN, UAN and ESI IP number must be unique in the company. Duplicates are skipped."])
    notes.column_dimensions["A"].width = 30
    notes.column_dimensions["B"].width = 10
    notes.column_dimensions["C"].width = 14
    notes.column_dimensions["D"].width = 90
    for row in notes.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = Alignment(wrap_text=True, vertical="top")

    stream = io.BytesIO()
    workbook.save(stream)
    stream.seek(0)
    return stream
