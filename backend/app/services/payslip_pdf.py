"""Payslip PDF in the usual Indian monthly payslip layout.

Sections: company header with optional logo, employee and pay period details, attendance,
earnings and deductions side by side with gross and total deductions, net pay with the amount in
words, employer contributions for information, and a footer.
"""

import base64
import binascii
import calendar
import io
from decimal import Decimal
from itertools import zip_longest
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.services import payroll_calc as calc

PAYSLIP_FIELDS = [
    "Company logo", "Employee details", "Payable days", "LOP", "Earnings", "Deductions",
    "Employer contributions", "Net pay in words", "Footer",
]

INK = colors.HexColor("#0F172A")
MUTED = colors.HexColor("#64748B")
RULE = colors.HexColor("#CBD5E1")
PANEL = colors.HexColor("#F1F5F9")
ACCENT = colors.HexColor("#0F766E")

_ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
         "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"]
_TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]


def inr(value: Decimal | str | int) -> str:
    """Indian digit grouping with two decimals, e.g. 12,34,567.00."""
    amount = calc.money(Decimal(value))
    sign = "-" if amount < 0 else ""
    whole, fraction = f"{abs(amount):.2f}".split(".")
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        groups: list[str] = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        whole = ",".join(groups) + "," + tail
    return f"{sign}{whole}.{fraction}"


