import { useEffect, useState } from "react";
import { CompanyForm, type CompanyDetail } from "./CompanyForm";
import {
  Building2,
  CalendarDays,
  ChevronDown,
  ClipboardCheck,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  Users,
  WalletCards,
} from "lucide-react";

// Placeholder companies shown only until the company list loads from the server.
const demoCompanies = [
  { id: "acme", name: "Acme Technologies", code: "ACME" },
  { id: "nova", name: "Nova Retail Group", code: "NRG" },
  { id: "orbit", name: "Orbit Consulting", code: "ORB" },
] as CompanyDetail[];

const cards = [
  { label: "Employees", value: "248", detail: "12 added this quarter", icon: Users, color: "bg-blue-50 text-blue-700" },
  { label: "Monthly payroll", value: "INR 186,420", detail: "Next run: 30 Nov", icon: WalletCards, color: "bg-emerald-50 text-emerald-700" },
  { label: "Pending leave", value: "18", detail: "5 require approval", icon: CalendarDays, color: "bg-amber-50 text-amber-700" },
  { label: "Open approvals", value: "7", detail: "3 high priority", icon: ClipboardCheck, color: "bg-violet-50 text-violet-700" },
];

const navigation = [
  { label: "Dashboard", icon: LayoutDashboard },
  { label: "Companies", icon: Building2 },
  { label: "Employees", icon: Users },
  { label: "Payroll", icon: WalletCards },
  { label: "Leave & Attendance", icon: CalendarDays },
  { label: "Approvals", icon: ClipboardCheck },
  { label: "Roles & Responsibilities", icon: ShieldCheck },
  { label: "Settings", icon: Settings },
];

