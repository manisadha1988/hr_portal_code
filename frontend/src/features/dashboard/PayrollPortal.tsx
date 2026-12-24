import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { call, downloadBlob, readError } from "./apiClient";
import { CtcBreakdown, useCtcPreview } from "./ctcPreview";
import { AlertTriangle, ArrowDownToLine, CheckCircle2, CircleDollarSign, Upload, Users } from "lucide-react";

interface Company { id: string; name: string; code: string; default_currency: string }
interface Employee { id: string; employee_number: string; first_name: string; last_name: string; email: string; hire_date?: string; pf_applicable?: boolean; esi_applicable?: boolean }
interface PayrollInput { id: string; organization_id: string; employee_id: string | null; month: number; year: number; input_type: string; payload: Record<string, string>; status: string }
interface RunRow {
  id: string; employee_id: string; employee_name: string; employee_number: string; calendar_days: string; payable_days: string; lop_days: string;
  basic_salary: string; gross_salary: string; employee_pf: string; employee_esi: string; professional_tax: string; tds: string;
  other_deductions: string; net_salary: string; employer_contributions: string; employer_cost: string; components: Record<string, string>;
}
interface RunException { id: string; employee_id: string | null; employee_name: string; code: string; severity: "error" | "warning"; message: string; status: string }
interface RunTotals { employees: number; gross: string; net: string; employee_deductions: string; employer_cost: string; open_errors: number; open_warnings: number }
interface PayrollRun { payroll_run_id: string | null; month: number | null; year: number | null; status: string; rows: RunRow[]; exceptions: RunException[]; can_finalize: boolean; totals: RunTotals }
interface Compensation { id: string; organization_id: string; employee_id: string; effective_from: string; monthly_ctc?: string | null; basic_salary: string; hra: string; allowances: string; breakdown?: Record<string, string> | null }
interface BaselineRow { employee_id: string; has_compensation: boolean; gross: string; net: string; employer_cost: string }
type FieldKind = "amount" | "days" | "date" | "text";
interface FieldDef { key: string; label: string; kind: FieldKind; required: boolean }
interface InputType { code: string; label: string; description: string; companyWide?: boolean; fields: FieldDef[] }

const amountField = (key: string, label: string, required = true): FieldDef => ({ key, label, kind: "amount", required });
const amountInput = (code: string, label: string, description: string): InputType => ({ code, label, description, fields: [amountField("amount", "Amount")] });

// Mirrors the backend rules in app/schemas/payroll_workflow.py. Keep the two in step.
const INPUT_TYPES: InputType[] = [
  { code: "new_joiners", label: "New joiners", description: "Joining date. Prorates the first month.", fields: [{ key: "joining_date", label: "Joining date", kind: "date", required: true }] },
  { code: "employee_exits", label: "Employee exits", description: "Last working date. Prorates the final month.", fields: [{ key: "last_working_date", label: "Last working date", kind: "date", required: true }] },
  { code: "attendance", label: "Attendance", description: "Days physically worked (half days as 0.5), paid holidays and weekly offs. Do not count approved leave; the Leave module applies it.", companyWide: true, fields: [
    { key: "working_days", label: "Days worked (excl. leave)", kind: "days", required: true },
    { key: "paid_holidays", label: "Paid holidays", kind: "days", required: false },
    { key: "weekly_offs", label: "Weekly offs", kind: "days", required: false },
  ] },
  { code: "lop", label: "LOP days", description: "Manual loss-of-pay days only. Approved unpaid leave is deducted automatically.", fields: [{ key: "lop_days", label: "LOP days", kind: "days", required: true }] },
  amountInput("overtime", "Overtime", "Approved overtime amount"),
  amountInput("incentives", "Incentives", "Performance or sales incentives"),
  amountInput("bonus", "Bonus", "Approved bonus payments"),
  amountInput("arrears", "Arrears", "Arrears paid in this month"),
  amountInput("salary_advance", "Salary advance", "Advance to be deducted"),
  amountInput("loan_recovery", "Loan recovery", "Loan EMI or principal recovery"),
  amountInput("other_deductions", "Other deductions", "Authorized deductions and recoveries"),
  amountInput("tds", "TDS", "Tax deducted at source for this month"),
  { code: "bank_changes", label: "Bank account changes", description: "Updated payroll bank account details.", fields: [
    { key: "account_holder", label: "Account holder", kind: "text", required: true },
    { key: "bank_name", label: "Bank name", kind: "text", required: true },
    { key: "account_number", label: "Account number", kind: "text", required: true },
    { key: "ifsc", label: "IFSC", kind: "text", required: true },
  ] },
];

const PAYSLIP_FIELDS = ["Company logo", "Employee details", "Payable days", "LOP", "Earnings", "Deductions", "Employer contributions", "Net pay in words", "Footer"];
const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