def _two_digits(number: int) -> str:
    if number < 20:
        return _ONES[number]
    return _TENS[number // 10] + (f" {_ONES[number % 10]}" if number % 10 else "")


def _three_digits(number: int) -> str:
    hundreds, rest = divmod(number, 100)
    parts = []
    if hundreds:
        parts.append(f"{_ONES[hundreds]} Hundred")
    if rest:
        parts.append(_two_digits(rest))
    return " ".join(parts)


def amount_in_words(value: Decimal) -> str:
    """Indian-style amount in words, e.g. 'Rupees Twelve Thousand Three Hundred Only'."""
    amount = calc.money(value)
    negative = amount < 0
    rupees = int(abs(amount))
    paise = int((abs(amount) - rupees) * 100)
    parts = []
    crore, rest = divmod(rupees, 10_000_000)
    lakh, rest = divmod(rest, 100_000)
    thousand, hundred = divmod(rest, 1000)
    if crore:
        parts.append(f"{_three_digits(crore)} Crore")
    if lakh:
        parts.append(f"{_two_digits(lakh)} Lakh")
    if thousand:
        parts.append(f"{_two_digits(thousand)} Thousand")
    if hundred:
        parts.append(_three_digits(hundred))
    text = f"Rupees {' '.join(parts) or 'Zero'}"
    if paise:
        text += f" and {_two_digits(paise)} Paise"
    return ("Minus " if negative else "") + text + " Only"


def _logo_image(data_url: object) -> Image | None:
    if not isinstance(data_url, str) or "," not in data_url:
        return None
    try:
        raw = base64.b64decode(data_url.split(",", 1)[1], validate=True)
        image = Image(io.BytesIO(raw))
    except (ValueError, binascii.Error, OSError):
        return None
    max_width, max_height = 38 * mm, 20 * mm
    scale = min(max_width / image.imageWidth, max_height / image.imageHeight)
    image.drawWidth, image.drawHeight = image.imageWidth * scale, image.imageHeight * scale
    return image


def _component_lines(components: dict[str, str] | None, gross: Decimal, net: Decimal, employee_pf: Decimal, employee_esi: Decimal,
                     professional_tax: Decimal, tds: Decimal, other: Decimal, basic: Decimal):
    """Earnings and deductions as (label, amount) lists. Adjustments keep the totals honest after manual overrides."""
    if components:
        parts = {key: Decimal(value) for key, value in components.items()}
    else:
        parts = {"basic": basic}
    earnings = [("Basic salary", parts.get("basic", Decimal("0")))]
    for key, label in [("hra", "HRA"), ("allowances", "Allowances"), ("overtime", "Overtime"), ("incentives", "Incentives"), ("bonus", "Bonus"), ("arrears", "Arrears")]:
        if parts.get(key):
            earnings.append((label, parts[key]))
    earnings_total = sum((amount for _, amount in earnings), Decimal("0"))
    if gross - earnings_total:
        earnings.append(("Adjustment", gross - earnings_total))

    deduction_values = [
        ("Employee PF", employee_pf), ("Employee ESI", employee_esi), ("Professional tax", professional_tax), ("TDS", tds),
    ]
    if components:
        deduction_values += [
            ("Salary advance", parts.get("salary_advance", Decimal("0"))),
            ("Loan recovery", parts.get("loan_recovery", Decimal("0"))),
            ("Other deductions", parts.get("other_deductions", Decimal("0"))),
        ]
    else:
        deduction_values.append(("Other deductions", other))
    deductions = [(label, amount) for label, amount in deduction_values if amount or label in ("Employee PF", "Professional tax")]
    total_deductions = gross - net
    deducted = sum((amount for _, amount in deductions), Decimal("0"))
    if total_deductions - deducted:
        deductions.append(("Adjustment", total_deductions - deducted))
    return earnings, deductions, total_deductions


def render_payslip(*, employee, result, organization, components: dict[str, str] | None, layout: dict | None) -> bytes:
    layout = layout or {}
    visible = set(layout.get("visible_fields") or PAYSLIP_FIELDS)
    currency = organization.default_currency
    period = f"{calendar.month_name[result.month]} {result.year}"
    name = f"{employee.first_name} {employee.last_name}"

    styles = getSampleStyleSheet()
    body = ParagraphStyle("body", parent=styles["Normal"], fontName="Helvetica", fontSize=9, leading=12, textColor=INK)
    label = ParagraphStyle("label", parent=body, textColor=MUTED, fontSize=8)
    title = ParagraphStyle("title", parent=body, fontName="Helvetica-Bold", fontSize=15, leading=18)
    subtitle = ParagraphStyle("subtitle", parent=body, fontSize=10, textColor=MUTED)
    section = ParagraphStyle("section", parent=body, fontName="Helvetica-Bold", fontSize=10, textColor=ACCENT)
    small = ParagraphStyle("small", parent=body, fontSize=7.5, textColor=MUTED, leading=10)
    amount = ParagraphStyle("amount", parent=body, alignment=TA_RIGHT)
    amount_total = ParagraphStyle("amount_total", parent=section, alignment=TA_RIGHT)

    def p(text: str, style: ParagraphStyle = body) -> Paragraph:
        return Paragraph(escape(text), style)

    def pa(text: str) -> Paragraph:
        return Paragraph(escape(text), amount)

    def date_text(value) -> str:
        return value.strftime("%d-%b-%Y") if value else "—"

    width = A4[0] - 36 * mm
    story: list = []

    # Header
    logo = _logo_image(layout.get("logo")) if "Company logo" in visible else None
    header_text = [p(organization.name, title), p(f"Payslip for {period}", subtitle)]
    header = Table([[logo or "", header_text]], colWidths=[42 * mm, width - 42 * mm])
    header.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                ("BOTTOMPADDING", (0, 0), (-1, -1), 8), ("LINEBELOW", (0, 0), (-1, -1), 1.2, ACCENT)]))
    story += [header, Spacer(1, 10)]

    # Employee and attendance details
    details: list[tuple[str, str]] = []
    if "Employee details" in visible:
        details += [("Employee name", name), ("Employee ID", employee.employee_number),
                    ("Date of joining", date_text(employee.hire_date)), ("Pay period", period)]
    if "Payable days" in visible:
        details.append(("Payable days", f"{calc.money(result.payable_days)} of {int(result.calendar_days)}"))
    if "LOP" in visible:
        details.append(("LOP days", str(calc.money(result.lop_days))))
    if details:
        if len(details) % 2:
            details.append(("", ""))
        rows = []
        for left, right in zip(details[::2], details[1::2]):
            rows.append([p(left[0], label), p(left[1], body), p(right[0], label), p(right[1], body)])
        grid = Table(rows, colWidths=[30 * mm, width / 2 - 30 * mm, 30 * mm, width / 2 - 30 * mm])
        grid.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 4),
                                  ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                                  ("BACKGROUND", (0, 0), (-1, -1), PANEL)]))
        story += [grid, Spacer(1, 12)]

    # Earnings and deductions
    earnings, deductions, total_deductions = _component_lines(
        components, calc.money(result.gross_salary), calc.money(result.net_salary), calc.money(result.employee_pf),
        calc.money(result.employee_esi), calc.money(result.professional_tax), calc.money(result.tds),
        calc.money(result.other_deductions), calc.money(result.basic_salary),
    )
    show_earnings = "Earnings" in visible
    show_deductions = "Deductions" in visible
    if show_earnings or show_deductions:
        head = []
        if show_earnings:
            head += [p("Earnings", section), p(f"Amount ({currency})", label)]
        if show_deductions:
            head += [p("Deductions", section), p(f"Amount ({currency})", label)]
        rows = [head]
        for index in range(max(len(earnings) if show_earnings else 0, len(deductions) if show_deductions else 0)):
            row = []
            if show_earnings:
                item = earnings[index] if index < len(earnings) else None
                row += [p(item[0], body) if item else "", pa(inr(item[1])) if item else ""]
            if show_deductions:
                item = deductions[index] if index < len(deductions) else None
                row += [p(item[0], body) if item else "", pa(inr(item[1])) if item else ""]
            rows.append(row)
        totals = []
        if show_earnings:
            totals += [p("Gross earnings", section), Paragraph(escape(inr(calc.money(result.gross_salary))), amount_total)]
        if show_deductions:
            totals += [p("Total deductions", section), Paragraph(escape(inr(total_deductions)), amount_total)]
        rows.append(totals)
        column_width = width / len(head)
        table = Table(rows, colWidths=[column_width] * len(head), repeatRows=1)
        style = [
            ("LINEBELOW", (0, 0), (-1, 0), 0.8, INK),
            ("LINEABOVE", (0, -1), (-1, -1), 0.8, INK),
            ("BACKGROUND", (0, -1), (-1, -1), PANEL),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]
        if show_earnings and show_deductions:
            style.append(("LINEAFTER", (1, 0), (1, -1), 0.4, RULE))
        table.setStyle(TableStyle(style))
        story += [table, Spacer(1, 12)]

    # Net pay
    net_words = amount_in_words(calc.money(result.net_salary))
    net_rows = [[p("Net pay", section), p(f"{currency} {inr(result.net_salary)}", ParagraphStyle("net", parent=body, fontName="Helvetica-Bold", fontSize=13, alignment=2))]]
    if "Net pay in words" in visible:
        net_rows.append([p(net_words, small), ""])
    net = Table(net_rows, colWidths=[width * 0.55, width * 0.45])
    net.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#ECFDF5")), ("BOX", (0, 0), (-1, -1), 0.8, ACCENT),
        *([("SPAN", (0, 1), (-1, 1))] if "Net pay in words" in visible else []),
        ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6), ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
    ]))
    story += [net, Spacer(1, 12)]

    # Employer contributions (information only)
    if "Employer contributions" in visible:
        if components:
            parts = {key: Decimal(value) for key, value in components.items()}
            employer_lines = [
                ("Employer EPF (3.67%)", parts.get("employer_epf", Decimal("0"))),
                ("Employer EPS (8.33%)", parts.get("employer_eps", Decimal("0"))),
                ("Employer EDLI (0.5%)", parts.get("employer_edli", Decimal("0"))),
                ("Employer ESI (3.25%)", parts.get("employer_esi", Decimal("0"))),
            ]
        else:
            employer_lines = [("Employer contributions", calc.money(result.employer_contributions))]
        employer_lines.append(("Total cost to company for the month", calc.money(result.employer_cost)))
        rows = [[p("Employer contributions (for information)", section), ""]]
        rows += [[p(text, body), pa(inr(value))] for text, value in employer_lines if value or text.startswith("Total")]
        employer = Table(rows, colWidths=[width * 0.7, width * 0.3])
        employer.setStyle(TableStyle([("ALIGN", (1, 0), (1, -1), "RIGHT"), ("LINEBELOW", (0, 0), (-1, 0), 0.5, RULE),
                                      ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]))
        story += [employer, Spacer(1, 16)]

    # Footer
    if "Footer" in visible:
        story.append(p("This is a system-generated payslip and does not require a signature.", small))
        story.append(p(f"Generated electronically by HR Portal · {organization.code}", small))

    stream = io.BytesIO()
    document = SimpleDocTemplate(stream, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm,
                                 title=f"Payslip {period} - {name}", author="HR Portal")
    document.build(story)
    return stream.getvalue()
