import { FormEvent, ReactNode, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, FileSpreadsheet, Pencil, Search, Trash2, Upload, UserPlus, X } from "lucide-react";
import { call, downloadBlob, readError } from "./apiClient";
import { EmployeeSetup } from "./EmployeeSetup";
import { CtcBreakdown, useCtcPreview } from "./ctcPreview";

export interface Employee {
  id: string;
  organization_id: string;
  employee_number: string;
  first_name: string;
  last_name: string;
  email: string;
  hire_date: string;
  status: string;
  approval_status?: "pending" | "approved";
  approved_at?: string | null;
  approved_by?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
  mobile_number?: string | null;
  permanent_address?: string | null;
  communication_address?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_relation?: string | null;
  emergency_contact_phone?: string | null;
  branch?: string | null;
  department?: string | null;
  designation?: string | null;
  employment_type?: string | null;
  reporting_manager_id?: string | null;
  work_location?: string | null;
  probation_months?: number | null;
  confirmation_date?: string | null;
  notice_period_days?: number | null;
  pan?: string | null;
  uan?: string | null;
  pf_number?: string | null;
  pf_applicable?: boolean;
  esi_ip_number?: string | null;
  esi_applicable?: boolean;
  bank_name?: string | null;
  bank_branch?: string | null;
  account_holder_name?: string | null;
  account_number?: string | null;
  ifsc_code?: string | null;
  bank_verified?: boolean;
}

interface SalaryRevision { effective_from: string; monthly_ctc: string | null; basic_salary: string; hra: string; allowances: string; ctc_annual: string | null; breakdown?: Record<string, string> | null }
interface ChecklistItem { key: string; label: string; ok: boolean; missing: string[] }
export interface EmployeeDetail extends Employee { salary: SalaryRevision | null; checklist: ChecklistItem[]; ready_to_approve: boolean }
interface Options { branches: string[]; departments: string[]; designations: string[]; work_locations: string[] }
interface HistoryRow { id: string; action: string; actor: string | null; at: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null }
interface BulkRow { row: number; name: string; employee_number: string; email: string; status: "created" | "duplicate" | "error"; reason: string }
interface BulkResult { total: number; created: number; duplicates: number; errors: number; unknown_columns: string[]; rows: BulkRow[] }
interface CompanyRef { id: string; name: string; code: string }

const GENDERS = ["Male", "Female", "Other"] as const;
const EMPLOYMENT_TYPES = ["Permanent", "Contract", "Intern", "Consultant", "Temporary"] as const;
const STATUS_LABELS: Record<string, string> = { active: "Active", on_probation: "On probation", on_notice: "On notice", inactive: "Inactive", exited: "Exited" };
const ESI_GROSS_CEILING = 21000;

type Section = "personal" | "employment" | "statutory" | "bank" | "salary";
const SECTIONS: Array<{ key: Section; label: string }> = [
  { key: "personal", label: "Personal" }, { key: "employment", label: "Employment" }, { key: "statutory", label: "Statutory" },
  { key: "bank", label: "Bank" }, { key: "salary", label: "Salary" },
];

interface FieldDef {
  name: string;
  label: string;
  section: Section;
  kind: "text" | "master" | "date" | "number" | "select" | "toggle" | "textarea" | "manager";
  required?: boolean;
  approval?: boolean;
  list?: "branches" | "departments" | "designations" | "work_locations";
  options?: readonly string[];
  hint?: string;
  upper?: boolean;
  digits?: boolean;
  wide?: boolean;
  inputType?: string;
  placeholder?: string;
  maxLength?: number;
}

const FIELDS: FieldDef[] = [
  { name: "first_name", label: "First name", section: "personal", kind: "text", required: true, maxLength: 100 },
  { name: "last_name", label: "Last name", section: "personal", kind: "text", required: true, maxLength: 100 },
  { name: "email", label: "Email ID", section: "personal", kind: "text", inputType: "email", required: true, placeholder: "name@company.com" },
  { name: "date_of_birth", label: "Date of birth", section: "personal", kind: "date", required: true, hint: "Must be 18 or older on the date of joining" },
  { name: "gender", label: "Gender", section: "personal", kind: "select", required: true, options: GENDERS },
  { name: "mobile_number", label: "Mobile number", section: "personal", kind: "text", inputType: "tel", required: true, digits: true, placeholder: "10 digits", hint: "Without +91" },
  { name: "permanent_address", label: "Permanent address", section: "personal", kind: "textarea", wide: true, approval: true },
  { name: "communication_address", label: "Communication address", section: "personal", kind: "textarea", wide: true },
  { name: "emergency_contact_name", label: "Emergency contact name", section: "personal", kind: "text", approval: true },
  { name: "emergency_contact_relation", label: "Relation", section: "personal", kind: "text", placeholder: "Spouse, Father…" },
  { name: "emergency_contact_phone", label: "Emergency contact phone", section: "personal", kind: "text", inputType: "tel", digits: true, approval: true },

  { name: "branch", label: "Branch", section: "employment", kind: "master", list: "branches", required: true },
  { name: "department", label: "Department", section: "employment", kind: "master", list: "departments", required: true },
  { name: "designation", label: "Designation", section: "employment", kind: "master", list: "designations", required: true },
  { name: "employment_type", label: "Employment type", section: "employment", kind: "select", required: true, options: EMPLOYMENT_TYPES },
  { name: "hire_date", label: "Date of joining", section: "employment", kind: "date", required: true },
  { name: "work_location", label: "Work location", section: "employment", kind: "master", list: "work_locations", required: true },
  { name: "reporting_manager_id", label: "Reporting manager", section: "employment", kind: "manager" },
  { name: "probation_months", label: "Probation (months)", section: "employment", kind: "number", hint: "Used to work out the confirmation date" },
  { name: "confirmation_date", label: "Confirmation date", section: "employment", kind: "date" },
  { name: "notice_period_days", label: "Notice period (days)", section: "employment", kind: "number" },
  { name: "status", label: "Employee status", section: "employment", kind: "select", options: Object.keys(STATUS_LABELS) },

  { name: "pan", label: "PAN", section: "statutory", kind: "text", upper: true, maxLength: 10, placeholder: "ABCDE1234F", approval: true, hint: "Needed for TDS" },
  { name: "uan", label: "UAN", section: "statutory", kind: "text", digits: true, maxLength: 12, placeholder: "12 digits", hint: "Needed when PF applies" },
  { name: "pf_number", label: "PF membership number", section: "statutory", kind: "text" },
  { name: "pf_applicable", label: "PF applicable", section: "statutory", kind: "toggle", hint: "Employee and employer EPF/EPS/EDLI" },
  { name: "esi_ip_number", label: "ESI IP number", section: "statutory", kind: "text", digits: true, maxLength: 10, hint: "Needed when ESI applies" },
  { name: "esi_applicable", label: "ESI applicable", section: "statutory", kind: "toggle", hint: "Applies only while monthly gross is within the ceiling" },

  { name: "account_holder_name", label: "Account holder name", section: "bank", kind: "text", approval: true },
  { name: "bank_name", label: "Bank name", section: "bank", kind: "text", approval: true },
  { name: "bank_branch", label: "Bank branch", section: "bank", kind: "text" },
  { name: "account_number", label: "Account number", section: "bank", kind: "text", digits: true, approval: true },
  { name: "account_confirm", label: "Re-enter account number", section: "bank", kind: "text", digits: true },
  { name: "ifsc_code", label: "IFSC code", section: "bank", kind: "text", upper: true, maxLength: 11, approval: true, placeholder: "HDFC0001234" },
  { name: "bank_verified", label: "Bank details verified by HR", section: "bank", kind: "toggle", hint: "Tick after checking the passbook or cancelled cheque" },

  { name: "salary_effective_from", label: "Effective from", section: "salary", kind: "date", hint: "Salary applies from this date. Blank uses the date of joining" },
  { name: "monthly_ctc", label: "Monthly CTC", section: "salary", kind: "number", approval: true, hint: "The master figure. Basic, HRA and allowances are worked out from it" },
];

