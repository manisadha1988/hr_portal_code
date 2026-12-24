import { useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { call } from "./apiClient";
import { Modal, Note } from "./EmployeeWorkspace";

export interface CompanyDetail {
  id: string;
  company_id: string;
  name: string;
  legal_entity_name: string | null;
  code: string;
  logo_url: string | null;
  registered_address: string | null;
  work_locations: string[] | null;
  pan: string | null;
  tan: string | null;
  gstin: string | null;
  pf_establishment_code: string | null;
  esi_employer_code: string | null;
  professional_tax_registration: string | null;
  labour_welfare_fund_registration: string | null;
  payroll_frequency: string;
  payroll_cutoff_day: number | null;
  salary_payment_day: number | null;
  financial_year_start_month: number | null;
  contact_person: string | null;
  company_email: string | null;
  company_status: string;
  employee_id_prefix: string;
  employee_id_digits: number;
  default_currency: string;
  timezone: string;
}

type Values = Record<string, string>;
type Section = "company" | "statutory" | "payroll" | "contacts" | "employee_id";

const SECTIONS: Array<{ key: Section; label: string }> = [
  { key: "company", label: "Company" },
  { key: "statutory", label: "Statutory" },
  { key: "payroll", label: "Payroll calendar" },
  { key: "contacts", label: "Contacts & status" },
  { key: "employee_id", label: "Employee ID" },
];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Fields the Super Admin must fill in. They match the server rules and are grouped by section.
const REQUIRED: Array<{ key: keyof Values; label: string; section: Section }> = [
  { key: "name", label: "Company name", section: "company" },
  { key: "legal_entity_name", label: "Legal entity name", section: "company" },
  { key: "registered_address", label: "Registered address", section: "company" },
  { key: "work_locations", label: "Branch / work locations", section: "company" },
  { key: "pan", label: "PAN", section: "statutory" },
  { key: "tan", label: "TAN", section: "statutory" },
  { key: "pf_establishment_code", label: "PF establishment code", section: "statutory" },
  { key: "esi_employer_code", label: "ESI employer code", section: "statutory" },
  { key: "professional_tax_registration", label: "Professional tax registration", section: "statutory" },
  { key: "labour_welfare_fund_registration", label: "Labour welfare fund registration", section: "statutory" },
  { key: "payroll_cutoff_day", label: "Payroll cut-off date", section: "payroll" },
  { key: "salary_payment_day", label: "Salary payment date", section: "payroll" },
  { key: "financial_year_start_month", label: "Financial year", section: "payroll" },
  { key: "contact_person", label: "Contact person", section: "contacts" },
  { key: "company_email", label: "Company email ID", section: "contacts" },
];

function initialValues(company?: CompanyDetail): Values {
  if (!company) {
    return {
      name: "", legal_entity_name: "", code: "", logo_url: "", registered_address: "", work_locations: "", pan: "", tan: "", gstin: "",
      pf_establishment_code: "", esi_employer_code: "", professional_tax_registration: "", labour_welfare_fund_registration: "",
      payroll_frequency: "monthly", payroll_cutoff_day: "", salary_payment_day: "", financial_year_start_month: "4",
      contact_person: "", company_email: "", company_status: "active", employee_id_prefix: "EMP-", employee_id_digits: "4",
      default_currency: "INR", timezone: "UTC",
    };
  }
  return {
    name: company.name, legal_entity_name: company.legal_entity_name ?? "", code: company.code, logo_url: company.logo_url ?? "",
    registered_address: company.registered_address ?? "", work_locations: (company.work_locations ?? []).join("\n"),
    pan: company.pan ?? "", tan: company.tan ?? "", gstin: company.gstin ?? "", pf_establishment_code: company.pf_establishment_code ?? "",
    esi_employer_code: company.esi_employer_code ?? "", professional_tax_registration: company.professional_tax_registration ?? "",
    labour_welfare_fund_registration: company.labour_welfare_fund_registration ?? "", payroll_frequency: company.payroll_frequency,
    payroll_cutoff_day: String(company.payroll_cutoff_day ?? ""), salary_payment_day: String(company.salary_payment_day ?? ""),
    financial_year_start_month: String(company.financial_year_start_month ?? ""), contact_person: company.contact_person ?? "",
    company_email: company.company_email ?? "", company_status: company.company_status, employee_id_prefix: company.employee_id_prefix,
    employee_id_digits: String(company.employee_id_digits), default_currency: company.default_currency, timezone: company.timezone,
  };
}

function validate(values: Values): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of REQUIRED) {
    if (!values[field.key].trim()) errors[field.key] = "Required";
  }
  const checks: Array<[keyof Values, RegExp, string]> = [
    ["pan", /^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN must look like ABCDE1234F"],
    ["tan", /^[A-Z]{4}[0-9]{5}[A-Z]$/, "TAN must look like ABCD12345E"],
    ["gstin", /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "GSTIN must be 15 characters"],
    ["company_email", /^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address"],
    ["logo_url", /^https?:\/\/\S+$/i, "Logo must be an http or https web address"],
  ];
  for (const [key, pattern, message] of checks) {
    const raw = values[key].trim();
    const value = key === "company_email" || key === "logo_url" ? raw : raw.toUpperCase().replace(/ /g, "");
    if (value && !pattern.test(value)) errors[key] = message;
  }
  for (const key of ["payroll_cutoff_day", "salary_payment_day"] as const) {
    const value = Number(values[key]);
    if (values[key].trim() && (!Number.isInteger(value) || value < 1 || value > 31)) errors[key] = "Enter a day between 1 and 31";
  }
  return errors;
}

function sectionOf(key: string): Section {
  return REQUIRED.find(field => field.key === key)?.section ?? (key === "employee_id_prefix" || key === "employee_id_digits" ? "employee_id" : key === "logo_url" ? "company" : "contacts");
}

function firstErrorSection(errors: Record<string, string>): Section | null {
  const first = SECTIONS.find(item => Object.keys(errors).some(key => sectionOf(key) === item.key));
  return first?.key ?? null;
}

export function CompanyForm({ company, onSaved, onClose }: { company?: CompanyDetail; onSaved: (saved: CompanyDetail) => Promise<void> | void; onClose: () => void }) {
  const isEdit = Boolean(company);
  const [initial] = useState<Values>(() => initialValues(company));
  const [values, setValues] = useState<Values>(() => initialValues(company));
  const [section, setSection] = useState<Section>("company");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState("");
  const [saving, setSaving] = useState(false);
  const [discardArmed, setDiscardArmed] = useState(false);

  const errors = validate(values);
  const dirty = (Object.keys(initial) as Array<keyof Values>).some(key => values[key] !== initial[key]);
  const requiredDone = REQUIRED.filter(field => values[field.key].trim() !== "").length;

  function setField(key: keyof Values, raw: string) {
    setValues(current => ({ ...current, [key]: raw }));
    setTouched(current => ({ ...current, [key]: true }));
  }

  function showError(key: string): string | undefined {
    return submitted || touched[key] ? errors[key] : undefined;
  }

  function sectionState(key: Section) {
    const fields = REQUIRED.filter(field => field.section === key);
    const done = fields.filter(field => values[field.key].trim() !== "").length;
    const hasError = submitted && Object.keys(errors).some(name => sectionOf(name) === key);
    return { done, total: fields.length, hasError };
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

    const numberOrNull = (value: string) => (value.trim() === "" ? null : Number(value));
    const body = {
      name: values.name.trim(),
      legal_entity_name: values.legal_entity_name.trim(),
      code: values.code.trim() || null,
      logo_url: values.logo_url.trim() || null,
      registered_address: values.registered_address.trim(),
      work_locations: values.work_locations.split("\n").map(item => item.trim()).filter(Boolean),
      pan: values.pan.trim().toUpperCase(),
      tan: values.tan.trim().toUpperCase(),
      gstin: values.gstin.trim().toUpperCase() || null,
      pf_establishment_code: values.pf_establishment_code.trim(),
      esi_employer_code: values.esi_employer_code.trim(),
      professional_tax_registration: values.professional_tax_registration.trim(),
      labour_welfare_fund_registration: values.labour_welfare_fund_registration.trim(),
      payroll_frequency: values.payroll_frequency,
      payroll_cutoff_day: numberOrNull(values.payroll_cutoff_day),
      salary_payment_day: numberOrNull(values.salary_payment_day),
      financial_year_start_month: numberOrNull(values.financial_year_start_month),
      contact_person: values.contact_person.trim(),
      company_email: values.company_email.trim(),
      company_status: values.company_status,
      employee_id_prefix: values.employee_id_prefix.trim(),
      employee_id_digits: numberOrNull(values.employee_id_digits),
      default_currency: values.default_currency.trim().toUpperCase() || "INR",
      timezone: values.timezone.trim() || "UTC",
    };

    setSaving(true);
    const result = await call<CompanyDetail>(isEdit ? `/api/v1/organizations/${company?.id}` : "/api/v1/organizations", {
      method: isEdit ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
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

  const currentIndex = SECTIONS.findIndex(item => item.key === section);
  const idExample = `${values.employee_id_prefix}${"1".padStart(Number(values.employee_id_digits) || 4, "0")}`;

  return (
    <Modal
      title={isEdit ? `Edit ${company?.name}` : "Add company"}
      subtitle={isEdit ? `Company ID ${company?.company_id}. Changes apply to this company only.` : "The Company ID is generated when you save. Each company keeps its own settings."}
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

            {section === "company" && (
              <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
                <TextField required label="Company name" value={values.name} error={showError("name")} onChange={value => setField("name", value)} />
                <TextField required label="Legal entity name" value={values.legal_entity_name} error={showError("legal_entity_name")} onChange={value => setField("legal_entity_name", value)} />
                <TextField label="Short code" value={values.code} placeholder="Defaults to the Company ID" hint="Shown in the company switcher" upperCase onChange={value => setField("code", value)} />
                <TextField label="Company logo" value={values.logo_url} error={showError("logo_url")} placeholder="https://…" hint="Web address of the logo image" wide onChange={value => setField("logo_url", value)} />
                <TextAreaField required label="Registered address" value={values.registered_address} error={showError("registered_address")} onChange={value => setField("registered_address", value)} />
                <TextAreaField required label="Branch / work locations" value={values.work_locations} error={showError("work_locations")} hint="One per line" onChange={value => setField("work_locations", value)} />
                <TextField label="Default currency" value={values.default_currency} placeholder="INR" upperCase onChange={value => setField("default_currency", value)} />
                <TextField label="Timezone" value={values.timezone} placeholder="Asia/Kolkata" onChange={value => setField("timezone", value)} />
              </div>
            )}

            {section === "statutory" && (
              <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
                <TextField required label="PAN" value={values.pan} error={showError("pan")} placeholder="ABCDE1234F" upperCase onChange={value => setField("pan", value)} />
                <TextField required label="TAN" value={values.tan} error={showError("tan")} placeholder="ABCD12345E" upperCase onChange={value => setField("tan", value)} />
                <TextField label="GSTIN (where applicable)" value={values.gstin} error={showError("gstin")} placeholder="29ABCDE1234F1Z5" upperCase onChange={value => setField("gstin", value)} />
                <TextField required label="PF establishment code" value={values.pf_establishment_code} error={showError("pf_establishment_code")} onChange={value => setField("pf_establishment_code", value)} />
                <TextField required label="ESI employer code" value={values.esi_employer_code} error={showError("esi_employer_code")} onChange={value => setField("esi_employer_code", value)} />
                <TextField required label="Professional tax registration" value={values.professional_tax_registration} error={showError("professional_tax_registration")} onChange={value => setField("professional_tax_registration", value)} />
                <TextField required label="Labour welfare fund registration" value={values.labour_welfare_fund_registration} error={showError("labour_welfare_fund_registration")} onChange={value => setField("labour_welfare_fund_registration", value)} />
                <div className="sm:col-span-2"><Note tone="slate">These registrations appear on payslips and statutory returns. GSTIN is needed only where the company is GST-registered.</Note></div>
              </div>
            )}

            {section === "payroll" && (
              <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
                <SelectField label="Payroll frequency" value={values.payroll_frequency} onChange={value => setField("payroll_frequency", value)}>
                  <option value="monthly">Monthly</option>
                </SelectField>
                <SelectField required label="Financial year starts in" value={values.financial_year_start_month} error={showError("financial_year_start_month")} onChange={value => setField("financial_year_start_month", value)}>
                  {MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
                </SelectField>
                <TextField required label="Payroll cut-off date (day of month)" type="number" value={values.payroll_cutoff_day} error={showError("payroll_cutoff_day")} placeholder="25" onChange={value => setField("payroll_cutoff_day", value)} />
                <TextField required label="Salary payment date (day of month)" type="number" value={values.salary_payment_day} error={showError("salary_payment_day")} placeholder="1" onChange={value => setField("salary_payment_day", value)} />
              </div>
            )}

            {section === "contacts" && (
              <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
                <TextField required label="Contact person" value={values.contact_person} error={showError("contact_person")} onChange={value => setField("contact_person", value)} />
                <TextField required label="Company email ID" type="email" value={values.company_email} error={showError("company_email")} onChange={value => setField("company_email", value)} />
                <SelectField label="Company status" value={values.company_status} onChange={value => setField("company_status", value)}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </SelectField>
              </div>
            )}

            {section === "employee_id" && (
              <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
                <TextField label="Prefix" value={values.employee_id_prefix} placeholder="EMP-" hint={`Example: ${idExample}`} onChange={value => setField("employee_id_prefix", value)} />
                <TextField label="Number of digits" type="number" value={values.employee_id_digits} error={showError("employee_id_digits")} onChange={value => setField("employee_id_digits", value)} />
                <div className="sm:col-span-2"><Note tone="slate">Employee IDs are generated automatically for this company when an employee is saved, so nothing is typed in. Existing IDs are not changed.</Note></div>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-6 py-4">
          <div className="text-sm text-slate-500">
            <span className="font-semibold text-slate-700">{requiredDone} of {REQUIRED.length}</span> required fields complete
            {discardArmed && <span className="ml-3 font-semibold text-red-600">Unsaved changes. Click close again to discard.</span>}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={requestClose} className="rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-700">Cancel</button>
            {currentIndex < SECTIONS.length - 1 && (
              <button type="button" onClick={() => setSection(SECTIONS[currentIndex + 1].key)} className="rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-700">Next</button>
            )}
            <button type="submit" disabled={saving} className="rounded-lg bg-brand-600 px-4 py-2.5 font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
              {saving ? "Saving…" : isEdit ? "Save changes" : "Save company"}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function inputClass(hasError: boolean) {
  return `mt-1.5 w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:border-brand-600 ${hasError ? "border-red-400 bg-red-50/40" : "border-slate-300"}`;
}

function Label({ label, error, hint, wide, required, children }: { label: string; error?: string; hint?: string; wide?: boolean; required?: boolean; children: ReactNode }) {
  return (
    <label className={`block text-sm font-semibold text-slate-700 ${wide ? "sm:col-span-2" : ""}`}>
      <span className="flex items-center gap-1">
        {label}
        {required && <span className="text-red-600">*</span>}
      </span>
      {children}
      {error ? <span className="mt-1 block text-xs font-normal text-red-600">{error}</span> : hint ? <span className="mt-1 block text-xs font-normal text-slate-500">{hint}</span> : null}
    </label>
  );
}

function TextField({ label, value, error, hint, placeholder, type = "text", upperCase, wide, required, onChange }: {
  label: string; value: string; error?: string; hint?: string; placeholder?: string; type?: string; upperCase?: boolean; wide?: boolean; required?: boolean; onChange: (value: string) => void;
}) {
  return (
    <Label label={label} error={error} hint={hint} wide={wide} required={required}>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={event => onChange(upperCase ? event.target.value.toUpperCase() : event.target.value)}
        className={inputClass(Boolean(error))}
      />
    </Label>
  );
}

function TextAreaField({ label, value, error, hint, required, onChange }: { label: string; value: string; error?: string; hint?: string; required?: boolean; onChange: (value: string) => void }) {
  return (
    <Label label={label} error={error} hint={hint} wide required={required}>
      <textarea rows={3} value={value} onChange={event => onChange(event.target.value)} className={inputClass(Boolean(error))} />
    </Label>
  );
}

function SelectField({ label, value, error, required, onChange, children }: { label: string; value: string; error?: string; required?: boolean; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <Label label={label} error={error} required={required}>
      <select value={value} onChange={event => onChange(event.target.value)} className={inputClass(Boolean(error))}>{children}</select>
    </Label>
  );
}