export function Dashboard({ onLogout }: { onLogout: () => void }) {
  const [companies, setCompanies] = useState<CompanyDetail[]>(demoCompanies);
  const [selectedCompany, setSelectedCompany] = useState<CompanyDetail>(demoCompanies[0]);
  const [activeSection, setActiveSection] = useState("Dashboard");
  // undefined company = registering a new one; a company = editing it. null = form closed.
  const [companyForm, setCompanyForm] = useState<{ company?: CompanyDetail } | null>(null);

  useEffect(() => {
    fetch("/api/v1/organizations")
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json();
        if (Array.isArray(data) && data.length) {
          const loaded = data as CompanyDetail[];
          setCompanies(loaded);
          setSelectedCompany(loaded[0]);
        }
      })
      .catch(() => undefined);
  }, []);

  function onCompanySaved(saved: CompanyDetail) {
    setCompanies(current => (companyForm?.company ? current.map(item => (item.id === saved.id ? saved : item)) : [...current, saved]));
    setSelectedCompany(saved);
    setCompanyForm(null);
  }

  async function deleteCompany(company: CompanyDetail) {
    if (!window.confirm(`Delete ${company.name}?`)) return;
    const response = await fetch(`/api/v1/organizations/${company.id}`, { method: "DELETE" });
    if (response.ok) {
      setCompanies(current => {
        const remaining = current.filter(item => item.id !== company.id);
        if (selectedCompany.id === company.id && remaining.length) setSelectedCompany(remaining[0]);
        return remaining;
      });
    } else window.alert(await response.text());
  }

  async function addEmployee() {
    const firstName = window.prompt("Employee first name")?.trim();
    if (!firstName) return;
    const lastName = window.prompt("Employee last name")?.trim();
    if (!lastName) return;
    const email = window.prompt("Employee email")?.trim();
    if (!email) return;
    const hireDate = window.prompt("Hire date (YYYY-MM-DD)", new Date().toISOString().slice(0, 10))?.trim();
    if (!hireDate) return;
    const response = await fetch("/api/v1/employees", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ organization_id: selectedCompany.id, first_name: firstName, last_name: lastName, email, hire_date: hireDate }) });
    if (!response.ok) window.alert(await response.text());
    else window.alert(`${firstName} ${lastName} was added with Employee ID ${(await response.json()).employee_number}, pending approval.`);
  }

  return (
    <main className="flex min-h-screen bg-slate-50">
      <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white p-4 lg:block">
        <div className="mb-6 flex items-center gap-3 px-2 py-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 font-bold text-white">HR</div>
          <div><p className="font-bold text-slate-900">HR Portal</p><p className="text-xs text-slate-500">Super Admin</p></div>
        </div>

        <label className="mb-5 block">
          <span className="mb-1.5 block px-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Company</span>
          <div className="relative">
            <Building2 className="pointer-events-none absolute left-3 top-3 text-slate-400" size={16} />
            <select
              value={selectedCompany.id}
              onChange={(event) => setSelectedCompany(companies.find((company) => company.id === event.target.value) ?? companies[0])}
              className="w-full appearance-none rounded-lg border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-8 text-sm font-medium text-slate-700 outline-none focus:border-brand-600"
            >
              {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-3 text-slate-400" size={16} />
          </div>
        </label>

        <nav className="space-y-1">
          {navigation.map(({ label, icon: Icon }) => (
            <button
              key={label}
              onClick={() => setActiveSection(label)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium ${activeSection === label ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"}`}
            >
              <Icon size={18} />{label}
            </button>
          ))}
        </nav>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-6 py-4">
          <div className="mx-auto flex max-w-7xl items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-brand-700">SUPER ADMIN · {selectedCompany.code}</p>
              <p className="font-bold text-slate-900">{selectedCompany.name}</p>
            </div>
            <button onClick={onLogout} className="text-sm font-medium text-slate-600 hover:text-slate-900">Sign out</button>
          </div>
        </header>

        <section className="mx-auto max-w-7xl px-6 py-8">
          <header className="mb-8">
            <p className="text-sm font-medium text-brand-700">Wednesday, 19 November</p>
            <h1 className="mt-1 text-3xl font-bold text-slate-900">{activeSection === "Dashboard" ? "Good morning, Super Admin" : activeSection}</h1>
          </header>

          {activeSection !== "Dashboard" && (
            <article className="mb-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{selectedCompany.code}</p>
                  <h2 className="mt-1 text-lg font-bold text-slate-900">{activeSection}</h2>
                </div>
                <button onClick={() => activeSection === "Companies" ? setCompanyForm({}) : activeSection === "Employees" ? addEmployee() : window.alert(`${activeSection} workflow opened.`)} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">{activeSection === "Companies" ? "Add company" : activeSection === "Employees" ? "Add employee" : "Add new"}</button>
              </div>

              {activeSection === "Companies" && (
                <div className="grid gap-3 md:grid-cols-3">
                  {companies.map((company) => (
                    <div key={company.id} className="rounded-xl border border-slate-200 p-4">
                      <button onClick={() => setSelectedCompany(company)} className="w-full text-left hover:text-brand-700">
                        <Building2 className="mb-3 text-brand-600" size={20} />
                        <p className="font-semibold text-slate-900">{company.name}</p>
                        <p className="mt-1 text-xs text-slate-500">{company.company_id ?? company.code} · {company.code}</p>
                      </button>
                      <div className="mt-4 flex gap-4 border-t border-slate-100 pt-3">
                        <button onClick={() => setCompanyForm({ company })} className="text-sm font-medium text-brand-700">Edit</button>
                        <button onClick={() => deleteCompany(company)} className="text-sm font-medium text-red-600">Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {activeSection === "Employees" && (
                <div className="space-y-2">
                  {["Emma Wilson · HR Manager", "Daniel Chen · Finance Analyst", "Sophia Patel · Software Engineer", "Michael Brown · Payroll Officer"].map((employee) => (
                    <div key={employee} className="flex items-center justify-between rounded-lg border border-slate-100 px-4 py-3 text-sm">
                      <span className="font-medium text-slate-700">{employee}</span><button onClick={() => window.alert(employee)} className="text-brand-700">View</button>
                    </div>
                  ))}
                </div>
              )}

              {activeSection === "Payroll" && (
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="rounded-lg bg-slate-50 p-4"><p className="text-xs text-slate-500">Current period</p><p className="mt-1 font-bold text-slate-900">November 2026</p></div>
                  <div className="rounded-lg bg-slate-50 p-4"><p className="text-xs text-slate-500">Status</p><p className="mt-1 font-bold text-amber-700">Draft</p></div>
                  <div className="rounded-lg bg-slate-50 p-4"><p className="text-xs text-slate-500">Net payroll</p><p className="mt-1 font-bold text-slate-900">INR 186,420.00</p></div>
                </div>
              )}

              {activeSection === "Leave & Attendance" && (
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="rounded-lg border border-slate-100 p-4"><p className="text-sm text-slate-500">Pending requests</p><p className="mt-2 text-2xl font-bold">18</p></div>
                  <div className="rounded-lg border border-slate-100 p-4"><p className="text-sm text-slate-500">Present today</p><p className="mt-2 text-2xl font-bold">231</p></div>
                  <div className="rounded-lg border border-slate-100 p-4"><p className="text-sm text-slate-500">On leave</p><p className="mt-2 text-2xl font-bold">17</p></div>
                </div>
              )}

              {activeSection === "Approvals" && (
                <div className="space-y-2">
                  {["November payroll · Finance approval", "Promotion: Daniel Chen · HR approval", "Leave policy update · Super Admin approval"].map((item) => (
                    <div key={item} className="flex items-center justify-between rounded-lg border border-slate-100 px-4 py-3 text-sm"><span className="font-medium text-slate-700">{item}</span><button onClick={() => window.confirm(`Approve: ${item}?`) && window.alert("Approval action recorded.")} className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-semibold">Review</button></div>
                  ))}
                </div>
              )}

              {activeSection === "Roles & Responsibilities" && (
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="rounded-lg border border-slate-100 p-4"><p className="font-bold">Super Admin</p><p className="mt-2 text-sm text-slate-500">Companies, users, roles, system settings</p></div>
                  <div className="rounded-lg border border-slate-100 p-4"><p className="font-bold">HR Admin</p><p className="mt-2 text-sm text-slate-500">Employees, attendance, leaves</p></div>
                  <div className="rounded-lg border border-slate-100 p-4"><p className="font-bold">Finance</p><p className="mt-2 text-sm text-slate-500">Payroll, tax, payments, reports</p></div>
                </div>
              )}

              {activeSection === "Settings" && (
                <div className="grid gap-3 md:grid-cols-2">
                  <button onClick={() => window.prompt("Organization currency", "INR") && window.alert("Organization settings saved.")} className="rounded-lg border border-slate-100 p-4 text-left"><p className="font-semibold">Organization settings</p><p className="mt-1 text-sm text-slate-500">Currency, timezone, fiscal year</p></button>
                  <button onClick={() => window.confirm("Enable MFA for all privileged users?") && window.alert("Security settings saved.")} className="rounded-lg border border-slate-100 p-4 text-left"><p className="font-semibold">Security settings</p><p className="mt-1 text-sm text-slate-500">MFA, sessions, password policy</p></button>
                </div>
              )}
            </article>
          )}

          {activeSection === "Dashboard" && (
            <>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
            {cards.map(({ label, value, detail, icon: Icon, color }) => (
              <article key={label} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className={`mb-5 flex h-10 w-10 items-center justify-center rounded-lg ${color}`}><Icon size={20} /></div>
                <p className="text-sm font-medium text-slate-500">{label}</p>
                <p className="mt-1 text-2xl font-bold text-slate-900">{value}</p>
                <p className="mt-2 text-xs text-slate-400">{detail}</p>
              </article>
            ))}
          </div>

          <section className="mt-6 grid gap-5 lg:grid-cols-2">
            <article className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-lg font-bold text-slate-900">Responsibility overview</h2>
              <div className="mt-4 space-y-3 text-sm">
                <p className="flex justify-between border-b border-slate-100 pb-3"><span className="text-slate-500">Payroll approvals</span><span className="font-semibold text-slate-900">Finance</span></p>
                <p className="flex justify-between border-b border-slate-100 pb-3"><span className="text-slate-500">Employee management</span><span className="font-semibold text-slate-900">HR Admin</span></p>
                <p className="flex justify-between"><span className="text-slate-500">System & company administration</span><span className="font-semibold text-slate-900">Super Admin</span></p>
              </div>
            </article>
            <article className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-lg font-bold text-slate-900">Managed companies</h2>
              <div className="mt-4 space-y-2">
                {demoCompanies.map((company) => (
                  <button key={company.id} onClick={() => setSelectedCompany(company)} className="flex w-full items-center justify-between rounded-lg border border-slate-100 px-4 py-3 text-left text-sm hover:border-brand-200 hover:bg-brand-50">
                    <span className="font-medium text-slate-700">{company.name}</span><span className="text-xs text-slate-400">{company.code}</span>
                  </button>
                ))}
              </div>
            </article>
          </section>
          </>
          )}
        </section>
      </div>
      {companyForm && (
        <CompanyForm company={companyForm.company} onClose={() => setCompanyForm(null)} onSaved={onCompanySaved} />
      )}
    </main>
  );
}