const SALARY_AMOUNTS = ["monthly_ctc"] as const;
type Values = Record<string, string>;

// ------------------------------------------------------------------ helpers

function inr(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return null;
  return `₹${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function dateText(iso: string | null | undefined) {
  if (!iso) return null;
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function addMonths(iso: string, months: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

function nextMonthFirst(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 1)).toISOString().slice(0, 10);
}

// First day of the month after an ISO date (YYYY-MM-DD).
function firstOfMonthAfter(isoDate: string): string {
  const [year, month] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
}

// The first date from `from` onwards that no existing salary revision already starts on.
function freeRevisionDate(from: string, taken: string[]): string {
  let candidate = from;
  while (taken.includes(candidate)) candidate = firstOfMonthAfter(candidate);
  return candidate;
}

function daysBetween(from: string, to: string) {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
}

function cleanValue(field: FieldDef | undefined, raw: string): string {
  let value = raw;
  if (field?.upper) value = value.toUpperCase();
  if (field?.digits) value = value.replace(/[\s-]/g, "");
  return value;
}

function buildInitial(existing?: EmployeeDetail): Values {
  const values: Values = {};
  for (const field of FIELDS) {
    const raw = existing ? (existing as unknown as Record<string, unknown>)[field.name] : undefined;
    if (field.kind === "toggle") {
      // PF, ESI and bank verification are opt-in: they start as "no" for a new profile.
      const fallback = field.name === "bank_verified" || field.name === "pf_applicable" || field.name === "esi_applicable" ? "no" : "yes";
      values[field.name] = raw === true ? "yes" : raw === false ? "no" : fallback;
    } else if (raw === null || raw === undefined) {
      values[field.name] = field.name === "status" ? "active" : "";
    } else {
      values[field.name] = String(raw);
    }
  }
  values.account_confirm = existing?.account_number ?? "";
  values.salary_effective_from = existing?.salary?.effective_from ?? "";
  values.monthly_ctc = existing?.salary?.monthly_ctc ? String(Number(existing.salary.monthly_ctc)) : "";
  return values;
}

function validate(values: Values, isEdit: boolean, initialAccount: string): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of FIELDS) {
    if (field.required && !(values[field.name] ?? "").trim()) errors[field.name] = "Required";
  }
  const rules: Record<string, [RegExp, string]> = {
    email: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address"],
    mobile_number: [/^\d{10}$/, "Enter a 10-digit mobile number"],
    emergency_contact_phone: [/^\d{10}$/, "Enter a 10-digit phone number"],
    pan: [/^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN looks like ABCDE1234F"],
    uan: [/^\d{12}$/, "UAN is 12 digits"],
    esi_ip_number: [/^\d{10}$/, "ESI IP number is 10 digits"],
    account_number: [/^\d{6,18}$/, "Account number is 6 to 18 digits"],
    ifsc_code: [/^[A-Z]{4}0[A-Z0-9]{6}$/, "IFSC looks like HDFC0001234"],
  };
  for (const [name, [pattern, message]] of Object.entries(rules)) {
    const value = (values[name] ?? "").trim();
    if (value && !pattern.test(value)) errors[name] = message;
  }

  const account = (values.account_number ?? "").trim();
  if (account && (values.account_confirm ?? "").trim() !== account && (!isEdit || account !== initialAccount)) {
    errors.account_confirm = "Does not match the account number";
  }

  const dob = values.date_of_birth, hire = values.hire_date;
  if (dob && hire && daysBetween(dob, hire) < 18 * 365.25) errors.date_of_birth = "Must be 18 or older on the date of joining";
  if (values.confirmation_date && hire && values.confirmation_date < hire) errors.confirmation_date = "Cannot be before the date of joining";

  const probation = (values.probation_months ?? "").trim();
  if (probation && (!/^\d+$/.test(probation) || Number(probation) > 24)) errors.probation_months = "Enter 0 to 24 months";
  const notice = (values.notice_period_days ?? "").trim();
  if (notice && (!/^\d+$/.test(notice) || Number(notice) > 365)) errors.notice_period_days = "Enter 0 to 365 days";

  const ctcValue = (values.monthly_ctc ?? "").trim();
  if (ctcValue && !(/^\d+(\.\d{1,2})?$/.test(ctcValue) && Number(ctcValue) > 0)) errors.monthly_ctc = "Enter the monthly CTC, for example 60000";
  return errors;
}

function sectionOf(name: string): Section {
  return FIELDS.find(field => field.name === name)?.section ?? (name === "account_confirm" ? "bank" : "salary");
}

function buildPayload(values: Values, initial: Values, existing: EmployeeDetail | undefined, organizationId: string): Record<string, unknown> {
  const body: Record<string, unknown> = existing ? {} : { organization_id: organizationId };
  for (const field of FIELDS) {
    if (field.section === "salary") continue;
    if (field.name === "account_confirm") continue;
    const current = (values[field.name] ?? "").trim();
    const previous = (initial[field.name] ?? "").trim();
    if (existing && current === previous) continue;
    if (!existing && current === "" && field.kind !== "toggle") continue;
    body[field.name] = toApi(field, current);
  }

  const amountsChanged = existing
    ? SALARY_AMOUNTS.some(name => (values[name] ?? "").trim() !== (initial[name] ?? "").trim())
    : SALARY_AMOUNTS.some(name => (values[name] ?? "").trim() !== "");
  if (amountsChanged) {
    body.salary = {
      effective_from: (values.salary_effective_from ?? "").trim() || null,
      monthly_ctc: Number(values.monthly_ctc),
    };
  }
  return body;
}

function toApi(field: FieldDef, value: string): unknown {
  if (field.kind === "toggle") return value === "yes";
  if (field.kind === "number") return value === "" ? null : Number(value);
  if (value === "") return null;
  return value;
}

function firstErrorSection(errors: Record<string, string>): Section | null {
  for (const section of SECTIONS) {
    if (Object.keys(errors).some(name => sectionOf(name) === section.key)) return section.key;
  }
  return null;
}

// ------------------------------------------------------------------ directory

type GroupBy = "name" | "department" | "status" | "hire_year";
type Filter = "all" | "pending" | "approved" | "on_leave";
const GROUP_OPTIONS: Array<[GroupBy, string]> = [["name", "Name"], ["department", "Department"], ["status", "Status"], ["hire_year", "Joining year"]];

function groupKey(employee: Employee, by: GroupBy): string {
  if (by === "department") return employee.department?.trim() || "No department";
  if (by === "status") return employee.approval_status === "pending" ? "Pending approval" : STATUS_LABELS[employee.status] ?? employee.status;
  if (by === "hire_year") return employee.hire_date ? employee.hire_date.slice(0, 4) : "Unknown";
  return (employee.first_name.trim()[0] ?? "#").toUpperCase();
}

export function EmployeesPanel({ company, employees, onLeave, onChanged, onMessage }: {
  company: CompanyRef;
  employees: Employee[];
  onLeave: Record<string, string>;
  onChanged: () => Promise<void> | void;
  onMessage: (text: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [groupBy, setGroupBy] = useState<GroupBy>("name");
  const [filter, setFilter] = useState<Filter>("all");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<{ existing?: EmployeeDetail } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [options, setOptions] = useState<Options>({ branches: [], departments: [], designations: [], work_locations: [] });
  const [view, setView] = useState<"directory" | "setup">("directory");

  async function loadOptions() {
    const result = await call<Options>(`/api/v1/employees/options?organization_id=${company.id}`);
    if (result.ok) setOptions(result.data);
  }

  useEffect(() => { void loadOptions(); }, [company.id, employees.length]);

  const pendingCount = employees.filter(employee => employee.approval_status === "pending").length;
  const approvedActive = employees.filter(employee => employee.approval_status !== "pending" && employee.status === "active").length;
  const onLeaveCount = employees.filter(employee => onLeave[employee.id]).length;

  const filtered = employees.filter(employee => {
    const text = `${employee.first_name} ${employee.last_name} ${employee.employee_number} ${employee.email} ${employee.department ?? ""} ${employee.designation ?? ""}`.toLowerCase();
    if (search && !text.includes(search.toLowerCase())) return false;
    if (filter === "pending") return employee.approval_status === "pending";
    if (filter === "approved") return employee.approval_status !== "pending";
    if (filter === "on_leave") return Boolean(onLeave[employee.id]);
    return true;
  });

  const groups = new Map<string, Employee[]>();
  for (const employee of [...filtered].sort((a, b) => `${a.first_name} ${a.last_name}`.localeCompare(`${b.first_name} ${b.last_name}`))) {
    const key = groupKey(employee, groupBy);
    groups.set(key, [...(groups.get(key) ?? []), employee]);
  }
  const groupKeys = Array.from(groups.keys()).sort((a, b) => (groupBy === "hire_year" ? b.localeCompare(a) : a.localeCompare(b)));

  async function saved(detail: EmployeeDetail) {
    setForm(null);
    onMessage(`${detail.first_name} ${detail.last_name} saved. ${detail.approval_status === "pending" ? "Waiting for approval." : ""}`.trim());
    await onChanged();
    setOpenId(detail.id);
  }

  const cards: Array<{ label: string; value: number; tone: string; onClick?: () => void; active?: boolean }> = [
    { label: "Employees", value: employees.length, tone: "text-slate-900", onClick: () => setFilter("all"), active: filter === "all" },
    { label: "Pending approval", value: pendingCount, tone: "text-amber-700", onClick: () => setFilter("pending"), active: filter === "pending" },
    { label: "Active and approved", value: approvedActive, tone: "text-green-700", onClick: () => setFilter("approved"), active: filter === "approved" },
    { label: "On approved leave today", value: onLeaveCount, tone: "text-sky-700", onClick: () => setFilter("on_leave"), active: filter === "on_leave" },
  ];

  return (
    <div className="space-y-5">
      <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 text-sm font-semibold">
        {([["directory", "Directory"], ["setup", "Setup"]] as const).map(([value, label]) => (
          <button key={value} onClick={() => setView(value)} className={`rounded-md px-4 py-2 ${view === value ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>{label}</button>
        ))}
      </div>

      {view === "setup" ? (
        <EmployeeSetup
          company={company}
          onChanged={async () => { await loadOptions(); await onChanged(); }}
          onMessage={onMessage}
        />
      ) : (<>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map(card => (
          <button key={card.label} onClick={card.onClick} className={`rounded-xl border bg-white p-4 text-left transition ${card.active ? "border-brand-600 ring-1 ring-brand-600" : "border-slate-200 hover:border-slate-300"}`}>
            <p className="text-xs font-bold uppercase tracking-wide text-slate-400">{card.label}</p>
            <p className={`mt-1 text-2xl font-bold ${card.tone}`}>{card.value}</p>
          </button>
        ))}
      </div>

      <article className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-4 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-bold">Employee directory</h2>
            <p className="mt-1 text-sm text-slate-500">{filtered.length} of {employees.length} shown · {company.name}</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setBulkOpen(true)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold"><Upload size={16} />Bulk import</button>
            <button onClick={() => setForm({})} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white"><UserPlus size={16} />Add employee</button>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="relative w-full max-w-md">
            <Search className="absolute left-3 top-3 text-slate-400" size={16} />
            <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, ID, email, department" className="w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-brand-600" />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-slate-500">Group by</span>
            {GROUP_OPTIONS.map(([value, label]) => (
              <button key={value} onClick={() => { setGroupBy(value); setCollapsed({}); }} className={`rounded-lg border px-3 py-1.5 font-semibold ${groupBy === value ? "border-brand-600 bg-brand-50 text-brand-700" : "border-slate-300 text-slate-600"}`}>{label}</button>
            ))}
            <button onClick={() => setCollapsed(Object.fromEntries(groupKeys.map(key => [key, false])))} className="ml-2 font-semibold text-brand-700">Expand all</button>
            <button onClick={() => setCollapsed(Object.fromEntries(groupKeys.map(key => [key, true])))} className="font-semibold text-brand-700">Collapse all</button>
          </div>
        </div>

        {employees.length === 0 ? (
          <div className="p-10 text-center">
            <p className="font-semibold text-slate-800">No employees yet</p>
            <p className="mt-1 text-sm text-slate-500">Add the first profile, or import a spreadsheet with the template.</p>
          </div>
        ) : groupKeys.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3">Employee</th>
                  <th className="px-5 py-3">Department · designation</th>
                  <th className="px-5 py-3">Joined</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              {groupKeys.map(key => {
                const members = groups.get(key) ?? [];
                const open = !collapsed[key];
                return (
                  <tbody key={key} className="border-t border-slate-200">
                    <tr className="cursor-pointer bg-slate-100/70 hover:bg-slate-100" onClick={() => setCollapsed(current => ({ ...current, [key]: open }))}>
                      <td colSpan={4} className="px-5 py-2.5">
                        <span className="flex items-center gap-2 font-bold text-slate-800">
                          <ChevronDown size={16} className={open ? "" : "-rotate-90"} />
                          {key}
                          <span className="ml-1 rounded-full bg-white px-2 py-0.5 text-xs font-bold text-slate-600">{members.length}</span>
                        </span>
                      </td>
                    </tr>
                    {open && members.map(employee => (
                      <tr key={employee.id} onClick={() => setOpenId(employee.id)} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50">
                        <td className="px-5 py-3 pl-10">
                          <p className="font-semibold text-slate-900">{employee.first_name} {employee.last_name}</p>
                          <p className="text-xs text-slate-500">{employee.employee_number} · {employee.email}</p>
                        </td>
                        <td className="px-5 py-3">
                          <p className="text-slate-800">{employee.department || <span className="text-slate-400">No department</span>}</p>
                          <p className="text-xs text-slate-500">{employee.designation || "No designation"}</p>
                        </td>
                        <td className="px-5 py-3 text-slate-700">{dateText(employee.hire_date)}</td>
                        <td className="px-5 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            {employee.approval_status === "pending"
                              ? <Badge tone="amber">Pending approval</Badge>
                              : <Badge tone="green">Approved</Badge>}
                            <Badge tone="slate">{STATUS_LABELS[employee.status] ?? employee.status}</Badge>
                            {onLeave[employee.id] && <Badge tone="sky">On leave · {onLeave[employee.id]}</Badge>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                );
              })}
            </table>
          </div>
        ) : <p className="p-10 text-center text-slate-500">No employees match this view.</p>}
      </article>

      {openId && (
        <EmployeeDrawer
          employeeId={openId}
          company={company}
          employees={employees}
          onClose={() => setOpenId(null)}
          onEdit={detail => { setOpenId(null); setForm({ existing: detail }); }}
          onChanged={() => void onChanged()}
          onDeleted={async () => { setOpenId(null); onMessage("Employee removed."); await onChanged(); }}
          onMessage={onMessage}
        />
      )}

      {form && (
        <EmployeeFormModal
          company={company}
          employees={employees}
          options={options}
          existing={form.existing}
          onClose={() => setForm(null)}
          onSaved={saved}
        />
      )}

      {bulkOpen && (
        <BulkImportModal
          company={company}
          onClose={() => setBulkOpen(false)}
          onDone={async () => { await onChanged(); }}
          onMessage={onMessage}
        />
      )}
      </>)}
    </div>
  );
}

