import { useState } from "react";

export interface CompanyContext { id: string; name: string; code: string; default_currency: string }
export interface EmployeeContext { id: string; employee_number: string; first_name: string; last_name: string; email: string; hire_date: string; status: string }

export function PayrollWorkspace({ company, employees }: { company: CompanyContext; employees: EmployeeContext[] }) {
  const [tab, setTab] = useState("Overview");
  const [status, setStatus] = useState("Draft");
  const tabs = ["Overview", "Salary structures", "Employee payroll", "Tax & compliance", "Payroll runs", "Payment exports"];

  return <div className="space-y-5">
    <div className="grid gap-4 md:grid-cols-4">
      {[["Pay period", "Nov 1–30, 2026"], ["Payment date", "Nov 30, 2026"], ["Employees", String(employees.length)], ["Net payroll", `${company.default_currency} 186,420.00`]].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs font-bold uppercase text-slate-400">{label}</p><p className="mt-2 font-bold">{value}</p></div>)}
    </div>
    <article className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex gap-1 overflow-x-auto border-b px-4 pt-3">{tabs.map(item => <button key={item} onClick={() => setTab(item)} className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold ${tab === item ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500"}`}>{item}</button>)}</div>
      <div className="p-5">
        {tab === "Overview" && <div className="grid gap-4 lg:grid-cols-3"><Panel title="Payroll status" value={status} /><Panel title="Gross earnings" value="INR 248,600.00" /><Panel title="Deductions & tax" value="INR 62,180.00" />
          <div className="lg:col-span-3 flex flex-wrap gap-2 rounded-lg bg-slate-50 p-4"><button onClick={() => setStatus("Calculated")} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Calculate payroll</button><button onClick={() => setStatus("Approved")} className="rounded-lg border bg-white px-4 py-2 text-sm font-semibold">Approve payroll</button><button onClick={() => setStatus("Finalized")} className="rounded-lg border bg-white px-4 py-2 text-sm font-semibold">Finalize payroll</button></div></div>}
        {tab === "Salary structures" && <div className="space-y-2"><ActionRow title="Standard monthly" detail="Base, allowance, bonus, deduction" /><ActionRow title="Hourly contract" detail="Hours, overtime, shift allowance" /><ActionRow title="Executive" detail="Salary, incentive, employer benefits" /></div>}
        {tab === "Employee payroll" && <DataTable headers={["Employee", "Structure", "Base salary", "Net estimate", "Action"]}>{employees.map((employee, index) => <tr key={employee.id} className="border-t"><td className="p-4"><b>{employee.first_name} {employee.last_name}</b><br/><small>{employee.employee_number}</small></td><td className="p-4">Standard monthly</td><td className="p-4">{company.default_currency} {(4200 + index * 650).toLocaleString()}</td><td className="p-4 font-semibold">{company.default_currency} {(3550 + index * 520).toLocaleString()}</td><td className="p-4 text-brand-700">Configure</td></tr>)}</DataTable>}
        {tab === "Tax & compliance" && <div className="grid gap-4 md:grid-cols-2"><ActionCard title="Tax profiles" detail="Jurisdiction, residency, filing status and effective dates" /><ActionCard title="Statutory contributions" detail="Employer and employee rates, limits and caps" /><ActionCard title="Tax declarations" detail="Review declarations and supporting documents" /><ActionCard title="Statutory reports" detail="Generate jurisdiction-specific payroll reports" /></div>}
        {tab === "Payroll runs" && <div className="space-y-2"><ActionRow title="Regular · November 2026" detail="Draft · immutable snapshot pending" /><ActionRow title="Regular · October 2026" detail="Finalized" /><ActionRow title="Supplementary · September 2026" detail="Paid" /></div>}
        {tab === "Payment exports" && <div className="grid gap-4 md:grid-cols-3"><ActionCard title="Bank payment file" detail="Generate approved transfer batch" /><ActionCard title="Ledger export" detail="Export debit and credit payroll entries" /><ActionCard title="Payslip archive" detail="Generate and distribute payslip PDFs" /></div>}
      </div>
    </article>
  </div>;
}

function Panel({ title, value }: { title: string; value: string }) { return <div className="rounded-xl border border-slate-100 p-5"><p className="text-sm text-slate-500">{title}</p><p className="mt-2 text-xl font-bold">{value}</p></div>; }
function ActionRow({ title, detail }: { title: string; detail: string }) { return <div className="flex items-center justify-between rounded-lg border border-slate-100 p-4"><div><p className="font-semibold">{title}</p><p className="text-sm text-slate-500">{detail}</p></div><button className="text-sm font-semibold text-brand-700">Configure</button></div>; }
function ActionCard({ title, detail }: { title: string; detail: string }) { return <button className="rounded-xl border border-slate-200 p-5 text-left hover:border-brand-300"><p className="font-bold">{title}</p><p className="mt-2 text-sm text-slate-500">{detail}</p></button>; }
function DataTable({ headers, children }: { headers: string[]; children: React.ReactNode }) { return <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{headers.map(header => <th key={header} className="p-4">{header}</th>)}</tr></thead><tbody>{children}</tbody></table></div>; }
