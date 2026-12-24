import { FormEvent, useEffect, useState } from "react";
import {
  Building2, CalendarDays, ChevronDown, ClipboardCheck, LayoutDashboard,
  Settings, ShieldCheck, Users, WalletCards, X,
} from "lucide-react";
import { PayrollPortal } from "./PayrollPortal";
import { LeaveWorkspace } from "./LeaveWorkspace";
import { Employee, EmployeesPanel } from "./EmployeeWorkspace";
import { CompanyForm, type CompanyDetail } from "./CompanyForm";

type Company = CompanyDetail;

interface CompanySummary {
  organization_id: string;
  employees: number;
  active_employees: number;
  pending_approval: number;
  current_payroll: { status: "executed" | "not_executed"; label: string; employees: number; executed_at: string | null };
  on_leave_today: number;
  approved_leave_days_month: string;
  pending_leave_requests: number;
  latest_payroll: { month: number; year: number; employees: number; gross: string; net: string } | null;
}

// Placeholder companies shown only until the company list loads from the server.
const fallbackCompanies = [
  { id: "1", name: "Acme Technologies", code: "ACME", default_currency: "INR", timezone: "UTC" },
  { id: "2", name: "Nova Retail Group", code: "NRG", default_currency: "INR", timezone: "UTC" },
  { id: "3", name: "Orbit Consulting", code: "ORB", default_currency: "INR", timezone: "UTC" },
] as Company[];

const PORTFOLIO_SECTIONS: string[] = ["Dashboard", "Companies"];

const navigation = [
  ["Dashboard", LayoutDashboard], ["Companies", Building2], ["Employees", Users],
  ["Payroll", WalletCards], ["Leave & Attendance", CalendarDays], ["Approvals", ClipboardCheck],
  ["Roles & Responsibilities", ShieldCheck], ["Settings", Settings],
] as const;