function typeLabel(code: string) { return INPUT_TYPES.find(item => item.code === code)?.label ?? code; }
function fieldLabel(key: string) { return INPUT_TYPES.flatMap(item => item.fields).find(field => field.key === key)?.label ?? key; }
function money(value: number | string) { return Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function monthName(month: number, year: number) { return new Date(year, month - 1).toLocaleString("en", { month: "long" }); }

interface EntryState { type: InputType; employeeId: string; values: Record<string, string> }

export function PayrollPortal({ company, employees }: { company: Company; employees: Employee[] }) {
  const today = new Date();
  const [tab, setTab] = useState("Inputs");
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [year, setYear] = useState(today.getFullYear());
  const [inputs, setInputs] = useState<PayrollInput[]>([]);
  const [run, setRun] = useState<PayrollRun | null>(null);
  const [previousRun, setPreviousRun] = useState<PayrollRun | null>(null);
  const [baseline, setBaseline] = useState<BaselineRow[]>([]);
  const [compensation, setCompensation] = useState<Compensation[]>([]);
  const [entry, setEntry] = useState<EntryState | null>(null);
  const [entryError, setEntryError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const lastDay = new Date(year, month, 0).getDate();
  const periodEnd = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const previousPeriod = month === 1 ? { month: 12, year: year - 1 } : { month: month - 1, year };
  const employeeName = useMemo(() => new Map(employees.map(employee => [employee.id, `${employee.first_name} ${employee.last_name}`])), [employees]);
  const approvedCount = inputs.filter(input => input.status === "approved").length;
  const currency = company.default_currency;

  async function loadPeriod() {
    const [inputResult, runResult, previousResult, compensationResult, baselineResult] = await Promise.all([
      call<PayrollInput[]>(`/api/v1/payroll/inputs?organization_id=${company.id}&month=${month}&year=${year}`),
      call<PayrollRun>(`/api/v1/payroll/runs/latest?organization_id=${company.id}&month=${month}&year=${year}`),
      call<PayrollRun>(`/api/v1/payroll/runs/latest?organization_id=${company.id}&month=${previousPeriod.month}&year=${previousPeriod.year}`),
      call<Compensation[]>(`/api/v1/payroll/compensation?organization_id=${company.id}&as_of=${periodEnd}`),
      call<BaselineRow[]>(`/api/v1/payroll/compensation-baseline?organization_id=${company.id}&month=${month}&year=${year}`),
    ]);
    setBaseline(baselineResult.ok ? baselineResult.data : []);
    setCompensation(compensationResult.ok ? compensationResult.data : []);
    if (inputResult.ok) setInputs(inputResult.data); else setMessage(inputResult.error);
    setRun(runResult.ok ? runResult.data : null);
    setPreviousRun(previousResult.ok ? previousResult.data : null);
  }

  useEffect(() => { void loadPeriod(); }, [company.id, month, year]);

  function openEntry(type: InputType) {
    setEntry({ type, employeeId: "", values: {} });
    setEntryError("");
  }

  async function saveEntry() {
    if (!entry) return;
    const { type, employeeId, values } = entry;
    if (!employeeId && !type.companyWide) { setEntryError("Select the employee this input belongs to."); return; }
    const payload: Record<string, string> = {};
    for (const field of type.fields) {
      const value = (values[field.key] ?? "").trim();
      if (!value) {
        if (field.required) { setEntryError(`${field.label} is required.`); return; }
        continue;
      }
      payload[field.key] = value;
    }
    const result = await call<PayrollInput>("/api/v1/payroll/inputs", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organization_id: company.id, employee_id: employeeId || null, month, year, input_type: type.code, payload }),
    });
    if (!result.ok) { setEntryError(result.error); return; }
    setEntry(null);
    setMessage(`${type.label} saved as a draft.`);
    await loadPeriod();
  }

  async function workflow(input: PayrollInput, action: "submit" | "approve" | "reject") {
    // Returned inputs use a fixed reason: dialogs such as window.prompt are unreliable inside the VS Code webview.
    const url = action === "reject"
      ? `/api/v1/payroll/inputs/${input.id}/reject?reason=Returned%20for%20correction`
      : `/api/v1/payroll/inputs/${input.id}/${action}`;
    const result = await call<PayrollInput>(url, { method: "POST" });
    if (!result.ok) { setMessage(result.error); return; }
    const past = { submit: "submitted for approval", approve: "approved", reject: "returned for correction" }[action];
    setMessage(`${typeLabel(input.input_type)} ${past}.`);
    await loadPeriod();
  }

  async function removeInput(input: PayrollInput) {
    const result = await call<null>(`/api/v1/payroll/inputs/${input.id}`, { method: "DELETE" });
    if (!result.ok) { setMessage(result.error); return; }
    setMessage("Input deleted.");
    await loadPeriod();
  }

  async function calculate() {
    if (!approvedCount) { setMessage("At least one approved payroll input is required before calculation."); return; }
    setBusy(true);
    const result = await call<PayrollRun>(`/api/v1/payroll/runs/${company.id}/calculate?month=${month}&year=${year}`, { method: "POST" });
    setBusy(false);
    if (!result.ok) { setMessage(result.error); return; }
    setRun(result.data);
    setTab("Verification");
    setMessage(`${result.data.totals.employees} employees calculated. ${result.data.totals.open_errors} errors and ${result.data.totals.open_warnings} warnings to review.`);
  }

  function downloadTemplate() {
    const fieldKeys = Array.from(new Set(INPUT_TYPES.flatMap(type => type.fields.map(field => field.key))));
    const header = ["employee_number", "input_type", ...fieldKeys];
    downloadBlob(new Blob([`${header.join(",")}\n`], { type: "text/csv" }), `payroll-inputs-template.csv`);
  }

  async function uploadInputs(file: File) {
    const [headerLine, ...lines] = (await file.text()).split(/\r?\n/).filter(line => line.trim());
    if (!headerLine) { setMessage("The file is empty."); return; }
    const header = headerLine.split(",").map(cell => cell.trim());
    const column = (name: string) => header.indexOf(name);
    if (column("employee_number") < 0 || column("input_type") < 0) { setMessage("The header must include employee_number and input_type."); return; }

    const employeeIds = new Map(employees.map(employee => [employee.employee_number, employee.id]));
    const rows: Array<Record<string, unknown>> = [];
    for (const [index, line] of lines.entries()) {
      const cells = line.split(",").map(cell => cell.trim());
      const typeCode = cells[column("input_type")] ?? "";
      const type = INPUT_TYPES.find(item => item.code === typeCode);
      if (!type) { setMessage(`Line ${index + 2}: unknown input_type "${typeCode}".`); return; }
      const employeeNumber = cells[column("employee_number")] ?? "";
      if (employeeNumber && !employeeIds.has(employeeNumber)) { setMessage(`Line ${index + 2}: unknown employee_number "${employeeNumber}".`); return; }
      const payload: Record<string, string> = {};
      for (const field of type.fields) {
        const value = cells[column(field.key)] ?? "";
        if (value) payload[field.key] = value;
      }
      rows.push({ organization_id: company.id, employee_id: employeeIds.get(employeeNumber) ?? null, month, year, input_type: type.code, payload });
    }
    if (!rows.length) { setMessage("No data rows found in the file."); return; }

    const result = await call<{ created: number }>("/api/v1/payroll/inputs/bulk", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ inputs: rows }),
    });
    setMessage(result.ok ? `${result.data.created} inputs uploaded as drafts.` : result.error);
    await loadPeriod();
  }

  const tabs = ["Compensation", "Inputs", "Approvals", "Payroll run", "Verification", "Comparison", "Payslips"];

  return <div className="space-y-5">
    {entry && <EntryModal
      entry={entry}
      employees={employees}
      error={entryError}
      onChange={next => setEntry(next)}
      onCancel={() => setEntry(null)}
      onSave={saveEntry}
      period={`${monthName(month, year)} ${year}`}
    />}

    {message && <div className="flex items-center justify-between rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-900"><span>{message}</span><button onClick={() => setMessage("")} aria-label="Dismiss">×</button></div>}

    <div className={`flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between ${run?.payroll_run_id ? "border-green-200 bg-green-50" : "border-amber-200 bg-amber-50"}`}>
      <div className="flex items-center gap-3">
        {run?.payroll_run_id ? <CheckCircle2 className="shrink-0 text-green-700" size={22} /> : <AlertTriangle className="shrink-0 text-amber-700" size={22} />}
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{monthName(month, year)} {year} payroll</p>
          <p className={`text-lg font-bold ${run?.payroll_run_id ? "text-green-800" : "text-amber-800"}`}>{run?.payroll_run_id ? "Executed" : "Not executed"}</p>
          <p className="text-sm text-slate-600">{run?.payroll_run_id ? `${run.totals.employees} employees calculated · ${run.totals.open_errors} errors and ${run.totals.open_warnings} warnings open` : "Approve the monthly inputs, then run the calculation to execute this month's payroll."}</p>
        </div>
      </div>
      {!run?.payroll_run_id && <button onClick={() => setTab("Payroll run")} className="rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white">Go to payroll run</button>}
    </div>

    <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      <div><p className="text-sm font-semibold text-brand-700">{company.name}</p><p className="mt-1 text-sm text-slate-500">Monthly payroll for the selected month</p></div>
      <div className="flex gap-2">
        <Field label="Month"><select value={month} onChange={event => setMonth(Number(event.target.value))}>{MONTHS.map(value => <option key={value} value={value}>{monthName(value, year)}</option>)}</select></Field>
        <Field label="Year"><select value={year} onChange={event => setYear(Number(event.target.value))}>{[today.getFullYear() - 1, today.getFullYear(), today.getFullYear() + 1].map(value => <option key={value} value={value}>{value}</option>)}</select></Field>
      </div>
    </div>

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric icon={<Users size={18}/>} label="Employees" value={String(employees.length)} />
      <Metric icon={<CircleDollarSign size={18}/>} label="Gross payroll" value={run?.payroll_run_id ? `${currency} ${money(run.totals.gross)}` : "Not calculated"} />
      <Metric icon={<CheckCircle2 size={18}/>} label="Approved inputs" value={String(approvedCount)} />
      <Metric icon={<AlertTriangle size={18}/>} label="Open errors" value={run?.payroll_run_id ? String(run.totals.open_errors) : "—"} />
    </div>

    <article className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <nav className="flex overflow-x-auto border-b px-4">{tabs.map(item => <button key={item} onClick={() => setTab(item)} className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold ${tab === item ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500"}`}>{item}</button>)}</nav>
      <div className="p-5">
        {tab === "Compensation" && <CompensationView company={company} employees={employees} compensation={compensation} currency={currency} periodEnd={periodEnd} onSaved={loadPeriod} />}
        {tab === "Inputs" && <InputsView payrollInputs={inputs} onEnter={openEntry} onTemplate={downloadTemplate} onUpload={uploadInputs} />}
        {tab === "Approvals" && <ApprovalView payrollInputs={inputs} employeeName={employeeName} onAction={workflow} onDelete={removeInput} />}
        {tab === "Payroll run" && <PayrollRunView company={company} period={`${monthName(month, year)} ${year}`} employees={employees} payrollInputs={inputs} compensation={compensation} run={run} busy={busy} onCalculate={calculate} />}
        {tab === "Verification" && <VerificationView run={run} currency={currency} onRefresh={loadPeriod} />}
        {tab === "Comparison" && <ComparisonView run={run} baseline={baseline} previousRun={previousRun} previousLabel={`${monthName(previousPeriod.month, previousPeriod.year)} ${previousPeriod.year}`} currency={currency} onSaved={loadPeriod} />}
        {tab === "Payslips" && <PayslipView company={company} employees={employees} run={run} />}
      </div>
    </article>
  </div>;
}

function EntryModal({ entry, employees, error, onChange, onCancel, onSave, period }: {
  entry: EntryState; employees: Employee[]; error: string; period: string;
  onChange: (next: EntryState) => void; onCancel: () => void; onSave: () => void;
}) {
  const { type } = entry;
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
    <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
      <div className="mb-5 flex items-center justify-between">
        <div><p className="text-xs font-bold uppercase text-brand-700">Monthly payroll input · {period}</p><h2 className="mt-1 text-xl font-bold">{type.label}</h2><p className="mt-1 text-sm text-slate-500">{type.description}</p></div>
        <button onClick={onCancel} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Close">×</button>
      </div>
      <div className="space-y-4">
        <Field label="Employee">
          <select value={entry.employeeId} onChange={event => onChange({ ...entry, employeeId: event.target.value })}>
            <option value="">{type.companyWide ? "Company-wide default" : "Select employee"}</option>
            {employees.map(employee => <option key={employee.id} value={employee.id}>{employee.first_name} {employee.last_name} · {employee.employee_number}</option>)}
          </select>
        </Field>
        {type.fields.map(field => <Field key={field.key} label={field.label + (field.required ? "" : " (optional)")}>
          <input
            type={field.kind === "date" ? "date" : field.kind === "text" ? "text" : "number"}
            step={field.kind === "amount" ? "0.01" : field.kind === "days" ? "0.5" : undefined}
            min={field.kind === "text" || field.kind === "date" ? undefined : "0"}
            placeholder={field.kind === "text" || field.kind === "date" ? "" : "0.00"}
            value={entry.values[field.key] ?? ""}
            onChange={event => onChange({ ...entry, values: { ...entry.values, [field.key]: event.target.value } })}
          />
        </Field>)}
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-3 border-t pt-5">
          <button onClick={onCancel} className="rounded-lg border px-4 py-2.5 text-sm font-semibold">Cancel</button>
          <button onClick={onSave} className="rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white">Save as draft</button>
        </div>
      </div>
    </div>
  </div>;
}

function InputsView({ payrollInputs, onEnter, onTemplate, onUpload }: {
  payrollInputs: PayrollInput[]; onEnter: (type: InputType) => void; onTemplate: () => void; onUpload: (file: File) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  return <div className="space-y-4">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div><h2 className="text-lg font-bold">Monthly payroll inputs</h2><p className="mt-1 text-sm text-slate-500">Enter or upload every mandatory input. Inputs are drafts until submitted and approved.</p></div>
      <div className="flex gap-2">
        <button onClick={onTemplate} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold"><ArrowDownToLine size={16}/>Download template</button>
        <button onClick={() => fileRef.current?.click()} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold"><Upload size={16}/>Bulk upload</button>
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onUpload(file);
        }} />
      </div>
    </div>
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {INPUT_TYPES.map(type => {
        const entries = payrollInputs.filter(input => input.input_type === type.code);
        const approved = entries.filter(input => input.status === "approved").length;
        return <div key={type.code} className="rounded-xl border border-slate-200 p-4">
          <div className="flex items-start justify-between gap-2">
            <div><p className="font-semibold">{type.label}</p><p className="mt-1 text-xs text-slate-500">{type.description}</p></div>
            <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-bold ${entries.length ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-500"}`}>{entries.length} entries{approved ? ` · ${approved} approved` : ""}</span>
          </div>
          <button onClick={() => onEnter(type)} className="mt-4 flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-sm font-semibold hover:bg-slate-50"><span>Enter data</span><span aria-hidden>›</span></button>
        </div>;
      })}
    </div>
  </div>;
}

const RATE_FIELDS: Array<{ key: string; label: string; unit: string; help: string }> = [
  { key: "basic_percent", label: "Basic as % of gross", unit: "%", help: "Share of monthly gross paid as basic" },
  { key: "hra_percent", label: "HRA as % of basic", unit: "%", help: "Share of basic paid as HRA" },
  { key: "employee_pf_percent", label: "Employee PF", unit: "%", help: "Deducted from the employee" },
  { key: "employer_epf_percent", label: "Employer EPF", unit: "%", help: "Employer share into EPF" },
  { key: "employer_eps_percent", label: "Employer EPS", unit: "%", help: "Employer share into the pension scheme" },
  { key: "edli_percent", label: "EDLI", unit: "%", help: "Employer insurance contribution" },
  { key: "pf_wage_ceiling", label: "PF wage ceiling", unit: "₹ a month", help: "PF is calculated on basic up to this amount" },
  { key: "employee_esi_percent", label: "Employee ESI", unit: "%", help: "Deducted from the employee" },
  { key: "employer_esi_percent", label: "Employer ESI", unit: "%", help: "Employer share of ESI" },
  { key: "esi_wage_ceiling", label: "ESI wage ceiling", unit: "₹ a month", help: "ESI applies while gross is within this amount" },
];

function StatutorySettingsPanel({ company, onSaved }: { company: Company; onSaved: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string> | null>(null);
  const [defaults, setDefaults] = useState<Record<string, string> | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      const result = await call<{ values: Record<string, string>; defaults: Record<string, string> }>(`/api/v1/payroll/statutory-settings?organization_id=${company.id}`);
      if (result.ok) { setValues(result.data.values); setDefaults(result.data.defaults); }
    })();
  }, [company.id]);

  async function save(next: Record<string, string>) {
    setSaving(true);
    setMessage("");
    const result = await call<{ values: Record<string, string> }>(`/api/v1/payroll/statutory-settings?organization_id=${company.id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next),
    });
    setSaving(false);
    if (!result.ok) { setMessage(result.error); return; }
    setValues(result.data.values);
    setMessage("Rates saved. New revisions use them; existing revisions keep the values they were derived with.");
    await onSaved();
  }

  return <div className="rounded-xl border border-slate-200">
    <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between p-4 text-left">
      <span><b>Company PF and ESI rates</b><span className="ml-2 text-sm text-slate-500">Standard values unless changed for {company.name}</span></span>
      <span className="text-sm font-semibold text-brand-700">{open ? "Hide" : "Edit rates"}</span>
    </button>
    {open && values && defaults && <div className="space-y-4 border-t p-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {RATE_FIELDS.map(field => <label key={field.key} className="block text-sm font-semibold text-slate-700">
          {field.label} <span className="font-normal text-slate-400">({field.unit})</span>
          <input type="number" min="0" step="0.01" value={values[field.key] ?? ""} onChange={event => setValues({ ...values, [field.key]: event.target.value })} className="mt-1.5 w-full rounded-lg border px-3 py-2" />
          <span className="mt-1 block text-xs font-normal text-slate-500">{field.help} · standard {defaults[field.key]}</span>
        </label>)}
      </div>
      {message && <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">{message}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={() => void save(defaults)} disabled={saving} className="rounded-lg border px-4 py-2 text-sm font-semibold">Reset to standard</button>
        <button onClick={() => void save(values)} disabled={saving} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? "Saving…" : "Save rates"}</button>
      </div>
    </div>}
  </div>;
}

function CompensationView({ company, employees, compensation, currency, periodEnd, onSaved }: {
  company: Company; employees: Employee[]; compensation: Compensation[]; currency: string; periodEnd: string; onSaved: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<{ employeeId: string; effectiveFrom: string; monthlyCtc: string } | null>(null);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<Record<string, Compensation[]>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const current = new Map(compensation.map(item => [item.employee_id, item]));
  const editingEmployee = editing ? employees.find(item => item.id === editing.employeeId) : undefined;
  const preview = useCtcPreview(company.id, editing?.monthlyCtc ?? "", Boolean(editingEmployee?.pf_applicable), Boolean(editingEmployee?.esi_applicable));

  function openEditor(employeeId: string) {
    setError("");
    setEditing({ employeeId, effectiveFrom: periodEnd.slice(0, 8) + "01", monthlyCtc: current.get(employeeId)?.monthly_ctc ?? "" });
  }

  async function loadHistory(employeeId: string) {
    if (expanded === employeeId) { setExpanded(null); return; }
    setExpanded(employeeId);
    const result = await call<Compensation[]>(`/api/v1/payroll/compensation/history?organization_id=${company.id}&employee_id=${employeeId}`);
    if (result.ok) setHistory(prev => ({ ...prev, [employeeId]: result.data }));
  }

  async function save() {
    if (!editing) return;
    if (!editing.effectiveFrom) { setError("Effective date is required."); return; }
    if (!(Number(editing.monthlyCtc) > 0)) { setError("Enter the monthly CTC."); return; }
    const result = await call<Compensation>("/api/v1/payroll/compensation", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organization_id: company.id, employee_id: editing.employeeId, effective_from: editing.effectiveFrom, monthly_ctc: editing.monthlyCtc }),
    });
    if (!result.ok) { setError(result.error); return; }
    setEditing(null);
    setHistory({});
    setExpanded(null);
    await onSaved();
  }

  const part = (item: Compensation, key: string) => item.breakdown?.[key];

  return <div className="space-y-4">
    <div><h2 className="text-lg font-bold">Compensation master</h2><p className="mt-1 text-sm text-slate-500">Monthly CTC is the master figure for each employee. Basic, HRA, special allowance and the PF and ESI amounts are worked out from it using this company's rates. A change adds an effective-dated revision; past revisions are kept.</p></div>
    <StatutorySettingsPanel company={company} onSaved={onSaved} />
    <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">Employee</th><th className="p-3">Effective from</th><th className="p-3">Monthly CTC</th><th className="p-3">Basic</th><th className="p-3">HRA</th><th className="p-3">Special allowance</th><th className="p-3">Employee PF / ESI</th><th className="p-3">Monthly gross</th><th className="p-3 text-right">Actions</th></tr></thead>
      <tbody>{employees.map(employee => {
        const item = current.get(employee.id);
        const gross = item ? Number(item.basic_salary) + Number(item.hra) + Number(item.allowances) : 0;
        return <Fragment key={employee.id}><tr className="border-t">
          <td className="p-3"><b>{employee.first_name} {employee.last_name}</b><br/><small className="text-slate-500">{employee.employee_number}</small>
            <div className="mt-1 flex gap-1">{employee.pf_applicable && <span className="rounded bg-sky-50 px-1.5 text-[10px] font-bold text-sky-700">PF</span>}{employee.esi_applicable && <span className="rounded bg-sky-50 px-1.5 text-[10px] font-bold text-sky-700">ESI</span>}{!employee.pf_applicable && !employee.esi_applicable && <span className="text-[10px] text-slate-400">No PF or ESI</span>}</div></td>
          {item ? <>
            <td className="p-3">{item.effective_from}</td>
            <td className="p-3 font-semibold">{item.monthly_ctc ? `${currency} ${money(item.monthly_ctc)}` : <span className="text-slate-400">Before CTC master</span>}</td>
            <td className="p-3">{currency} {money(item.basic_salary)}</td>
            <td className="p-3">{currency} {money(item.hra)}</td>
            <td className="p-3">{currency} {money(item.allowances)}</td>
            <td className="p-3 text-xs">{part(item, "employee_pf") ? `PF ${money(part(item, "employee_pf") ?? "0")}` : "PF —"} · {part(item, "employee_esi") && part(item, "employee_esi") !== "0" ? `ESI ${money(part(item, "employee_esi") ?? "0")}` : "ESI —"}</td>
            <td className="p-3 font-semibold">{currency} {money(gross)}</td>
          </> : <td colSpan={7} className="p-3"><span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-bold text-amber-700">Not set</span></td>}
          <td className="p-3"><div className="flex justify-end gap-2">
            <button onClick={() => void loadHistory(employee.id)} className="rounded-lg border px-3 py-1.5 text-xs font-semibold">{expanded === employee.id ? "Hide history" : "History"}</button>
            <button onClick={() => openEditor(employee.id)} className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">{item ? "Revise" : "Add compensation"}</button>
          </div></td>
        </tr>
        {expanded === employee.id && <tr className="border-t bg-slate-50"><td colSpan={9} className="p-3">
          {(history[employee.id] ?? []).length ? <table className="w-full text-xs"><thead className="text-slate-500"><tr><th className="p-2 text-left">Effective from</th><th className="p-2 text-left">Monthly CTC</th><th className="p-2 text-left">Basic</th><th className="p-2 text-left">HRA</th><th className="p-2 text-left">Special allowance</th></tr></thead><tbody>{(history[employee.id] ?? []).map(revision => <tr key={revision.id}><td className="p-2">{revision.effective_from}</td><td className="p-2">{revision.monthly_ctc ? `${currency} ${money(revision.monthly_ctc)}` : "—"}</td><td className="p-2">{currency} {money(revision.basic_salary)}</td><td className="p-2">{currency} {money(revision.hra)}</td><td className="p-2">{currency} {money(revision.allowances)}</td></tr>)}</tbody></table> : <p className="text-xs text-slate-500">No revisions yet.</p>}
        </td></tr>}
        </Fragment>;
      })}</tbody>
    </table></div>
    {editing && editingEmployee && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"><div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
      <h2 className="text-lg font-bold">Compensation revision</h2>
      <p className="mt-1 text-sm text-slate-500">{editingEmployee.first_name} {editingEmployee.last_name} · PF {editingEmployee.pf_applicable ? "on" : "off"} · ESI {editingEmployee.esi_applicable ? "on" : "off"} <span className="text-xs">(set on the employee profile)</span></p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <Field label="Effective from"><input type="date" value={editing.effectiveFrom} onChange={event => setEditing({ ...editing, effectiveFrom: event.target.value })} /></Field>
        <Field label="Monthly CTC"><input type="number" min="0" step="0.01" value={editing.monthlyCtc} onChange={event => setEditing({ ...editing, monthlyCtc: event.target.value })} /></Field>
      </div>
      <div className="mt-5">
        {preview.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{preview.error}</p>}
        {preview.data ? <CtcBreakdown data={preview.data} /> : <p className="text-sm text-slate-500">{preview.loading ? "Working out the split…" : "Enter a monthly CTC to see the split."}</p>}
      </div>
      {error && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="mt-6 flex justify-end gap-3 border-t pt-5"><button onClick={() => setEditing(null)} className="rounded-lg border px-4 py-2.5 text-sm font-semibold">Cancel</button><button onClick={() => void save()} className="rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white">Save revision</button></div>
    </div></div>}
  </div>;
}

function ApprovalView({ payrollInputs, employeeName, onAction, onDelete }: {
  payrollInputs: PayrollInput[]; employeeName: Map<string, string>;
  onAction: (input: PayrollInput, action: "submit" | "approve" | "reject") => void; onDelete: (input: PayrollInput) => void;
}) {
  if (!payrollInputs.length) return <Empty title="No payroll inputs" detail="Enter this month's inputs first, then submit them here for approval." />;
  return <div className="space-y-4">
    <div><h2 className="text-lg font-bold">Payroll input approvals</h2><p className="mt-1 text-sm text-slate-500">Submit, approve or return each input. Approved inputs are locked and feed the calculation.</p></div>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">Input</th><th className="p-3">Employee</th><th className="p-3">Details</th><th className="p-3">Status</th><th className="p-3 text-right">Actions</th></tr></thead>
      <tbody>{payrollInputs.map(input => {
        const details = Object.entries(input.payload).filter(([key]) => key !== "rejection_reason").map(([key, value]) => `${fieldLabel(key)}: ${value}`).join(" · ");
        const reason = input.payload.rejection_reason;
        return <tr key={input.id} className="border-t align-top">
          <td className="p-3 font-semibold">{typeLabel(input.input_type)}</td>
          <td className="p-3">{input.employee_id ? employeeName.get(input.employee_id) ?? "Unknown employee" : "Company-wide"}</td>
          <td className="p-3 text-xs text-slate-600">{details || "—"}{reason && input.status === "rejected" && <span className="mt-1 block text-red-700">Returned: {reason}</span>}</td>
          <td className="p-3"><Status value={input.status} /></td>
          <td className="p-3"><div className="flex justify-end gap-2">
            {(input.status === "draft" || input.status === "rejected") && <button onClick={() => onAction(input, "submit")} className="rounded-lg border px-3 py-1.5 text-xs font-semibold">Submit</button>}
            {input.status === "submitted" && <>
              <button onClick={() => onAction(input, "approve")} className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">Approve</button>
              <button onClick={() => onAction(input, "reject")} className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700">Return</button>
            </>}
            {input.status === "approved" ? <span className="py-1.5 text-xs text-slate-400">Locked</span> : <button onClick={() => onDelete(input)} className="rounded-lg border px-3 py-1.5 text-xs font-semibold text-slate-600">Delete</button>}
          </div></td>
        </tr>;
      })}</tbody>
    </table></div>
  </div>;
}

function PayrollRunView({ company, period, employees, payrollInputs, compensation, run, busy, onCalculate }: {
  company: Company; period: string; employees: Employee[]; payrollInputs: PayrollInput[]; compensation: Compensation[]; run: PayrollRun | null; busy: boolean; onCalculate: () => void;
}) {
  const approved = payrollInputs.filter(input => input.status === "approved");
  const pending = payrollInputs.filter(input => input.status === "submitted").length;
  const covers = (code: string) => employees.length > 0 && employees.every(employee => approved.some(input => input.input_type === code && (input.employee_id === employee.id || input.employee_id === null)));
  const checks: Array<[string, boolean]> = [
    ["Approved payroll inputs", approved.length > 0],
    ["Attendance approved for every employee", covers("attendance")],
    ["Compensation set for every employee", employees.length > 0 && employees.every(employee => compensation.some(item => item.employee_id === employee.id))],
    ["No inputs awaiting approval", pending === 0],
  ];
  return <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
    <div>
      <h2 className="text-lg font-bold">Calculate monthly payroll</h2>
      <p className="mt-1 text-sm text-slate-500">Calculation uses approved inputs only. Each calculation is stored; Verification shows the latest run for the period.</p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <Metric label="Company" value={company.name} />
        <Metric label="Payroll period" value={period} />
        <Metric label="Employees in scope" value={String(employees.length)} />
        <Metric label="Compensation on file" value={`${compensation.length} of ${employees.length}`} />
        <Metric label="Latest run" value={run?.payroll_run_id ? `${run.totals.employees} employees calculated` : "Not calculated"} />
      </div>
    </div>
    <aside className="rounded-xl border border-slate-200 bg-slate-50 p-5">
      <p className="font-bold">Pre-run checklist</p>
      <div className="mt-4 space-y-3 text-sm">{checks.map(([label, ok]) => <div key={label} className="flex items-center justify-between gap-3"><span>{label}</span><span className={`rounded-full px-2 py-1 text-xs font-bold ${ok ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-700"}`}>{ok ? "Ready" : "Check"}</span></div>)}</div>
      <button disabled={approved.length === 0 || busy} onClick={onCalculate} className="mt-5 w-full rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">{busy ? "Calculating…" : run?.payroll_run_id ? "Recalculate payroll" : "Calculate payroll"}</button>
      <p className="mt-3 text-center text-xs text-slate-500">Status: {run?.payroll_run_id ? "Calculated" : "Not initiated"}</p>
    </aside>
  </div>;
}

function VerificationView({ run, currency, onRefresh }: { run: PayrollRun | null; currency: string; onRefresh: () => Promise<void> }) {
  if (!run?.payroll_run_id) return <div className="space-y-4">
    <Empty title="Payroll not calculated" detail="Approve the monthly inputs and calculate payroll to populate verification." />
  </div>;
  return <div className="space-y-4">
    <div className="flex items-center justify-between gap-3">
      <div><h2 className="text-lg font-bold">Payroll verification</h2><p className="mt-1 text-sm text-slate-500">Errors must be fixed (correct the inputs and recalculate) before final approval. Warnings do not block.</p></div>
      <button onClick={() => void onRefresh()} className="rounded-lg border px-4 py-2 text-sm font-semibold">Refresh</button>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Metric label="Calculated rows" value={String(run.rows.length)} />
      <Metric label="Open errors" value={String(run.totals.open_errors)} />
      <Metric label="Open warnings" value={String(run.totals.open_warnings)} />
      <Metric label="Final approval" value={run.can_finalize ? "Ready" : "Blocked"} />
    </div>
    {run.exceptions.length > 0 && <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">Employee</th><th className="p-3">Issues</th></tr></thead>
        <tbody>{groupExceptions(run.exceptions).map(group => <tr key={group.key} className="border-t align-top">
          <td className="p-3 font-semibold">{group.name}</td>
          <td className="p-3"><ul className="space-y-1">{group.items.map(item => <li key={item.id} className="flex items-start gap-2"><Status value={item.severity === "error" ? "rejected" : "submitted"} label={item.severity} /><span>{item.message}</span></li>)}</ul></td>
        </tr>)}</tbody>
      </table>
    </div>}
    <DataTable headers={["Employee", "Payable days", "Gross", "PF", "ESI", "PT", "TDS", "Other ded.", "Net", "Employer cost"]}>
      {run.rows.map(row => <tr key={row.employee_id} className="border-t">
        <td className="p-3"><b>{row.employee_name}</b><br/><small className="text-slate-500">{row.employee_number}</small></td>
        <td className="p-3">{money(row.payable_days)} / {row.calendar_days}</td>
        <td className="p-3">{currency} {money(row.gross_salary)}</td>
        <td className="p-3">{money(row.employee_pf)}</td>
        <td className="p-3">{money(row.employee_esi)}</td>
        <td className="p-3">{money(row.professional_tax)}</td>
        <td className="p-3">{money(row.tds)}</td>
        <td className="p-3">{money(row.other_deductions)}</td>
        <td className="p-3 font-bold">{currency} {money(row.net_salary)}</td>
        <td className="p-3">{currency} {money(row.employer_cost)}</td>
      </tr>)}
    </DataTable>
  </div>;
}

function ComparisonView({ run, baseline, previousRun, previousLabel, currency, onSaved }: {
  run: PayrollRun | null; baseline: BaselineRow[]; previousRun: PayrollRun | null; previousLabel: string; currency: string; onSaved: () => Promise<void>;
}) {
  const [edits, setEdits] = useState<Record<string, Partial<Record<"gross_salary" | "employee_pf" | "tds" | "other_deductions", string>>>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");

  if (!run?.payroll_run_id) return <Empty title="Nothing to compare" detail="Calculate payroll for this period to compare it with the compensation master." />;

  const editedIds = Object.keys(edits);
  const field = (row: RunRow, key: "gross_salary" | "employee_pf" | "tds" | "other_deductions") => Number(edits[row.employee_id]?.[key] ?? row[key]);
  const baselineFor = (employeeId: string) => baseline.find(item => item.employee_id === employeeId);
  const previousFor = (employeeId: string) => previousRun?.rows.find(item => item.employee_id === employeeId);

  const computed = run.rows.map(row => {
    const gross = field(row, "gross_salary");
    const net = gross - field(row, "employee_pf") - Number(row.employee_esi) - Number(row.professional_tax) - field(row, "tds") - field(row, "other_deductions");
    const compensation = baselineFor(row.employee_id);
    const compensationNet = compensation?.has_compensation ? Number(compensation.net) : null;
    const previous = previousFor(row.employee_id);
    return { row, gross, net, compensationNet, netChange: compensationNet === null ? null : net - compensationNet, versusPrevious: previous ? net - Number(previous.net_salary) : null };
  });
  const comparable = computed.filter(item => item.compensationNet !== null);
  const totalCompensationNet = comparable.reduce((sum, item) => sum + (item.compensationNet ?? 0), 0);
  const totalNet = comparable.reduce((sum, item) => sum + item.net, 0);
  const signed = (value: number) => `${value >= 0 ? "+" : "−"}${money(Math.abs(value))}`;
  const tone = (value: number | null) => value === null ? "text-slate-400" : value >= 0 ? "text-green-700" : "text-red-700";

  function update(employeeId: string, key: "gross_salary" | "employee_pf" | "tds" | "other_deductions", next: string) {
    setEdits(current => ({ ...current, [employeeId]: { ...current[employeeId], [key]: next } }));
  }

  async function save() {
    setSaving(true);
    const failures: string[] = [];
    for (const employeeId of editedIds) {
      const body: Record<string, number> = {};
      for (const [key, next] of Object.entries(edits[employeeId])) body[key] = Number(next);
      const result = await call<RunRow>(`/api/v1/payroll/runs/${run?.payroll_run_id}/employees/${employeeId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!result.ok) failures.push(result.error);
    }
    setSaving(false);
    setEdits({});
    setNotice(failures.length ? `${failures.length} row(s) could not be saved: ${failures[0]}` : "Changes saved. Net pay recalculated.");
    await onSaved();
  }

  return <div className="space-y-4">
    <div className="flex items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-bold">Net pay against compensation</h2>
        <p className="mt-1 text-sm text-slate-500">The compensation net is what the master gives for a full month with no inputs. The net change shows what this run added or removed: proration, LOP, incentives, overtime, arrears, recoveries and manual edits. Change versus {previousLabel} is shown alongside.</p>
      </div>
      <button onClick={() => window.print()} className="shrink-0 rounded-lg border px-3 py-2 text-sm font-semibold">Print</button>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <Metric label="Compensation net (total)" value={`${currency} ${money(totalCompensationNet)}`} />
      <Metric label="Current net (total)" value={`${currency} ${money(totalNet)}`} />
      <Metric label="Net change" value={comparable.length ? `${signed(totalNet - totalCompensationNet)} ${currency}` : "—"} />
    </div>
    {computed.some(item => item.compensationNet === null) && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Some employees have no compensation on file for this month, so they are not included in the net change. Add them in the Compensation tab.</p>}
    {notice && <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">{notice}</p>}
    <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>
        <th className="p-3">Employee</th><th className="p-3">Compensation net</th><th className="p-3">Gross</th><th className="p-3">PF</th><th className="p-3">TDS</th><th className="p-3">Other ded.</th>
        <th className="p-3">Current net</th><th className="p-3">Net change</th><th className="p-3">vs {previousLabel}</th>
      </tr></thead>
      <tbody>{computed.map(({ row, net, compensationNet, netChange, versusPrevious }) => <tr key={row.employee_id} className="border-t">
        <td className="p-3 font-semibold">{row.employee_name}<br/><span className="text-xs font-normal text-slate-500">{row.employee_number}</span></td>
        <td className="p-3">{compensationNet === null ? <span className="text-xs text-amber-700">Not set</span> : `${currency} ${money(compensationNet)}`}</td>
        <td className="p-3"><input aria-label={`Gross for ${row.employee_name}`} type="number" min="0" step="0.01" value={edits[row.employee_id]?.gross_salary ?? row.gross_salary} onChange={event => update(row.employee_id, "gross_salary", event.target.value)} className="w-28 rounded-lg border px-2 py-1.5" /></td>
        <td className="p-3"><input aria-label={`PF for ${row.employee_name}`} type="number" min="0" step="0.01" value={edits[row.employee_id]?.employee_pf ?? row.employee_pf} onChange={event => update(row.employee_id, "employee_pf", event.target.value)} className="w-24 rounded-lg border px-2 py-1.5" /></td>
        <td className="p-3"><input aria-label={`TDS for ${row.employee_name}`} type="number" min="0" step="0.01" value={edits[row.employee_id]?.tds ?? row.tds} onChange={event => update(row.employee_id, "tds", event.target.value)} className="w-24 rounded-lg border px-2 py-1.5" /></td>
        <td className="p-3"><input aria-label={`Other deductions for ${row.employee_name}`} type="number" min="0" step="0.01" value={edits[row.employee_id]?.other_deductions ?? row.other_deductions} onChange={event => update(row.employee_id, "other_deductions", event.target.value)} className="w-24 rounded-lg border px-2 py-1.5" /></td>
        <td className="p-3 font-bold">{currency} {money(net)}</td>
        <td className={`p-3 font-semibold ${tone(netChange)}`}>{netChange === null ? "—" : `${signed(netChange)}${compensationNet ? ` (${(netChange / compensationNet * 100).toFixed(1)}%)` : ""}`}</td>
        <td className={`p-3 ${tone(versusPrevious)}`}>{versusPrevious === null ? "—" : signed(versusPrevious)}</td>
      </tr>)}</tbody>
    </table></div>
    <div className="flex justify-end gap-3">
      {editedIds.length > 0 && <button onClick={() => setEdits({})} className="rounded-lg border px-4 py-2.5 text-sm font-semibold">Discard changes</button>}
      <button disabled={!editedIds.length || saving} onClick={() => void save()} className="rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">{saving ? "Saving…" : `Save changes${editedIds.length ? ` (${editedIds.length})` : ""}`}</button>
    </div>
  </div>;
}

// Indian-style amount in words, matching the server-side payslip.
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function twoDigits(n: number): string { return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`; }
function threeDigits(n: number): string { const h = Math.floor(n / 100); const r = n % 100; return [h ? `${ONES[h]} Hundred` : "", r ? twoDigits(r) : ""].filter(Boolean).join(" "); }
function amountInWords(value: number): string {
  const rupees = Math.floor(Math.abs(value));
  const paise = Math.round((Math.abs(value) - rupees) * 100);
  const crore = Math.floor(rupees / 10000000), lakh = Math.floor(rupees / 100000) % 100, thousand = Math.floor(rupees / 1000) % 100, hundred = rupees % 1000;
  const parts = [crore ? `${threeDigits(crore)} Crore` : "", lakh ? `${twoDigits(lakh)} Lakh` : "", thousand ? `${twoDigits(thousand)} Thousand` : "", hundred ? threeDigits(hundred) : ""].filter(Boolean);
  return `Rupees ${parts.join(" ") || "Zero"}${paise ? ` and ${twoDigits(paise)} Paise` : ""} Only`;
}

function PayslipView({ company, employees, run }: { company: Company; employees: Employee[]; run: PayrollRun | null }) {
  const [templateName, setTemplateName] = useState("Standard monthly payslip");
  const [visibleFields, setVisibleFields] = useState<string[]>(PAYSLIP_FIELDS);
  const [logo, setLogo] = useState("");
  const [selectedEmployee, setSelectedEmployee] = useState(employees[0]?.id ?? "");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    void (async () => {
      const result = await call<Array<{ name: string; is_default: boolean; layout: { visible_fields?: string[]; logo?: string } }>>(`/api/v1/payroll/payslip-templates?organization_id=${company.id}`);
      if (!result.ok) return;
      const template = result.data.find(item => item.is_default) ?? result.data[0];
      if (!template) return;
      setTemplateName(template.name);
      setVisibleFields(template.layout.visible_fields ?? PAYSLIP_FIELDS);
      setLogo(template.layout.logo ?? "");
    })();
  }, [company.id]);

  const row = run?.rows.find(item => item.employee_id === selectedEmployee);
  const employee = employees.find(item => item.id === selectedEmployee);
  const shows = (field: string) => visibleFields.includes(field);
  const currency = company.default_currency;
  const period = run?.month && run?.year ? `${monthName(run.month, run.year)} ${run.year}` : "";

  // Earnings and deductions as shown on the payslip. Any gap to the stored totals appears as an adjustment.
  const components = row?.components ?? {};
  const earnings: Array<[string, number]> = row ? [["Basic salary", Number(components.basic ?? row.basic_salary)]] : [];
  if (row) {
    for (const [key, label] of [["hra", "HRA"], ["allowances", "Allowances"], ["overtime", "Overtime"], ["incentives", "Incentives"], ["bonus", "Bonus"], ["arrears", "Arrears"]] as const) {
      if (Number(components[key] ?? 0)) earnings.push([label, Number(components[key])]);
    }
    const earningsGap = Number(row.gross_salary) - earnings.reduce((sum, [, amount]) => sum + amount, 0);
    if (Math.abs(earningsGap) >= 0.005) earnings.push(["Adjustment", earningsGap]);
  }
  const deductions: Array<[string, number]> = row ? [["Employee PF", Number(row.employee_pf)], ["Employee ESI", Number(row.employee_esi)], ["Professional tax", Number(row.professional_tax)], ["TDS", Number(row.tds)]] : [];
  if (row) {
    for (const [key, label] of [["salary_advance", "Salary advance"], ["loan_recovery", "Loan recovery"], ["other_deductions", "Other deductions"]] as const) {
      if (Number(components[key] ?? 0)) deductions.push([label, Number(components[key])]);
    }
    if (!components.other_deductions && !components.salary_advance && Number(row.other_deductions)) deductions.push(["Other deductions", Number(row.other_deductions)]);
    const totalDeductions = Number(row.gross_salary) - Number(row.net_salary);
    const deductionsGap = totalDeductions - deductions.reduce((sum, [, amount]) => sum + amount, 0);
    if (Math.abs(deductionsGap) >= 0.005) deductions.push(["Adjustment", deductionsGap]);
  }

  function toggle(field: string) {
    setVisibleFields(current => current.includes(field) ? current.filter(item => item !== field) : [...current, field]);
  }

  function loadLogo(file: File) {
    if (file.size > 300_000) { setNotice("Logo must be smaller than 300 KB."); return; }
    const reader = new FileReader();
    reader.onload = () => setLogo(String(reader.result));
    reader.readAsDataURL(file);
  }

  async function saveTemplate() {
    const result = await call(`/api/v1/payroll/payslip-templates`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organization_id: company.id, name: templateName, is_default: true, layout: { visible_fields: visibleFields, logo } }),
    });
    setNotice(result.ok ? "Payslip template saved as the default." : result.error);
  }

  // Downloads send the current layout, so the PDF always matches the preview.
  async function download(url: string, filename: string) {
    if (!run?.payroll_run_id) { setNotice("Calculate payroll before generating payslips."); return; }
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visible_fields: visibleFields, logo }) });
      if (!response.ok) { setNotice(await readError(response)); return; }
      downloadBlob(await response.blob(), filename);
    } catch {
      setNotice("Could not download the payslip.");
    }
  }

  const amountCell = "py-1 text-right tabular-nums";
  return <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
    <div className="space-y-4">
      <Field label="Template name"><input value={templateName} onChange={event => setTemplateName(event.target.value)} /></Field>
      <Field label="Preview employee"><select value={selectedEmployee} onChange={event => setSelectedEmployee(event.target.value)}>{employees.map(item => <option key={item.id} value={item.id}>{item.first_name} {item.last_name}</option>)}</select></Field>
      <div className="rounded-lg border p-3"><p className="mb-3 text-sm font-bold">Payslip sections</p>{PAYSLIP_FIELDS.map(field => <label key={field} className="flex items-center gap-2 py-1 text-sm"><input type="checkbox" checked={visibleFields.includes(field)} onChange={() => toggle(field)} />{field}</label>)}</div>
      <label className="block rounded-lg border p-3 text-sm font-semibold">Company logo (PNG or JPG, under 300 KB)<input type="file" accept="image/png,image/jpeg" className="mt-2 w-full" onChange={event => { const file = event.target.files?.[0]; if (file) loadLogo(file); }} /></label>
      {logo && <button onClick={() => setLogo("")} className="text-sm font-semibold text-red-600">Remove logo</button>}
      {notice && <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">{notice}</p>}
      <button onClick={() => void saveTemplate()} className="w-full rounded-lg border px-3 py-2.5 text-sm font-semibold">Save as default template</button>
    </div>
    <div>
      <div className="mb-3 flex justify-end gap-2">
        <button disabled={!row} onClick={() => row && void download(`/api/v1/payroll/runs/${run?.payroll_run_id}/payslip/${selectedEmployee}`, `payslip-${employee?.employee_number ?? "employee"}.pdf`)} className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-40">Download this payslip</button>
        <button disabled={!run?.payroll_run_id} onClick={() => void download(`/api/v1/payroll/runs/${run?.payroll_run_id}/payslips-bulk`, `payslips-${period.replace(" ", "-")}.zip`)} className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40">Download all payslips</button>
      </div>
      {row && run ? <div className="mx-auto max-w-2xl rounded-xl border bg-white p-8 text-sm text-slate-800">
        <div className="flex items-start gap-4 border-b-2 border-teal-700 pb-3">
          {shows("Company logo") && logo && <img src={logo} alt="Company logo" className="h-14 max-w-[150px] object-contain" />}
          <div><p className="text-lg font-bold">{company.name}</p><p className="text-slate-500">Payslip for {period}</p></div>
        </div>
        {(shows("Employee details") || shows("Payable days") || shows("LOP")) && <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 rounded bg-slate-50 p-3 text-xs">
          {shows("Employee details") && <><p><span className="text-slate-500">Employee name</span> <b className="float-right font-semibold">{row.employee_name}</b></p><p><span className="text-slate-500">Employee ID</span> <b className="float-right font-semibold">{row.employee_number}</b></p><p><span className="text-slate-500">Date of joining</span> <b className="float-right font-semibold">{employee?.hire_date ?? "—"}</b></p><p><span className="text-slate-500">Pay period</span> <b className="float-right font-semibold">{period}</b></p></>}
          {shows("Payable days") && <p><span className="text-slate-500">Payable days</span> <b className="float-right font-semibold">{money(row.payable_days)} of {Number(row.calendar_days)}</b></p>}
          {shows("LOP") && <p><span className="text-slate-500">LOP days</span> <b className="float-right font-semibold">{money(row.lop_days)}</b></p>}
        </div>}
        <div className="mt-4 grid grid-cols-2 gap-6">
          {shows("Earnings") && <table className="w-full"><thead><tr className="border-b font-bold text-teal-800"><th className="py-1 text-left">Earnings</th><th className="py-1 text-right font-normal text-slate-500">Amount ({currency})</th></tr></thead><tbody>{earnings.map(([label, amount]) => <tr key={label}><td className="py-1">{label}</td><td className={amountCell}>{money(amount)}</td></tr>)}<tr className="border-t font-bold text-teal-800"><td className="py-1">Gross earnings</td><td className={amountCell}>{money(row.gross_salary)}</td></tr></tbody></table>}
          {shows("Deductions") && <table className="w-full"><thead><tr className="border-b font-bold text-teal-800"><th className="py-1 text-left">Deductions</th><th className="py-1 text-right font-normal text-slate-500">Amount ({currency})</th></tr></thead><tbody>{deductions.map(([label, amount]) => <tr key={label}><td className="py-1">{label}</td><td className={amountCell}>{money(amount)}</td></tr>)}<tr className="border-t font-bold text-teal-800"><td className="py-1">Total deductions</td><td className={amountCell}>{money(Number(row.gross_salary) - Number(row.net_salary))}</td></tr></tbody></table>}
        </div>
        <div className="mt-5 rounded-lg border-2 border-teal-700 bg-emerald-50 p-4">
          <div className="flex items-center justify-between"><p className="font-bold text-teal-800">Net pay</p><p className="text-xl font-bold">{currency} {money(row.net_salary)}</p></div>
          {shows("Net pay in words") && <p className="mt-1 text-xs text-slate-500">{amountInWords(Number(row.net_salary))}</p>}
        </div>
        {shows("Employer contributions") && <div className="mt-5">
          <p className="border-b pb-1 font-bold text-teal-800">Employer contributions (for information)</p>
          <div className="mt-1 space-y-0.5 text-xs">
            {[["Employer EPF (3.67%)", components.employer_epf], ["Employer EPS (8.33%)", components.employer_eps], ["Employer EDLI (0.5%)", components.employer_edli], ["Employer ESI (3.25%)", components.employer_esi]].filter(([, value]) => Number(value ?? 0)).map(([label, value]) => <p key={label} className="flex justify-between"><span>{label}</span><span>{money(Number(value))}</span></p>)}
            <p className="flex justify-between font-semibold"><span>Total cost to company for the month</span><span>{money(row.employer_cost)}</span></p>
          </div>
        </div>}
        {shows("Footer") && <p className="mt-8 border-t pt-3 text-xs text-slate-500">This is a system-generated payslip and does not require a signature.</p>}
      </div> : <Empty title="No calculated payslip" detail="Calculate payroll for this period to preview and download payslips." />}
    </div>
  </div>;
}