function Badge({ tone, children }: { tone: "amber" | "green" | "sky" | "slate" | "red"; children: ReactNode }) {
  const tones = {
    amber: "bg-amber-50 text-amber-700", green: "bg-green-50 text-green-700", sky: "bg-sky-50 text-sky-700",
    slate: "bg-slate-100 text-slate-600", red: "bg-red-50 text-red-700",
  };
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tones[tone]}`}>{children}</span>;
}

export function Modal({ title, subtitle, onClose, children, wide = false }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
      <div className={`flex max-h-[92vh] w-full flex-col rounded-2xl bg-white shadow-2xl ${wide ? "max-w-5xl" : "max-w-xl"}`}>
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div>
            <h2 className="text-xl font-bold">{title}</h2>
            {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Close"><X size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ form

function EmployeeFormModal({ company, employees, options, existing, onClose, onSaved }: {
  company: CompanyRef;
  employees: Employee[];
  options: Options;
  existing?: EmployeeDetail;
  onClose: () => void;
  onSaved: (detail: EmployeeDetail) => Promise<void> | void;
}) {
  const isEdit = Boolean(existing);
  const [initial] = useState<Values>(() => buildInitial(existing));
  const [values, setValues] = useState<Values>(() => {
    const start = buildInitial(existing);
    // An approved employee's salary is permanent, so a new figure defaults to next month rather than the old date.
    if (existing?.approval_status === "approved") start.salary_effective_from = nextMonthFirst();
    return start;
  });
  const [section, setSection] = useState<Section>("personal");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [confirmManual, setConfirmManual] = useState(Boolean(existing?.confirmation_date));
  const [serverError, setServerError] = useState("");
  const [saving, setSaving] = useState(false);
  const [discardArmed, setDiscardArmed] = useState(false);

  const errors = validate(values, isEdit, initial.account_confirm ?? "");
  const dirty = FIELDS.some(field => (values[field.name] ?? "") !== (initial[field.name] ?? ""))
    || SALARY_AMOUNTS.some(name => (values[name] ?? "") !== (initial[name] ?? ""));

  const requiredFields = FIELDS.filter(field => field.required);
  const requiredDone = requiredFields.filter(field => (values[field.name] ?? "").trim() !== "").length;

  function setField(name: string, raw: string) {
    const field = FIELDS.find(item => item.name === name);
    const next = cleanValue(field, raw);
    if (name === "confirmation_date") setConfirmManual(true);
    setValues(current => {
      const updated = { ...current, [name]: next };
      if ((name === "probation_months" || name === "hire_date") && !confirmManual) {
        const probation = updated.probation_months.trim();
        updated.confirmation_date = updated.hire_date && /^\d+$/.test(probation) ? addMonths(updated.hire_date, Number(probation)) : "";
      }
      return updated;
    });
    setTouched(current => ({ ...current, [name]: true }));
  }

  function showError(name: string): string | undefined {
    return submitted || touched[name] ? errors[name] : undefined;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    setServerError("");
    const first = firstErrorSection(errors);
    if (first) {
      setSection(first);
      return;
    }
    const body = buildPayload(values, initial, existing, company.id);
    setSaving(true);
    const result = existing
      ? await call<EmployeeDetail>(`/api/v1/employees/${existing.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      : await call<EmployeeDetail>("/api/v1/employees", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setSaving(false);
    if (!result.ok) {
      setServerError(result.error);
      return;
    }
    await onSaved(result.data);
  }

  function requestClose() {
    if (dirty && !discardArmed) { setDiscardArmed(true); return; }
    onClose();
  }

  const preview = useCtcPreview(company.id, values.monthly_ctc ?? "", values.pf_applicable === "yes", values.esi_applicable === "yes");
  const gross = Number(preview.data?.gross ?? 0);
  const sectionState = (key: Section) => {
    const fields = FIELDS.filter(field => field.section === key && field.required);
    const done = fields.filter(field => (values[field.name] ?? "").trim() !== "").length;
    const hasError = submitted && Object.keys(errors).some(name => sectionOf(name) === key);
    return { done, total: fields.length, hasError };
  };
  const currentFields = FIELDS.filter(field => field.section === section);

  return (
    <Modal
      title={isEdit ? `Edit ${existing?.first_name} ${existing?.last_name}` : "Add employee"}
      subtitle={isEdit ? "Only changed fields are saved and recorded in the audit history." : `Profiles are saved as pending approval and join payroll once an HR admin approves them.`}
      onClose={requestClose}
      wide
    >
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[200px_1fr] md:grid-rows-[minmax(0,1fr)]">
          <nav className="border-b border-slate-100 bg-slate-50 p-3 md:border-b-0 md:border-r">
            {SECTIONS.map((item, index) => {
              const state = sectionState(item.key);
              const complete = state.total > 0 && state.done === state.total;
              return (
                <button type="button" key={item.key} onClick={() => setSection(item.key)} className={`mb-1 flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-semibold ${section === item.key ? "bg-white text-brand-700 shadow-sm" : "text-slate-600 hover:bg-white"}`}>
                  <span className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-200 text-[11px] text-slate-700">{index + 1}</span>
                    {item.label}
                  </span>
                  {state.hasError
                    ? <AlertTriangle size={15} className="text-red-600" />
                    : state.total > 0 && <span className={`text-xs ${complete ? "text-green-700" : "text-slate-400"}`}>{state.done}/{state.total}</span>}
                </button>
              );
            })}
          </nav>

          <div className="min-h-0 overflow-y-auto p-6">
            {submitted && Object.keys(errors).length > 0 && (
              <div className="mb-5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <span>{Object.keys(errors).length} field{Object.keys(errors).length > 1 ? "s need" : " needs"} attention. Fix the highlighted fields to save.</span>
              </div>
            )}
            {serverError && <div className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{serverError}</div>}
            {!isEdit && <div className="mb-5"><Note tone="slate">The Employee ID is generated for this company when you save, so there is nothing to enter.</Note></div>}

            <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
              {currentFields.map(field => (
                <FormField
                  key={field.name}
                  field={field}
                  value={values[field.name] ?? ""}
                  error={showError(field.name)}
                  onChange={raw => setField(field.name, raw)}
                  onBlur={() => setTouched(current => ({ ...current, [field.name]: true }))}
                  managers={employees.filter(employee => employee.id !== existing?.id)}
                  choices={field.list ? options[field.list] : undefined}
                />
              ))}
            </div>

            {section === "statutory" && (
              <div className="mt-5 space-y-2">
                {values.pf_applicable === "yes" && !values.uan.trim() && <Note tone="amber">UAN is needed before approval because PF applies.</Note>}
                {values.esi_applicable === "yes" && gross > ESI_GROSS_CEILING && <Note tone="amber">Gross pay for this CTC is above ₹21,000, so ESI will not be deducted in payroll.</Note>}
                <Note tone="slate">PAN, PF and ESI details are checked again before approval.</Note>
              </div>
            )}

            {section === "salary" && (
              <div className="mt-5 space-y-3">
                {preview.data
                  ? <CtcBreakdown data={preview.data} currencyNote={false} />
                  : <Note tone="slate">{preview.error || "Enter the monthly CTC to see how it splits into basic, HRA, special allowance and PF or ESI."}</Note>}
                <Note tone="slate">PF and ESI are included only where switched on in the Statutory section. Rates come from the company's PF and ESI settings on the Payroll screen.</Note>
                {isEdit && existing?.approval_status === "approved" && <Note tone="slate">This employee is approved, so the new figures start from the effective date above. Earlier payroll runs are not changed.</Note>}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-6 py-4">
          <div className="text-sm text-slate-500">
            <span className="font-semibold text-slate-700">{requiredDone} of {requiredFields.length}</span> required fields complete
            {discardArmed && <span className="ml-3 font-semibold text-red-600">Unsaved changes. Click close again to discard.</span>}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={requestClose} className="rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-700">Cancel</button>
            {section !== "salary" && (
              <button type="button" onClick={() => setSection(SECTIONS[SECTIONS.findIndex(item => item.key === section) + 1].key)} className="rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-700">Next</button>
            )}
            <button type="submit" disabled={saving} className="rounded-lg bg-brand-600 px-4 py-2.5 font-semibold text-white hover:bg-brand-700 disabled:opacity-60">{saving ? "Saving…" : isEdit ? "Save changes" : "Save employee"}</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function Note({ tone, children }: { tone: "amber" | "slate"; children: ReactNode }) {
  const tones = { amber: "border-amber-200 bg-amber-50 text-amber-800", slate: "border-slate-200 bg-slate-50 text-slate-600" };
  return <div className={`rounded-lg border p-3 text-sm ${tones[tone]}`}>{children}</div>;
}

function FormField({ field, value, error, onChange, onBlur, managers, choices }: {
  field: FieldDef;
  value: string;
  error?: string;
  onChange: (raw: string) => void;
  onBlur: () => void;
  managers: Employee[];
  choices?: string[];
}) {
  const base = `mt-1.5 w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:border-brand-600 ${error ? "border-red-400 bg-red-50/40" : "border-slate-300"}`;
  const wrapperClass = field.wide ? "sm:col-span-2" : "";
  const label = (
    <span className="flex items-center gap-2 text-sm font-semibold text-slate-700">
      {field.label}
      {field.required && <span className="text-red-600">*</span>}
      {field.approval && !field.required && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700">Needed to approve</span>}
    </span>
  );

  let control: ReactNode;
  if (field.kind === "toggle") {
    control = (
      <div className="mt-1.5 inline-flex rounded-lg border border-slate-300 p-1 text-sm font-semibold">
        {(["yes", "no"] as const).map(option => (
          <button key={option} type="button" onClick={() => onChange(option)} className={`rounded-md px-4 py-1.5 capitalize ${value === option ? "bg-brand-600 text-white" : "text-slate-600"}`}>{option === "yes" ? "Yes" : "No"}</button>
        ))}
      </div>
    );
  } else if (field.kind === "select") {
    const choices = field.options ?? [];
    control = (
      <select value={value} onChange={event => onChange(event.target.value)} onBlur={onBlur} className={base}>
        <option value="">Select</option>
        {choices.map(choice => <option key={choice} value={choice}>{STATUS_LABELS[choice] ?? choice}</option>)}
      </select>
    );
  } else if (field.kind === "master") {
    // Only Setup entries can be chosen. A value saved before Setup existed, or since deactivated, stays visible so the profile can still be edited.
    const list = choices ?? [];
    const options = value && !list.includes(value) ? [value, ...list] : list;
    control = (
      <select value={value} onChange={event => onChange(event.target.value)} onBlur={onBlur} className={base}>
        <option value="">{list.length ? "Select" : "Nothing in Setup yet"}</option>
        {options.map(item => <option key={item} value={item}>{list.includes(item) ? item : `${item} (not in Setup)`}</option>)}
      </select>
    );
  } else if (field.kind === "manager") {
    control = (
      <select value={value} onChange={event => onChange(event.target.value)} className={base}>
        <option value="">No reporting manager</option>
        {managers.map(manager => <option key={manager.id} value={manager.id}>{manager.first_name} {manager.last_name} · {manager.employee_number}</option>)}
      </select>
    );
  } else if (field.kind === "textarea") {
    control = <textarea rows={3} value={value} onChange={event => onChange(event.target.value)} onBlur={onBlur} className={base} />;
  } else {
    control = (
      <input
        type={field.kind === "date" ? "date" : field.kind === "number" ? "number" : field.inputType ?? "text"}
        inputMode={field.digits ? "numeric" : field.kind === "number" ? "decimal" : undefined}
        min={field.kind === "number" ? 0 : undefined}
        step={field.kind === "number" ? "0.01" : undefined}
        maxLength={field.maxLength}
        placeholder={field.placeholder}
        value={value}
        onChange={event => onChange(event.target.value)}
        onBlur={onBlur}
        className={base}
      />
    );
  }

  return (
    <div className={wrapperClass}>
      {field.kind === "toggle" ? <div>{label}{control}</div> : <label className="block">{label}{control}</label>}
      {error
        ? <p className="mt-1 text-xs font-semibold text-red-600">{error}</p>
        : field.kind === "master" && !(choices ?? []).length
          ? <p className="mt-1 text-xs text-amber-700">Add {field.label.toLowerCase()} options under Employees → Setup first.</p>
          : field.hint && <p className="mt-1 text-xs text-slate-500">{field.hint}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ drawer

type DrawerTab = "profile" | "salary" | "history";

function EmployeeDrawer({ employeeId, company, employees, onClose, onEdit, onChanged, onDeleted, onMessage }: {
  employeeId: string;
  company: CompanyRef;
  employees: Employee[];
  onClose: () => void;
  onEdit: (detail: EmployeeDetail) => void;
  onChanged: () => void;
  onDeleted: () => Promise<void>;
  onMessage: (text: string) => void;
}) {
  const [detail, setDetail] = useState<EmployeeDetail | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<DrawerTab>("profile");
  const [approver, setApprover] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function load() {
    const result = await call<EmployeeDetail>(`/api/v1/employees/${employeeId}`);
    if (result.ok) { setDetail(result.data); setError(""); } else setError(result.error);
  }

  useEffect(() => { setTab("profile"); setConfirmDelete(false); void load(); }, [employeeId]);

  async function approve() {
    setBusy(true);
    setError("");
    const result = await call<EmployeeDetail>(`/api/v1/employees/${employeeId}/approve`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approved_by: approver.trim() || null }),
    });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setDetail(result.data);
    onMessage(`${result.data.first_name} ${result.data.last_name} approved. Payroll will include them from the next calculation.`);
    onChanged();
  }

  async function remove() {
    setBusy(true);
    const response = await fetch(`/api/v1/employees/${employeeId}`, { method: "DELETE" });
    setBusy(false);
    if (!response.ok) { setError(await readError(response)); return; }
    await onDeleted();
  }

  const manager = detail?.reporting_manager_id ? employees.find(item => item.id === detail.reporting_manager_id) : undefined;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/30">
      <button className="flex-1 cursor-default" aria-label="Close panel" onClick={onClose} />
      <aside className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        {!detail ? (
          <div className="flex flex-1 items-center justify-center p-10 text-sm text-slate-500">{error || "Loading…"}</div>
        ) : (
          <>
            <div className="flex items-start justify-between border-b border-slate-100 p-6">
              <div className="flex items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-sm font-bold text-brand-700">{detail.first_name[0]}{detail.last_name[0]}</div>
                <div>
                  <h2 className="text-xl font-bold">{detail.first_name} {detail.last_name}</h2>
                  <p className="text-sm text-slate-500">{detail.employee_number} · {detail.designation || "No designation"} · {detail.department || "No department"}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {detail.approval_status === "pending" ? <Badge tone="amber">Pending approval</Badge> : <Badge tone="green">Approved</Badge>}
                    <Badge tone="slate">{STATUS_LABELS[detail.status] ?? detail.status}</Badge>
                  </div>
                </div>
              </div>
              <button onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Close"><X size={20} /></button>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              {error && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

              {detail.approval_status === "pending" && (
                <section className="mb-6 rounded-xl border border-slate-200 p-5">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold">Approval checklist</h3>
                    <span className={`text-sm font-semibold ${detail.ready_to_approve ? "text-green-700" : "text-amber-700"}`}>{detail.checklist.filter(item => item.ok).length} of {detail.checklist.length} complete</span>
                  </div>
                  <ul className="mt-3 space-y-2">
                    {detail.checklist.map(item => (
                      <li key={item.key} className="flex items-start gap-3 text-sm">
                        {item.ok ? <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-green-600" /> : <AlertTriangle size={17} className="mt-0.5 shrink-0 text-amber-600" />}
                        <div>
                          <p className={item.ok ? "font-medium text-slate-800" : "font-semibold text-amber-800"}>{item.label}</p>
                          {!item.ok && <p className="text-xs text-slate-500">Missing: {item.missing.join(", ")}</p>}
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
                    <label className="flex-1 text-sm font-semibold text-slate-700">Approved by
                      <input value={approver} onChange={event => setApprover(event.target.value)} placeholder="Your name" className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-600" />
                    </label>
                    <button disabled={!detail.ready_to_approve || busy} onClick={approve} className="rounded-lg bg-green-600 px-4 py-2.5 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">Approve employee</button>
                  </div>
                  {!detail.ready_to_approve && <p className="mt-2 text-xs text-slate-500">Complete the items above to enable approval.</p>}
                </section>
              )}

              <div className="mb-5 flex gap-1 rounded-lg bg-slate-100 p-1 text-sm font-semibold">
                {(["profile", "salary", "history"] as const).map(item => (
                  <button key={item} onClick={() => setTab(item)} className={`flex-1 rounded-md px-3 py-2 capitalize ${tab === item ? "bg-white text-brand-700 shadow-sm" : "text-slate-600"}`}>{item}</button>
                ))}
              </div>

              {tab === "profile" && <ProfileView detail={detail} manager={manager ? `${manager.first_name} ${manager.last_name}` : null} />}
              {tab === "salary" && <SalaryView detail={detail} company={company} onSaved={async () => { await load(); onChanged(); }} />}
              {tab === "history" && <HistoryView employeeId={employeeId} />}
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 px-6 py-4">
              {confirmDelete ? (
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-semibold text-red-700">Remove this employee?</span>
                  <button disabled={busy} onClick={remove} className="rounded-lg bg-red-600 px-3 py-2 font-semibold text-white">Yes, remove</button>
                  <button onClick={() => setConfirmDelete(false)} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold">Keep</button>
                </div>
              ) : (
                <button onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-2 text-sm font-semibold text-red-600"><Trash2 size={15} />Remove</button>
              )}
              <button onClick={() => onEdit(detail)} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white"><Pencil size={15} />Edit profile</button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

function Row({ label, value, mono = false }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[170px_1fr] gap-3 border-b border-slate-100 py-2.5 text-sm last:border-0">
      <dt className="text-slate-500">{label}</dt>
      <dd className={`${mono ? "font-mono text-xs" : ""} text-slate-900`}>{value ?? <span className="text-slate-400">Not entered</span>}</dd>
    </div>
  );
}

function ProfileView({ detail, manager }: { detail: EmployeeDetail; manager: string | null }) {
  const account = detail.account_number ? `•••• ${detail.account_number.slice(-4)}` : null;
  return (
    <div className="space-y-6">
      <section>
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">Personal</h3>
        <dl>
          <Row label="Email ID" value={detail.email} />
          <Row label="Date of birth" value={dateText(detail.date_of_birth)} />
          <Row label="Gender" value={detail.gender} />
          <Row label="Mobile" value={detail.mobile_number} />
          <Row label="Permanent address" value={detail.permanent_address} />
          <Row label="Communication address" value={detail.communication_address} />
          <Row label="Emergency contact" value={detail.emergency_contact_name ? `${detail.emergency_contact_name}${detail.emergency_contact_relation ? ` (${detail.emergency_contact_relation})` : ""}${detail.emergency_contact_phone ? ` · ${detail.emergency_contact_phone}` : ""}` : null} />
        </dl>
      </section>
      <section>
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">Employment</h3>
        <dl>
          <Row label="Branch" value={detail.branch} />
          <Row label="Department" value={detail.department} />
          <Row label="Designation" value={detail.designation} />
          <Row label="Employment type" value={detail.employment_type} />
          <Row label="Work location" value={detail.work_location} />
          <Row label="Date of joining" value={dateText(detail.hire_date)} />
          <Row label="Reporting manager" value={manager} />
          <Row label="Probation" value={detail.probation_months != null ? `${detail.probation_months} months` : null} />
          <Row label="Confirmation date" value={dateText(detail.confirmation_date)} />
          <Row label="Notice period" value={detail.notice_period_days != null ? `${detail.notice_period_days} days` : null} />
        </dl>
      </section>
      <section>
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">Statutory</h3>
        <dl>
          <Row label="PAN" value={detail.pan} mono />
          <Row label="UAN" value={detail.uan} mono />
          <Row label="PF membership" value={detail.pf_number} />
          <Row label="PF applicable" value={detail.pf_applicable ? "Yes" : "No"} />
          <Row label="ESI IP number" value={detail.esi_ip_number} mono />
          <Row label="ESI applicable" value={detail.esi_applicable ? "Yes" : "No"} />
        </dl>
      </section>
      <section>
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">Bank</h3>
        <dl>
          <Row label="Account holder" value={detail.account_holder_name} />
          <Row label="Bank" value={[detail.bank_name, detail.bank_branch].filter(Boolean).join(", ") || null} />
          <Row label="Account number" value={account} mono />
          <Row label="IFSC" value={detail.ifsc_code} mono />
          <Row label="Verified by HR" value={detail.bank_verified ? <span className="text-green-700">Verified</span> : <span className="text-amber-700">Not verified</span>} />
        </dl>
      </section>
      {detail.approval_status === "approved" && (
        <p className="text-xs text-slate-500">Approved{detail.approved_by ? ` by ${detail.approved_by}` : ""}{detail.approved_at ? ` on ${dateText(detail.approved_at.slice(0, 10))}` : ""}.</p>
      )}
    </div>
  );
}

function SalaryView({ detail, company, onSaved }: { detail: EmployeeDetail; company: CompanyRef; onSaved: () => Promise<void> }) {
  const [history, setHistory] = useState<SalaryRevision[]>([]);
  const [revising, setRevising] = useState(false);
  const [draft, setDraft] = useState<{ effective_from: string; monthly_ctc: string }>({ effective_from: "", monthly_ctc: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const preview = useCtcPreview(company.id, revising ? draft.monthly_ctc : "", Boolean(detail.pf_applicable), Boolean(detail.esi_applicable));

  useEffect(() => {
    void (async () => {
      const result = await call<SalaryRevision[]>(`/api/v1/payroll/compensation/history?organization_id=${company.id}&employee_id=${detail.id}`);
      if (result.ok) setHistory(result.data);
    })();
  }, [detail.id, company.id, detail.salary?.effective_from]);

  function startRevision() {
    const taken = history.map(item => item.effective_from);
    setDraft({ effective_from: freeRevisionDate(nextMonthFirst(), taken), monthly_ctc: detail.salary?.monthly_ctc ? String(Number(detail.salary.monthly_ctc)) : "" });
    setError("");
    setRevising(true);
  }

  async function saveRevision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (history.some(item => item.effective_from === draft.effective_from)) {
      setError(`A revision already starts on ${dateText(draft.effective_from)}. Choose a different effective date.`);
      return;
    }
    setSaving(true);
    setError("");
    const result = await call<EmployeeDetail>(`/api/v1/employees/${detail.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ salary: { effective_from: draft.effective_from, monthly_ctc: Number(draft.monthly_ctc) } }),
    });
    setSaving(false);
    if (!result.ok) { setError(result.error); return; }
    setRevising(false);
    await onSaved();
  }

  const current = detail.salary;
  const breakdown = current?.breakdown ?? null;

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 p-5">
        <div className="flex items-center justify-between">
          <h3 className="font-bold">Current salary</h3>
          {!revising && <button onClick={startRevision} className="text-sm font-semibold text-brand-700">{current ? "Revise CTC" : "Assign CTC"}</button>}
        </div>
        {current ? (
          <>
            <p className="mt-1 text-xs text-slate-500">In effect from {dateText(current.effective_from)} · PF {detail.pf_applicable ? "on" : "off"} · ESI {detail.esi_applicable ? "on" : "off"}</p>
            <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div><p className="text-xs text-slate-400">Monthly CTC</p><p className="font-bold">{inr(current.monthly_ctc)}</p></div>
              <div><p className="text-xs text-slate-400">Basic</p><p className="font-semibold">{inr(current.basic_salary)}</p></div>
              <div><p className="text-xs text-slate-400">HRA</p><p className="font-semibold">{inr(current.hra)}</p></div>
              <div><p className="text-xs text-slate-400">Special allowance</p><p className="font-semibold">{inr(current.allowances)}</p></div>
              <div><p className="text-xs text-slate-400">Monthly gross</p><p className="font-semibold">{inr(breakdown?.gross ?? (Number(current.basic_salary) + Number(current.hra) + Number(current.allowances)))}</p></div>
              <div><p className="text-xs text-slate-400">Employee PF / ESI</p><p className="font-semibold">{inr(breakdown?.employee_pf ?? "0")} / {inr(breakdown?.employee_esi ?? "0")}</p></div>
            </div>
          </>
        ) : <p className="mt-2 text-sm text-amber-700">No CTC assigned yet. Payroll cannot include this employee until one is set.</p>}
      </section>

      {revising && (
        <form onSubmit={saveRevision} className="space-y-4 rounded-xl border border-brand-100 bg-brand-50/40 p-5">
          <h3 className="font-bold">New CTC revision</h3>
          <p className="text-xs text-slate-600">Approved CTC is kept as permanent history. A revision applies from its effective date, and the components are worked out again from the new CTC.</p>
          {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold text-slate-700">Effective from<input type="date" required value={draft.effective_from} onChange={event => setDraft({ ...draft, effective_from: event.target.value })} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
            <label className="text-sm font-semibold text-slate-700">Monthly CTC<input type="number" min={0} step="0.01" required value={draft.monthly_ctc} onChange={event => setDraft({ ...draft, monthly_ctc: event.target.value })} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5" /></label>
          </div>
          {history.length > 0 && <p className="text-xs text-slate-500">Revisions already start on: {history.map(item => dateText(item.effective_from)).join(", ")}. Pick a different effective date.</p>}
          {preview.data ? <CtcBreakdown data={preview.data} currencyNote={false} /> : <p className="text-sm text-slate-500">{preview.loading ? "Working out the split…" : preview.error || "Enter a monthly CTC to see the split."}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRevising(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold">Cancel</button>
            <button type="submit" disabled={saving} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? "Saving…" : "Save revision"}</button>
          </div>
        </form>
      )}

      <section>
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">Revision history</h3>
        {history.length ? (
          <div className="overflow-hidden rounded-lg border border-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Effective</th><th className="px-3 py-2 text-right">Monthly CTC</th><th className="px-3 py-2 text-right">Basic</th><th className="px-3 py-2 text-right">HRA</th><th className="px-3 py-2 text-right">Special</th></tr></thead>
              <tbody>
                {history.map(item => (
                  <tr key={item.effective_from} className="border-t border-slate-100">
                    <td className="px-3 py-2">{dateText(item.effective_from)}</td>
                    <td className="px-3 py-2 text-right">{inr(item.monthly_ctc) ?? "—"}</td>
                    <td className="px-3 py-2 text-right">{inr(item.basic_salary)}</td>
                    <td className="px-3 py-2 text-right">{inr(item.hra)}</td>
                    <td className="px-3 py-2 text-right">{inr(item.allowances)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-slate-500">No revisions yet.</p>}
      </section>
    </div>
  );
}

const ACTION_LABELS: Record<string, string> = {
  create: "Profile created", update: "Details changed", salary_revision: "Salary revised", approve: "Approved", delete: "Removed",
};

const FIELD_NAMES: Record<string, string> = Object.fromEntries(FIELDS.map(field => [field.name, field.label]));

function HistoryView({ employeeId }: { employeeId: string }) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void (async () => {
      const result = await call<HistoryRow[]>(`/api/v1/employees/${employeeId}/history`);
      if (result.ok) setRows(result.data); else setError(result.error);
    })();
  }, [employeeId]);

  if (error) return <p className="text-sm text-red-700">{error}</p>;
  if (!rows) return <p className="text-sm text-slate-500">Loading history…</p>;
  if (!rows.length) return <p className="text-sm text-slate-500">No changes recorded yet.</p>;

  return (
    <ol className="space-y-4">
      {rows.map(row => {
        const keys = Array.from(new Set([...Object.keys(row.before ?? {}), ...Object.keys(row.after ?? {})]));
        return (
          <li key={row.id} className="rounded-lg border border-slate-200 p-4">
            <div className="flex items-center justify-between text-sm">
              <span className="font-semibold text-slate-900">{ACTION_LABELS[row.action] ?? row.action}</span>
              <span className="text-xs text-slate-500">{row.at ? new Date(row.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : ""}</span>
            </div>
            <p className="text-xs text-slate-500">By {row.actor || "not recorded (no sign-in)"}</p>
            {keys.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs">
                {keys.map(key => (
                  <li key={key} className="text-slate-700">
                    <span className="font-semibold">{FIELD_NAMES[key] ?? key}:</span>{" "}
                    <span className="text-slate-400 line-through">{formatHistoryValue(row.before?.[key])}</span>{" "}
                    <span>{formatHistoryValue(row.after?.[key])}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function formatHistoryValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

// ------------------------------------------------------------------ bulk import

function csvCell(value: string | number) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function BulkImportModal({ company, onClose, onDone, onMessage }: {
  company: CompanyRef;
  onClose: () => void;
  onDone: () => Promise<void>;
  onMessage: (text: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<BulkResult | null>(null);
  const [problemsOnly, setProblemsOnly] = useState(true);

  async function downloadTemplate() {
    const response = await fetch("/api/v1/employees/template/download");
    if (!response.ok) { onMessage(await readError(response)); return; }
    downloadBlob(await response.blob(), "employee_import_template.xlsx");
  }

  async function upload() {
    if (!file) { setError("Choose an .xlsx or .csv file first."); return; }
    setUploading(true);
    setError("");
    const form = new FormData();
    form.append("organization_id", company.id);
    form.append("file", file);
    const response = await fetch("/api/v1/employees/bulk-upload", { method: "POST", body: form });
    setUploading(false);
    if (!response.ok) { setError(await readError(response)); return; }
    const data = await response.json() as BulkResult;
    setResult(data);
    setProblemsOnly(data.errors + data.duplicates > 0);
    await onDone();
  }

  function downloadFailed() {
    if (!result) return;
    const lines = [["Row", "Name", "Employee ID", "Email", "Status", "Reason"].map(csvCell).join(",")];
    for (const row of result.rows.filter(item => item.status !== "created")) {
      lines.push([row.row, row.name, row.employee_number, row.email, row.status, row.reason].map(csvCell).join(","));
    }
    downloadBlob(new Blob([lines.join("\n")], { type: "text/csv" }), "employee_import_problems.csv");
  }

  const visibleRows = result ? result.rows.filter(row => !problemsOnly || row.status !== "created") : [];

  return (
    <Modal title="Bulk employee import" subtitle={`Import into ${company.name}. Imported profiles start as pending approval.`} onClose={onClose}>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-6">
        <div className="flex flex-col gap-3 rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-slate-700 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-semibold">Start from the template</p>
            <p className="mt-1 text-xs text-slate-600">Columns are grouped by colour and the Instructions sheet explains each format. Required columns are marked *. Branch, department, designation and work location must match entries in Employees → Setup. Keep row 1 as the header.</p>
          </div>
          <button type="button" onClick={downloadTemplate} className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-brand-700"><FileSpreadsheet size={16} />Download template</button>
        </div>

        <label className="block text-sm font-semibold text-slate-700">Employee file (.xlsx or .csv, up to 5 MB)
          <input type="file" accept=".xlsx,.csv" onChange={event => { setFile(event.target.files?.[0] ?? null); setResult(null); setError(""); }} className="mt-2 block w-full text-sm" />
        </label>
        {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

        {result && (
          <div className="space-y-4">
            <div className="grid grid-cols-4 gap-2 text-center">
              <Stat label="Rows" value={result.total} />
              <Stat label="Created" value={result.created} tone="text-green-700" />
              <Stat label="Duplicates" value={result.duplicates} tone="text-amber-700" />
              <Stat label="Errors" value={result.errors} tone="text-red-700" />
            </div>
            {result.unknown_columns.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">Ignored columns not in the template: {result.unknown_columns.join(", ")}</div>
            )}
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-sm font-semibold text-slate-600">
                <input type="checkbox" checked={problemsOnly} onChange={event => setProblemsOnly(event.target.checked)} /> Show only rows with problems
              </label>
              {result.errors + result.duplicates > 0 && <button type="button" onClick={downloadFailed} className="text-sm font-semibold text-brand-700">Download failed rows (CSV)</button>}
            </div>
            <div className="max-h-64 overflow-auto rounded-lg border">
              {visibleRows.length ? visibleRows.map(row => (
                <div key={`${row.row}-${row.employee_number}`} className={`grid grid-cols-[52px_1fr] gap-3 border-b px-3 py-2.5 text-sm last:border-0 ${row.status === "duplicate" ? "bg-amber-50" : row.status === "error" ? "bg-red-50" : "bg-green-50"}`}>
                  <span className="font-bold text-slate-600">Row {row.row}</span>
                  <div>
                    <p className="font-medium">{row.name || "No name"} · {row.employee_number || "No ID"} · {row.email || "No email"}</p>
                    <p className={`text-xs ${row.status === "created" ? "text-green-700" : row.status === "duplicate" ? "text-amber-800" : "text-red-700"}`}>{row.reason}</p>
                  </div>
                </div>
              )) : <p className="p-6 text-center text-sm text-slate-500">Every row was created.</p>}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-3 border-t border-slate-100 pt-5">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2.5 font-semibold">Close</button>
          <button type="button" disabled={uploading || !file} onClick={upload} className="rounded-lg bg-brand-600 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{uploading ? "Importing…" : "Upload and import"}</button>
        </div>
      </div>
    </Modal>
  );
}

function Stat({ label, value, tone = "text-slate-900" }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <p className={`text-xl font-bold ${tone}`}>{value}</p>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
    </div>
  );
}
