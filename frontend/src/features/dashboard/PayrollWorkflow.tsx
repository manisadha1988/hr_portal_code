import { useEffect, useState } from "react";
import { X } from "lucide-react";

interface CompanyContext { id: string; name: string; code: string; default_currency: string }
interface EmployeeContext { id: string; employee_number: string; first_name: string; last_name: string; email: string; hire_date: string; status: string }

export function PayrollWorkflow({ company, employees }: { company: CompanyContext; employees: EmployeeContext[] }) {
  const [tab, setTab] = useState("Monthly inputs");
  const [inputStatus, setInputStatus] = useState("Draft");
  const [runStatus, setRunStatus] = useState("Not initiated");
  const [selectedEmployee, setSelectedEmployee] = useState(employees[0]?.id ?? "");
  const [payrollInputs, setPayrollInputs] = useState<Array<{ id: string; input_type: string; status: string; payload: Record<string, unknown> }>>([]);
  const [payrollRunId, setPayrollRunId] = useState("");
  const [verification, setVerification] = useState<{ rows: unknown[]; exceptions: unknown[]; can_finalize: boolean } | null>(null);
  const [inputModal, setInputModal] = useState<string | null>(null);
  const [inputAmount, setInputAmount] = useState("");
  const [message, setMessage] = useState("");
  const tabs = ["Monthly inputs", "Input approval", "Initiate payroll", "Calculation", "Verification", "Comparison", "Payslips"];
  const inputs = ["New joiners", "Employee exits", "Salary revisions", "Attendance data", "LOP days", "Overtime", "Incentives", "Bonus", "Salary advance", "Loan recovery", "Other deductions", "Bank account changes"];
  const inputTypeMap: Record<string, string> = {
    "New joiners": "new_joiners", "Employee exits": "employee_exits", "Salary revisions": "salary_revisions",
    "Attendance data": "attendance", "LOP days": "lop", "Overtime": "overtime", "Incentives": "incentives",
    "Bonus": "bonus", "Salary advance": "salary_advance", "Loan recovery": "loan_recovery",
    "Other deductions": "other_deductions", "Bank account changes": "bank_changes",
  };

  useEffect(() => {
    fetch(`/api/v1/payroll/inputs?organization_id=${company.id}&month=11&year=2026`)
      .then(response => response.ok ? response.json() : [])
      .then(data => setPayrollInputs(Array.isArray(data) ? data : []))
      .catch(() => setPayrollInputs([]));
  }, [company.id]);

  async function saveInput() {
    if (!inputModal) return;
    const response = await fetch("/api/v1/payroll/inputs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organization_id: company.id, employee_id: inputModal === "lop" || inputModal === "salary_advance" || inputModal === "loan_recovery" ? selectedEmployee || null : null, month: 11, year: 2026, input_type: inputModal, payload: inputModal === "lop" ? { lop_days: Number(inputAmount) } : { amount: Number(inputAmount) } }),
    });
    if (response.ok) {
      const saved = await response.json();
      setPayrollInputs(current => [saved, ...current]);
      setInputModal(null); setInputAmount(""); setMessage("Payroll input saved.");
    } else setMessage(await response.text());
  }

  async function submitInput(inputId: string) {
    const response = await fetch(`/api/v1/payroll/inputs/${inputId}/submit`, { method: "POST" });
    if (response.ok) setPayrollInputs(current => current.map(input => input.id === inputId ? { ...input, status: "submitted" } : input));
  }

  async function approveInput(inputId: string) {
    const response = await fetch(`/api/v1/payroll/inputs/${inputId}/approve`, { method: "POST" });
    if (response.ok) setPayrollInputs(current => current.map(input => input.id === inputId ? { ...input, status: "approved" } : input));
  }

  async function rejectInput(inputId: string) {
    await fetch(`/api/v1/payroll/inputs/${inputId}/reject?reason=Returned%20for%20correction`, { method: "POST" });
    setPayrollInputs(current => current.map(input => input.id === inputId ? { ...input, status: "rejected" } : input));
  }

  async function calculatePayroll() {
    const response = await fetch(`/api/v1/payroll/runs/${company.id}/calculate?month=11&year=2026`, { method: "POST" });
    if (!response.ok) { setMessage(await response.text()); return; }
    const result = await response.json();
    setPayrollRunId(result.payroll_run_id); setRunStatus("Calculated"); setMessage(`${result.employees_processed} employees calculated.`);
  }

  async function loadVerification() {
    if (!payrollRunId) { setMessage("Calculate payroll before verification."); return; }
    const response = await fetch(`/api/v1/payroll/runs/${payrollRunId}/verification`);
    if (response.ok) setVerification(await response.json());
  }

  return <div className="space-y-5">
    {inputModal && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-bold">Enter payroll input</h2>
          <button onClick={() => setInputModal(null)}><X size={20} /></button>
        </div>
        <div className="space-y-4">
          <Field label="Employee">
            <select value={selectedEmployee} onChange={event => setSelectedEmployee(event.target.value)}>
              <option value="">Company-wide / not employee-specific</option>
              {employees.map(employee => <option key={employee.id} value={employee.id}>{employee.first_name} {employee.last_name} ({employee.employee_number})</option>)}
            </select>
          </Field>
          <Field label={inputModal === "lop" ? "LOP days" : "Amount / value"}>
            <input type="number" step="0.01" value={inputAmount} onChange={event => setInputAmount(event.target.value)} placeholder="Enter value" />
          </Field>
          <div className="flex justify-end gap-2">
            <button onClick={() => setInputModal(null)} className="rounded-lg border px-4 py-2 text-sm font-semibold">Cancel</button>
            <button onClick={saveInput} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Save input</button>
          </div>
        </div>
      </div>
    </div>}

    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {[["Company", company.name], ["Payroll period", "November 2026"], ["Input status", inputStatus], ["Payroll status", runStatus]].map(([label, value]) => <Card key={label} label={label} value={value} />)}
    </div>

    <article className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex gap-1 overflow-x-auto border-b px-4 pt-3">{tabs.map(item => <button key={item} onClick={() => setTab(item)} className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold ${tab === item ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500"}`}>{item}</button>)}</div>
      <div className="p-5">
        {tab === "Monthly inputs" && <div className="space-y-5"><Header title="Monthly payroll inputs" description="HR prepares and submits mandatory monthly payroll inputs." action="Submit for approval" onAction={() => setInputStatus("Submitted")} /><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{inputs.map((name) => <div key={name} className="rounded-xl border border-slate-200 p-4"><div className="flex items-start justify-between"><div><p className="font-semibold">{name}</p><p className="mt-1 text-xs text-slate-500">Responsible: HR Team</p></div><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-bold">{payrollInputs.filter(input => input.input_type === inputTypeMap[name]).length}</span></div><div className="mt-4 flex gap-2"><button onClick={() => setInputModal(inputTypeMap[name])} className="flex-1 rounded-lg border px-3 py-2 text-sm font-semibold">Enter</button><button onClick={() => setInputModal(inputTypeMap[name])} className="rounded-lg border px-3 py-2 text-sm">Import</button></div></div>)}</div><Exception title="Mandatory validation alerts" detail="Missing bank details for 2 employees · Attendance incomplete for 1 employee · Salary revision pending approval" /></div>}

        {tab === "Input approval" && <div className="space-y-5"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Total records" value="248" /><Metric label="Validated" value="245" /><Metric label="Exceptions" value="3" /><Metric label="Approval" value={inputStatus === "Approved" ? "Approved" : "Pending"} /></div><DataTable headers={["Input", "Records", "Status", "Owner"]}>{inputs.map(name => <tr key={name} className="border-t"><td className="p-3 font-semibold">{name}</td><td className="p-3">0</td><td className="p-3"><Badge text="Validated" tone="green" /></td><td className="p-3">HR</td></tr>)}</DataTable><div className="flex justify-end gap-2"><button onClick={() => setInputStatus("Rejected")} className="rounded-lg border px-4 py-2 text-sm font-semibold">Return for correction</button><button onClick={() => setInputStatus("Approved")} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Approve payroll inputs</button></div></div>}

        {tab === "Initiate payroll" && <div className="grid gap-5 lg:grid-cols-3"><div className="lg:col-span-2 grid gap-4 sm:grid-cols-2"><Field label="Company"><input value={company.name} readOnly /></Field><Field label="Payroll month"><select><option>November 2026</option><option>December 2026</option></select></Field><Field label="Payroll year"><select><option>2026</option><option>2027</option></select></Field><Field label="Payroll frequency"><select><option>Monthly</option><option>Fortnightly</option><option>Weekly</option></select></Field><Field label="Processing type"><select><option>Regular payroll</option><option>Supplementary payroll</option><option>Retroactive payroll</option><option>Reversal</option></select></Field><Field label="Cut-off date"><input type="date" defaultValue="2026-11-25" /></Field></div><div className="rounded-xl border border-slate-200 bg-slate-50 p-5"><p className="font-bold">Pre-run checklist</p><div className="mt-4 space-y-3 text-sm"><Check label="Payroll inputs approved" ok={payrollInputs.some(input => input.status === "approved")} /><Check label="Bank details available" ok /><Check label="Attendance complete" ok /><Check label="Salary revisions approved" ok /></div><button disabled={!payrollInputs.some(input => input.status === "approved")} onClick={() => setTab("Calculation")} className="mt-5 w-full rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">Initiate payroll</button></div></div>}

        {tab === "Calculation" && <div className="space-y-5"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Calendar days" value="30" /><Metric label="Paid holidays" value="2" /><Metric label="Weekly offs" value="8" /><Metric label="LOP days" value="0.5" /></div><div className="grid gap-4 lg:grid-cols-3"><ActionCard title="Employee calculation" detail="Payable days and net salary employee-wise" /><ActionCard title="Bulk recalculation" detail="Recalculate all approved employees" /><ActionCard title="Salary revision impact" detail="Preview arrears and effective-date impact" /></div><FormulaBox /><button onClick={calculatePayroll} className="rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white">Calculate company payroll</button></div>}

        {tab === "Verification" && <div className="space-y-4"><div className="flex justify-between"><div><h2 className="text-lg font-bold">Payroll verification</h2><p className="mt-1 text-sm text-slate-500">Review calculated rows and resolve mandatory exceptions.</p></div><button onClick={loadVerification} className="h-fit rounded-lg border px-4 py-2 text-sm font-semibold">Load verification</button></div>{verification ? <Verification employees={employees} selectedEmployee={selectedEmployee} onSelect={setSelectedEmployee} company={company} /> : <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">Calculate payroll, then load verification.</div>}</div>}

        {tab === "Comparison" && <Comparison employees={employees} currency={company.default_currency} />}
        {tab === "Payslips" && <PayslipDesigner company={company} employees={employees} />}
      </div>
    </article>
  </div>;
}

function Card({ label, value }: { label: string; value: string }) { return <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs font-bold uppercase text-slate-400">{label}</p><p className="mt-2 font-bold">{value}</p></div>; }
function Header({ title, description, action, onAction }: { title: string; description: string; action: string; onAction: () => void }) { return <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-lg font-bold">{title}</h2><p className="mt-1 text-sm text-slate-500">{description}</p></div><div className="flex gap-2"><button className="rounded-lg border px-4 py-2 text-sm font-semibold">Download template</button><button className="rounded-lg border px-4 py-2 text-sm font-semibold">Upload Excel</button><button onClick={onAction} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">{action}</button></div></div>; }
function Metric({ label, value }: { label: string; value: string }) { return <div className="rounded-xl border border-slate-200 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-2 text-xl font-bold">{value}</p></div>; }
function Badge({ text, tone }: { text: string; tone: "green" | "amber" | "red" }) { const styles = tone === "green" ? "bg-green-50 text-green-700" : tone === "amber" ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700"; return <span className={`rounded-full px-2 py-1 text-xs font-bold ${styles}`}>{text}</span>; }
function Exception({ title, detail }: { title: string; detail: string }) { return <div className="rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="font-semibold text-amber-900">{title}</p><p className="mt-1 text-sm text-amber-800">{detail}</p></div>; }
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block text-sm font-semibold text-slate-700">{label}<div className="mt-2 [&>input]:w-full [&>input]:rounded-lg [&>input]:border [&>input]:px-3 [&>input]:py-2.5 [&>select]:w-full [&>select]:rounded-lg [&>select]:border [&>select]:px-3 [&>select]:py-2.5">{children}</div></label>; }
function Check({ label, ok }: { label: string; ok: boolean }) { return <div className="flex items-center justify-between"><span>{label}</span><Badge text={ok ? "Ready" : "Missing"} tone={ok ? "green" : "red"} /></div>; }
function ActionCard({ title, detail }: { title: string; detail: string }) { return <button className="rounded-xl border border-slate-200 p-5 text-left hover:border-brand-300"><p className="font-bold">{title}</p><p className="mt-2 text-sm text-slate-500">{detail}</p></button>; }
function FormulaBox() { return <div className="rounded-xl border p-5"><p className="font-bold">Calculation formula</p><div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-4 text-sm"><Formula label="Gross earnings" value="Basic + allowances + incentives + bonus" /><Formula label="LOP" value="Salary × LOP days ÷ payable basis" /><Formula label="Deductions" value="PF + ESI + PT + TDS + recoveries" /><Formula label="Net salary" value="Gross earnings − employee deductions" /></div></div>; }
function Formula({ label, value }: { label: string; value: string }) { return <div className="rounded-lg bg-slate-50 p-3"><p className="font-semibold">{label}</p><p className="mt-1 text-xs text-slate-500">{value}</p></div>; }

function Verification({ employees, selectedEmployee, onSelect, company }: { employees: EmployeeContext[]; selectedEmployee: string; onSelect: (id: string) => void; company: CompanyContext }) {
  return <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Negative net pay" value="0" /><Metric label="Zero salary" value="0" /><Metric label="Missing bank" value="2" /><Metric label="Mandatory exceptions" value="3" /></div><DataTable headers={["Employee", "Payable days", "Gross", "PF", "ESI", "PT", "TDS", "Net", "Employer cost"]}>{employees.map((employee, index) => <tr key={employee.id} onClick={() => onSelect(employee.id)} className={`border-t cursor-pointer ${selectedEmployee === employee.id ? "bg-brand-50" : "hover:bg-slate-50"}`}><td className="p-3"><b>{employee.first_name} {employee.last_name}</b><br/><small>{employee.employee_number}</small></td><td className="p-3">30</td><td className="p-3">{company.default_currency} {(4200 + index * 650).toLocaleString()}</td><td className="p-3">420</td><td className="p-3">126</td><td className="p-3">200</td><td className="p-3">350</td><td className="p-3 font-bold">{company.default_currency} {(3550 + index * 520).toLocaleString()}</td><td className="p-3">{company.default_currency} {(4700 + index * 700).toLocaleString()}</td></tr>)}</DataTable><div className="flex justify-end"><button className="rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white">Resolve exceptions and submit for approval</button></div></div>;
}

function Comparison({ employees, currency }: { employees: EmployeeContext[]; currency: string }) { return <div className="space-y-4"><div className="grid gap-3 md:grid-cols-4"><Metric label="Gross variation" value="+4.2%" /><Metric label="Net variation" value="+3.8%" /><Metric label="PF variation" value="+1.1%" /><Metric label="CTC variation" value="+3.9%" /></div><DataTable headers={["Employee", "Previous net", "Current net", "Variation", "Status"]}>{employees.map((employee, index) => <tr key={employee.id} className="border-t"><td className="p-3"><b>{employee.first_name} {employee.last_name}</b></td><td className="p-3">{currency} {(3000 + index * 500).toLocaleString()}</td><td className="p-3">{currency} {(3550 + index * 520).toLocaleString()}</td><td className="p-3 text-green-700">+{(4 + index * 0.3).toFixed(1)}%</td><td className="p-3"><Badge text="Within limit" tone="green" /></td></tr>)}</DataTable></div>; }

function PayslipDesigner({ company, employees }: { company: CompanyContext; employees: EmployeeContext[] }) {
  const [templateName, setTemplateName] = useState("Standard monthly payslip");
  return <div className="grid gap-5 lg:grid-cols-[280px_1fr]"><div className="space-y-4"><Field label="Template name"><input value={templateName} onChange={event => setTemplateName(event.target.value)} /></Field><div className="rounded-lg border p-3"><p className="mb-3 text-sm font-bold">Visible fields</p>{["Company logo", "Company address", "Employee details", "Payable days", "LOP days", "Earnings", "Deductions", "Employer contributions", "Net salary in words", "Footer declaration"].map(field => <label key={field} className="flex items-center gap-2 py-1 text-sm"><input type="checkbox" defaultChecked />{field}</label>)}</div><button className="w-full rounded-lg border px-3 py-2.5 text-sm font-semibold">Upload company logo</button></div><div><div className="mb-4 flex justify-end gap-2"><button className="rounded-lg border px-3 py-2 text-sm font-semibold">Preview</button><button className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white">Generate bulk PDFs</button></div><div className="mx-auto max-w-xl rounded-xl border bg-white p-8 shadow-sm"><div className="border-b pb-5"><p className="text-xl font-bold">{company.name}</p><p className="mt-1 text-sm text-slate-500">Payroll statement · November 2026</p></div><div className="mt-5 grid grid-cols-2 gap-4 text-sm"><div><b>{employees[0]?.first_name ?? "Employee"} {employees[0]?.last_name ?? "Name"}</b><p className="text-slate-500">{employees[0]?.employee_number ?? "EMP-0001"}</p></div><div className="text-right"><p>Payable days: 30</p><p>LOP: 0</p></div></div><div className="mt-6 grid grid-cols-2 gap-6 text-sm"><div><p className="mb-2 font-bold">Earnings</p><p className="flex justify-between"><span>Basic</span><b>INR 4,200</b></p><p className="flex justify-between"><span>HRA</span><b>INR 1,680</b></p></div><div><p className="mb-2 font-bold">Deductions</p><p className="flex justify-between"><span>PF</span><b>INR 420</b></p><p className="flex justify-between"><span>TDS</span><b>INR 350</b></p></div></div><div className="mt-6 flex justify-between border-t pt-4 text-lg"><b>Net salary</b><b>{company.default_currency} 5,100.00</b></div><p className="mt-2 text-xs text-slate-500">Salary in words: Five thousand one hundred only</p></div></div></div>;
}

function DataTable({ headers, children }: { headers: string[]; children: React.ReactNode }) { return <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{headers.map(header => <th key={header} className="p-3">{header}</th>)}</tr></thead><tbody>{children}</tbody></table></div>; }