// One row per employee, however many issues they have.
function groupExceptions(exceptions: RunException[]) {
  const groups = new Map<string, { key: string; name: string; items: RunException[] }>();
  for (const item of exceptions) {
    const key = item.employee_id ?? "company";
    const group = groups.get(key) ?? { key, name: item.employee_name || "Company-wide", items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return Array.from(groups.values());
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block text-sm font-semibold text-slate-700">{label}<div className="mt-2 [&>input]:w-full [&>input]:rounded-lg [&>input]:border [&>input]:px-3 [&>input]:py-2.5 [&>select]:w-full [&>select]:rounded-lg [&>select]:border [&>select]:px-3 [&>select]:py-2.5">{children}</div></label>; }
function Metric({ icon, label, value }: { icon?: React.ReactNode; label: string; value: string }) { return <div className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex items-center gap-2 text-slate-500">{icon}<p className="text-xs font-bold uppercase">{label}</p></div><p className="mt-2 text-xl font-bold">{value}</p></div>; }
function Status({ value, label }: { value: string; label?: string }) { const style = value === "approved" ? "bg-green-50 text-green-700" : value === "rejected" ? "bg-red-50 text-red-700" : value === "submitted" ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-600"; return <span className={`rounded-full px-2 py-1 text-xs font-bold ${style}`}>{label ?? value}</span>; }
function DataTable({ headers, children }: { headers: string[]; children: React.ReactNode }) { return <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{headers.map(header => <th key={header} className="p-3">{header}</th>)}</tr></thead><tbody>{children}</tbody></table></div>; }
function Empty({ title, detail }: { title: string; detail: string }) { return <div className="rounded-xl border border-dashed p-10 text-center"><p className="font-bold">{title}</p><p className="mt-1 text-sm text-slate-500">{detail}</p></div>; }