export function ProductionDashboard({ onLogout }: { onLogout: () => void }) {
  const [companies, setCompanies] = useState<Company[]>(fallbackCompanies);
  const [summaries, setSummaries] = useState<Record<string, CompanySummary>>({});
  const [onLeave, setOnLeave] = useState<Record<string, string>>({});
  const [leaveTick, setLeaveTick] = useState(0);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<Company>(fallbackCompanies[0]);
  const [activeSection, setActiveSection] = useState("Dashboard");
  // undefined company = registering a new one; a company = editing it. null = form closed.
  const [companyForm, setCompanyForm] = useState<{ company?: Company } | null>(null);
  const [message, setMessage] = useState("");

  // The employees endpoint returns at most 200 rows per call, so read every page.
  async function fetchAllEmployees(): Promise<Employee[] | null> {
    const all: Employee[] = [];
    for (let offset = 0; ; offset += 200) {
      const response = await fetch(`/api/v1/employees?limit=200&offset=${offset}`);
      if (!response.ok) return null;
      const page = await response.json() as Employee[];
      all.push(...page);
      if (page.length < 200) return all;
    }
  }

  async function loadData() {
    try {
      const [companyResponse, employeeList, summaryResponse] = await Promise.all([
        fetch("/api/v1/organizations"), fetchAllEmployees(), fetch("/api/v1/organizations/summary"),
      ]);
      if (summaryResponse.ok) {
        const rows = await summaryResponse.json() as CompanySummary[];
        setSummaries(Object.fromEntries(rows.map(row => [row.organization_id, row])));
      }
      if (companyResponse.ok) {
        const dbCompanies = await companyResponse.json() as Company[];
        if (dbCompanies.length) {
          setCompanies(dbCompanies);
          // Keep the company the user is working on after a refresh; fall back to the first one only if it no longer exists.
          setSelectedCompany(current => dbCompanies.find(company => company.id === current.id) ?? dbCompanies[0]);
        }
      }
      if (employeeList) setEmployees(employeeList);
    } catch {
      setMessage("Database unavailable. Showing a local preview.");
    }
  }

  useEffect(() => { void loadData(); }, []);

  // Who is on approved leave today for the selected company.
  useEffect(() => {
    void (async () => {
      const response = await fetch(`/api/v1/leave/on-leave?organization_id=${selectedCompany.id}`);
      if (!response.ok) { setOnLeave({}); return; }
      const data = await response.json() as { employees: Array<{ employee_id: string; leave_type_code: string }> };
      setOnLeave(Object.fromEntries(data.employees.map(item => [item.employee_id, item.leave_type_code])));
    })();
  }, [selectedCompany.id, leaveTick, summaries]);

  async function refreshLeaveData() {
    await loadData();
    setLeaveTick(tick => tick + 1);
  }

  function openCompanyEditor(company?: Company) {
    setCompanyForm({ company });
  }

  async function onCompanySaved(saved: Company) {
    setCompanyForm(null);
    setMessage(`${saved.name} saved as ${saved.company_id}.`);
    await loadData();
  }

  async function deleteCompany(company: Company) {
    if (!window.confirm(`Delete ${company.name}?`)) return;
    const response = await fetch(`/api/v1/organizations/${company.id}`, { method: "DELETE" });
    if (!response.ok) { setMessage(await response.text()); return; }
    setMessage("Company deleted."); await loadData();
  }

  const selectedEmployees = employees.filter(employee => employee.organization_id === selectedCompany.id);
  const isPortfolio = PORTFOLIO_SECTIONS.includes(activeSection);

  // Dashboard and Companies cover all companies; the rest work on the selected company.
  function navButtons(portfolio: boolean) {
    return navigation
      .filter(([label]) => PORTFOLIO_SECTIONS.includes(label) === portfolio)
      .map(([label, Icon]) => (
        <button key={label} onClick={() => setActiveSection(label)} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold ${activeSection === label ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-50"}`}><Icon size={18} />{label}</button>
      ));
  }

  return (
    <main className="flex min-h-screen bg-slate-50">
      {message && <div className="fixed right-6 top-6 z-[60] max-w-sm rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm shadow-xl"><div className="flex items-start gap-3"><span className="flex-1">{message}</span><button onClick={() => setMessage("")}><X size={16} /></button></div></div>}

      {companyForm && (
        <CompanyForm company={companyForm.company} onClose={() => setCompanyForm(null)} onSaved={onCompanySaved} />
      )}

      <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white lg:block">
        <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-5"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-sm font-bold text-white">HR</div><div><p className="font-bold text-slate-900">People OS</p><p className="text-xs text-slate-500">Super Admin</p></div></div>
        <div className="p-4">
          <nav className="space-y-1">{navButtons(true)}</nav>
          <label className="mt-5 mb-5 block"><span className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-400">Current company</span><div className="relative"><Building2 className="absolute left-3 top-3 text-slate-400" size={16} /><select value={selectedCompany.id} onChange={event => setSelectedCompany(companies.find(company => company.id === event.target.value) ?? companies[0])} className="w-full appearance-none rounded-lg border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-8 text-sm font-semibold"><option value="" disabled>Select company</option>{companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}</select><ChevronDown className="absolute right-3 top-3 text-slate-400" size={16} /></div></label>
          <nav className="space-y-1">{navButtons(false)}</nav>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-6 py-4"><div className="mx-auto flex max-w-7xl items-center justify-between"><div>{isPortfolio
              ? <><p className="text-xs font-bold text-brand-700">SUPER ADMIN</p><p className="font-bold text-slate-900">All companies</p></>
              : <><p className="text-xs font-bold text-brand-700">SUPER ADMIN · {selectedCompany.code}</p><p className="font-bold text-slate-900">{selectedCompany.name}</p></>}</div><button onClick={onLogout} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">Sign out</button></div></header>
        <section className="mx-auto max-w-7xl px-6 py-8">
          <h1 className="mb-7 text-3xl font-bold text-slate-900">{activeSection}</h1>
          {activeSection === "Dashboard" && <DashboardContent companies={companies} summaries={summaries} employeeCount={employees.length} />}
          {activeSection === "Companies" && <CompaniesContent companies={companies} selectedId={selectedCompany.id} summaries={summaries} onSelect={setSelectedCompany} onAdd={() => openCompanyEditor()} onEdit={openCompanyEditor} onDelete={deleteCompany} />}
          {activeSection === "Employees" && <EmployeesPanel company={selectedCompany} employees={selectedEmployees} onLeave={onLeave} onChanged={loadData} onMessage={setMessage} />}
          {activeSection === "Payroll" && <PayrollPortal company={selectedCompany} employees={selectedEmployees} />}
          {activeSection === "Leave & Attendance" && <LeaveWorkspace company={selectedCompany} employees={selectedEmployees} onChanged={refreshLeaveData} />}
          {activeSection === "Approvals" && <LeaveWorkspace company={selectedCompany} employees={selectedEmployees} initialTab="Requests" initialStatus="pending" title="Leave approvals" onChanged={refreshLeaveData} />}
          {activeSection === "Roles & Responsibilities" && <RolesContent />}
          {activeSection === "Settings" && <div className="rounded-xl border border-slate-200 bg-white p-6"><p className="text-center text-sm text-slate-500">Coming soon!</p></div>}
        </section>
      </div>
    </main>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) { return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"><div className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl"><div className="mb-6 flex items-center justify-between"><h2 className="text-xl font-bold">{title}</h2><button onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100"><X size={20} /></button></div>{children}</div></div>; }
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block text-sm font-semibold text-slate-700">{label}<div className="mt-2 [&>input]:w-full [&>input]:rounded-lg [&>input]:border [&>input]:border-slate-300 [&>input]:px-3 [&>input]:py-2.5 [&>input]:outline-none [&>select]:w-full [&>select]:rounded-lg [&>select]:border [&>select]:border-slate-300 [&>select]:px-3 [&>select]:py-2.5 [&>select]:outline-none">{children}</div></label>; }
function ModalActions({ onClose, submitLabel }: { onClose: () => void; submitLabel: string }) { return <div className="flex justify-end gap-3 border-t border-slate-100 pt-5"><button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-700">Cancel</button><button type="submit" className="rounded-lg bg-brand-600 px-4 py-2.5 font-semibold text-white hover:bg-brand-700">{submitLabel}</button></div>; }

function DashboardContent({ companies, summaries, employeeCount }: { companies: Company[]; summaries: Record<string, CompanySummary>; employeeCount: number }) {
  const all = Object.values(summaries);
  const sum = (pick: (item: CompanySummary) => number) => all.reduce((total, item) => total + pick(item), 0);
  const grossTotal = all.reduce((total, item) => total + Number(item.latest_payroll?.gross ?? 0), 0);
  const currency = companies[0]?.default_currency ?? "INR";
  const cards = [
    ["Employees", String(all.length ? sum(item => item.employees) : employeeCount)],
    ["Latest payroll gross", all.some(item => item.latest_payroll) ? `${currency} ${grossTotal.toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "Not calculated"],
    ["Pending leave requests", String(sum(item => item.pending_leave_requests))],
    ["On approved leave today", String(sum(item => item.on_leave_today))],
  ];

  return (
    <>
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value]) => (
          <article key={label} className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-sm text-slate-500">{label}</p>
            <p className="mt-2 text-2xl font-bold">{value}</p>
          </article>
        ))}
      </div>
      <article className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="mb-4 text-lg font-bold">Managed companies</h2>
        <div className="grid gap-3 md:grid-cols-3">
          {companies.map(company => (
            <div key={company.id} className="rounded-lg border border-slate-100 p-4">
              <p className="font-semibold">{company.name}</p>
              <p className="mt-1 text-xs text-slate-500">{[company.company_id, company.code, company.default_currency].filter(Boolean).join(" · ")}</p>
            </div>
          ))}
        </div>
      </article>
    </>
  );
}
function CompaniesContent({ companies, selectedId, summaries, onSelect, onAdd, onEdit, onDelete }: { companies: Company[]; selectedId: string; summaries: Record<string, CompanySummary>; onSelect: (company: Company) => void; onAdd: () => void; onEdit: (company: Company) => void; onDelete: (company: Company) => void }) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="mb-5 flex items-center justify-between">
        <h2 className="text-lg font-bold">Managed companies</h2>
        <button onClick={onAdd} className="rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white">Add company</button>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {companies.map(company => (
          <div key={company.id} className={`rounded-xl border p-5 ${company.id === selectedId ? "border-brand-600 bg-brand-50/50 ring-2 ring-brand-100" : "border-slate-200"}`}>
            <button onClick={() => onSelect(company)} className="w-full text-left">
              <div className="mb-4 flex items-center justify-between">
                <Building2 className="text-brand-600" size={22} />
                {company.id === selectedId && <span className="rounded-full bg-brand-600 px-2.5 py-0.5 text-xs font-semibold text-white">Selected</span>}
              </div>
              <p className="font-bold">{company.name}</p>
              <p className="mt-1 text-xs text-slate-500">{[company.company_id, company.code, company.default_currency].filter(Boolean).join(" · ")}</p>
            </button>
            <CompanyFacts summary={summaries[company.id]} currency={company.default_currency} />
            <div className="mt-4 flex gap-4 border-t border-slate-100 pt-3">
              <button onClick={() => onEdit(company)} className="text-sm font-semibold text-brand-700">Edit</button>
              <button onClick={() => onDelete(company)} className="text-sm font-semibold text-red-600">Delete</button>
            </div>
          </div>
        ))}
      </div>
    </article>
  );
}
function CompanyFacts({ summary, currency }: { summary?: CompanySummary; currency: string }) {
  if (!summary) return <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-400">Figures unavailable</p>;
  const payroll = summary.latest_payroll;
  const period = payroll ? new Date(payroll.year, payroll.month - 1).toLocaleString("en", { month: "short", year: "numeric" }) : null;
  return <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-sm">
    <div><dt className="text-xs font-bold uppercase text-slate-400">Employees</dt><dd className="font-bold text-slate-900">{summary.employees}</dd></div>
    <div><dt className="text-xs font-bold uppercase text-slate-400">Active</dt><dd className="font-bold text-slate-900">{summary.active_employees}</dd></div>
    <div><dt className="text-xs font-bold uppercase text-slate-400">Pending approval</dt><dd className="font-bold text-amber-700">{summary.pending_approval}</dd></div>
    <div className="col-span-2"><dt className="text-xs font-bold uppercase text-slate-400">{summary.current_payroll?.label ?? "This month"} payroll</dt>
      <dd>{summary.current_payroll?.status === "executed"
        ? <span className="rounded-full bg-green-50 px-2.5 py-1 text-xs font-bold text-green-700">Executed · {summary.current_payroll.employees} employees</span>
        : <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-700">Not executed</span>}</dd></div>
    <div><dt className="text-xs font-bold uppercase text-slate-400">On approved leave today</dt><dd className="font-bold text-sky-700">{summary.on_leave_today}</dd></div>
    <div><dt className="text-xs font-bold uppercase text-slate-400">Approved leave this month</dt><dd className="font-bold text-slate-900">{Number(summary.approved_leave_days_month).toFixed(1)} days</dd></div>
    <div className="col-span-2"><dt className="text-xs font-bold uppercase text-slate-400">Latest payroll</dt>
      <dd className="font-semibold text-slate-900">{payroll ? `${period} · ${payroll.employees} employees · ${currency} ${Number(payroll.gross).toLocaleString("en-IN", { maximumFractionDigits: 0 })} gross` : "Not calculated yet"}</dd></div>
  </dl>;
}

function Workflow({ title, items }: { title: string; items: string[] }) {
  const [active, setActive] = useState("");
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-6">
      <h2 className="mb-4 text-lg font-bold">{title}</h2>
      <div className="space-y-2">
        {items.map(item => (
          <button key={item} onClick={() => setActive(item)} className="flex w-full items-center justify-between rounded-lg border border-slate-100 px-4 py-3 text-left">
            <span className="font-medium">{item}</span>
            <span className={active === item ? "text-green-700" : "text-brand-700"}>{active === item ? "Reviewed" : "Open"}</span>
          </button>
        ))}
      </div>
    </article>
  );
}
function RolesContent() {
  return (
    <div className="grid gap-4 md:grid-cols-4">
      {[
        ["Super Admin", "Companies, users, roles, settings"],
        ["HR Admin", "Employees, attendance, leaves"],
        ["Finance", "Payroll, tax, payments"],
        ["Employee", "Payslips and self-service"],
      ].map(([name, detail]) => (
        <article key={name} className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="font-bold">{name}</p>
          <p className="mt-2 text-sm text-slate-500">{detail}</p>
        </article>
      ))}
    </div>
  );
}
function PayrollContent() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [message, setMessage] = useState("");
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [payrollData, setPayrollData] = useState<any>(null);

  async function loadEmployees() {
    const response = await fetch("/api/v1/employees");
    if (response.ok) {
      const data = await response.json();
      setEmployees(data);
      if (data.length) setSelectedEmployee(data[0]);
    }
  }

  useEffect(() => {
    void loadEmployees();
  }, []);

  useEffect(() => {
    if (!selectedEmployee) return;
    async function loadPayroll() {
      const employeeId = selectedEmployee?.id;
      if (!employeeId) return;
      const response = await fetch(`/api/v1/payroll?employee_id=${employeeId}&month=${month}`);
      if (response.ok) {
        const data = await response.json();
        setPayrollData(data);
      }
    }
    void loadPayroll();
  }, [selectedEmployee, month]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedEmployee) return;
    const form = new FormData(event.currentTarget);
    const payload = {
      employee_id: selectedEmployee.id,
      month,
      basic_salary: Number(form.get("basic_salary")),
      allowances: Number(form.get("allowances")),
      deductions: Number(form.get("deductions")),
      net_pay: Number(form.get("net_pay")),
    };
    const response = await fetch(`/api/v1/payroll`, {
      method: payrollData ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (response.ok) {
      setMessage("Payroll data saved.");
      setPayrollData({ ...payrollData, ...payload });
    } else {
      setMessage("Error saving payroll data.");
    }
  }

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-bold">Payroll</h2>
        <div className="flex gap-2">
          <button onClick={() => window.print()} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold">Print</button>
          <button onClick={() => setMessage("Feature coming soon!")} className="rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white">Download</button>
        </div>
      </div>
      {message && <p className="mb-4 rounded-lg bg-green-50 p-3 text-sm text-green-700">{message}</p>}
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">Select employee</label>
          <div className="relative">
            <Users className="absolute left-3 top-3 text-slate-400" size={16} />
            <select value={selectedEmployee?.id} onChange={e => setSelectedEmployee(employees.find(emp => emp.id === e.target.value) ?? null)} className="w-full appearance-none rounded-lg border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-8 text-sm font-semibold">
              <option value="">Select employee</option>
              {employees.map(employee => (
                <option key={employee.id} value={employee.id}>{employee.first_name} {employee.last_name}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-3 top-3 text-slate-400" size={16} />
          </div>
        </div>
        <div>
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">Select month</label>
          <div className="relative">
            <CalendarDays className="absolute left-3 top-3 text-slate-400" size={16} />
            <input type="month" value={month} onChange={e => setMonth(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-8 text-sm font-semibold" />
          </div>
        </div>
      </div>
      {selectedEmployee && (
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Employee number"><input name="employee_number" value={selectedEmployee.employee_number} readOnly /></Field>
            <Field label="Hire date"><input name="hire_date" value={selectedEmployee.hire_date} readOnly /></Field>
            <Field label="First name"><input name="first_name" value={selectedEmployee.first_name} readOnly /></Field>
            <Field label="Last name"><input name="last_name" value={selectedEmployee.last_name} readOnly /></Field>
            <Field label="Net pay"><input name="net_pay" type="number" defaultValue={payrollData?.net_pay} required /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Basic salary"><input name="basic_salary" type="number" defaultValue={payrollData?.basic_salary} required /></Field>
            <Field label="Allowances"><input name="allowances" type="number" defaultValue={payrollData?.allowances} /></Field>
            <Field label="Deductions"><input name="deductions" type="number" defaultValue={payrollData?.deductions} /></Field>
          </div>
          <ModalActions onClose={() => setSelectedEmployee(null)} submitLabel="Save payroll data" />
        </form>
      )}
      {!selectedEmployee && <p className="mt-4 text-center text-sm text-slate-500">Select an employee to view and manage payroll data.</p>}
    </article>
  );
}
