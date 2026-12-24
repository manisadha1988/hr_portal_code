import { useEffect, useState } from "react";
import { call } from "./apiClient";

interface Company { id: string; name: string; default_currency: string }
interface Employee { id: string; employee_number: string; first_name: string; last_name: string }
interface LeaveType { id: string; code: string; name: string; is_paid: boolean; annual_quota: string; is_active: boolean }
interface LeaveRequest {
  id: string; employee_id: string; employee_name: string; employee_number: string; leave_type_id: string; leave_type_code: string;
  leave_type_name: string; is_paid: boolean; start_date: string; end_date: string; half_day: boolean; day_count: string; reason: string | null;
  status: string; requested_by: string | null; decided_by: string | null; decided_at: string | null; decision_note: string | null;
}
interface Balance {
  employee_id: string; employee_name: string; leave_type_code: string; is_paid: boolean; quota: string | null; approved: string; pending: string; remaining: string | null;
}
interface Holiday { id: string; holiday_date: string; name: string }
interface AttendanceRow { employee_id: string; employee_name: string; employee_number: string; working_days: string; paid_leave_days: string; unpaid_leave_days: string; expected_attendance: string }

const TABS = ["Requests", "New request", "Attendance", "Balances", "Setup"] as const;
type Tab = typeof TABS[number];
const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);
const STATUS_STYLE: Record<string, string> = {
  pending: "bg-amber-50 text-amber-700", approved: "bg-green-50 text-green-700", rejected: "bg-red-50 text-red-700", cancelled: "bg-slate-100 text-slate-600",
};

function fmtDays(value: string | number) { return Number(value).toFixed(1); }
function dateRange(request: LeaveRequest) {
  if (request.start_date === request.end_date) return `${request.start_date}${request.half_day ? " (half day)" : ""}`;
  return `${request.start_date} → ${request.end_date}`;
}

export function LeaveWorkspace({ company, employees, initialTab = "Requests", initialStatus = "", title, onChanged }: {
  company: Company; employees: Employee[]; initialTab?: Tab; initialStatus?: string; title?: string; onChanged: () => Promise<void>;
}) {
  const today = new Date();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [message, setMessage] = useState("");
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [approver, setApprover] = useState("");
  const [rejecting, setRejecting] = useState<{ id: string; note: string } | null>(null);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [attendance, setAttendance] = useState<{ working_days: string; rows: AttendanceRow[] } | null>(null);
  const [holidays, setHolidays] = useState<Holiday[]>([]);

  async function loadTypes() {
    const result = await call<LeaveType[]>(`/api/v1/leave/types?organization_id=${company.id}`);
    if (result.ok) setTypes(result.data);
  }
  async function loadRequests() {
    const query = statusFilter ? `&status=${statusFilter}` : "";
    const result = await call<LeaveRequest[]>(`/api/v1/leave/requests?organization_id=${company.id}${query}`);
    if (result.ok) setRequests(result.data); else setMessage(result.error);
  }
  async function loadBalances() {
    const result = await call<Balance[]>(`/api/v1/leave/balances?organization_id=${company.id}&year=${year}`);
    if (result.ok) setBalances(result.data);
  }
  async function loadAttendance() {
    const result = await call<{ working_days: string; rows: AttendanceRow[] }>(`/api/v1/leave/attendance-summary?organization_id=${company.id}&month=${month}&year=${year}`);
    if (result.ok) setAttendance(result.data);
  }
  async function loadHolidays() {
    const result = await call<Holiday[]>(`/api/v1/leave/holidays?organization_id=${company.id}&year=${year}`);
    if (result.ok) setHolidays(result.data);
  }

  useEffect(() => { void loadTypes(); }, [company.id]);
  useEffect(() => { void loadRequests(); }, [company.id, statusFilter]);
  useEffect(() => { if (tab === "Balances") void loadBalances(); }, [tab, year, company.id]);
  useEffect(() => { if (tab === "Attendance") void loadAttendance(); }, [tab, month, year, company.id]);
  useEffect(() => { if (tab === "Setup") void loadHolidays(); }, [tab, year, company.id]);

  async function refreshAll() {
    await Promise.all([loadRequests(), loadBalances(), onChanged()]);
  }

  async function decide(request: LeaveRequest, action: "approve" | "reject" | "cancel", note?: string) {
    if (!approver.trim()) { setMessage("Enter the approver's name before deciding on a request."); return; }
    const result = await call<LeaveRequest>(`/api/v1/leave/requests/${request.id}/${action}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decided_by: approver.trim(), note: note ?? null }),
    });
    if (!result.ok) { setMessage(result.error); return; }
    setRejecting(null);
    const done = action === "approve" ? "approved" : action === "reject" ? "rejected" : "cancelled";
    setMessage(`${request.employee_name}'s ${request.leave_type_code} request ${done}.`);
    await refreshAll();
  }

  return <article className="overflow-hidden rounded-xl border border-slate-200 bg-white">
    <div className="flex items-center justify-between gap-3 border-b px-4 pt-3">
      <div className="flex gap-1 overflow-x-auto">{TABS.map(item => <button key={item} onClick={() => setTab(item)} className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold ${tab === item ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500"}`}>{item}</button>)}</div>
      {title && <p className="hidden text-sm font-bold text-slate-700 md:block">{title}</p>}
    </div>
    <div className="space-y-4 p-5">
      {message && <div className="flex items-center justify-between rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-900"><span>{message}</span><button onClick={() => setMessage("")} aria-label="Dismiss">×</button></div>}

      {tab === "Requests" && <>
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div className="flex flex-wrap gap-2">
            {["", "pending", "approved", "rejected", "cancelled"].map(value => <button key={value || "all"} onClick={() => setStatusFilter(value)} className={`rounded-lg border px-3 py-1.5 text-sm font-semibold capitalize ${statusFilter === value ? "border-brand-600 bg-brand-50 text-brand-700" : "border-slate-300 text-slate-600"}`}>{value || "All"}</button>)}
          </div>
          <label className="block text-sm font-semibold text-slate-700">Acting as (approver)
            <input value={approver} onChange={event => setApprover(event.target.value)} placeholder="Your name" className="mt-1 w-56 rounded-lg border px-3 py-2 text-sm" />
          </label>
        </div>
        {requests.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">Employee</th><th className="p-3">Leave</th><th className="p-3">Dates</th><th className="p-3">Days</th><th className="p-3">Status</th><th className="p-3">Decision</th><th className="p-3 text-right">Actions</th></tr></thead>
          <tbody>{requests.map(request => <tr key={request.id} className="border-t align-top">
            <td className="p-3"><b>{request.employee_name}</b><br/><small className="text-slate-500">{request.employee_number}</small>{request.reason && <p className="mt-1 text-xs text-slate-500">“{request.reason}”</p>}</td>
            <td className="p-3">{request.leave_type_code} · {request.is_paid ? "Paid" : "Unpaid"}</td>
            <td className="p-3">{dateRange(request)}</td>
            <td className="p-3 font-semibold">{fmtDays(request.day_count)}</td>
            <td className="p-3"><span className={`rounded-full px-2 py-1 text-xs font-bold capitalize ${STATUS_STYLE[request.status] ?? ""}`}>{request.status}</span></td>
            <td className="p-3 text-xs text-slate-600">{request.decided_by ? <>{request.decided_by}{request.decided_at && <><br/>{new Date(request.decided_at).toLocaleDateString("en-GB")}</>}{request.decision_note && <><br/><i>{request.decision_note}</i></>}</> : "—"}</td>
            <td className="p-3">
              {rejecting?.id === request.id ? <div className="flex flex-col items-end gap-2">
                <input autoFocus value={rejecting.note} onChange={event => setRejecting({ id: request.id, note: event.target.value })} placeholder="Reason for rejection" className="w-56 rounded-lg border px-2 py-1.5 text-xs" />
                <div className="flex gap-2"><button onClick={() => setRejecting(null)} className="rounded-lg border px-3 py-1.5 text-xs font-semibold">Back</button><button disabled={!rejecting.note.trim()} onClick={() => void decide(request, "reject", rejecting.note.trim())} className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">Reject</button></div>
              </div> : <div className="flex justify-end gap-2">
                {request.status === "pending" && <>
                  <button onClick={() => void decide(request, "approve")} className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">Approve</button>
                  <button onClick={() => setRejecting({ id: request.id, note: "" })} className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700">Reject</button>
                </>}
                {(request.status === "pending" || request.status === "approved") && <button onClick={() => void decide(request, "cancel")} className="rounded-lg border px-3 py-1.5 text-xs font-semibold text-slate-600">Cancel</button>}
              </div>}
            </td>
          </tr>)}</tbody>
        </table></div> : <p className="rounded-lg border border-dashed p-10 text-center text-sm text-slate-500">No leave requests{statusFilter ? ` with status “${statusFilter}”` : ""}.</p>}
      </>}

      {tab === "New request" && <NewRequestForm companyId={company.id} employees={employees} types={types.filter(item => item.is_active)}
        onCreated={async () => { setMessage("Leave request submitted for approval."); setTab("Requests"); await refreshAll(); }}
        onError={setMessage} />}

      {tab === "Attendance" && <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h3 className="font-bold">Attendance for the month</h3><p className="mt-1 text-sm text-slate-500">Working days exclude weekends and holidays. Paid leave is payable; unpaid leave is deducted as LOP in payroll.</p></div>
          <div className="flex gap-2">
            <select value={month} onChange={event => setMonth(Number(event.target.value))} className="rounded-lg border px-3 py-2 text-sm">{MONTHS.map(value => <option key={value} value={value}>{new Date(year, value - 1).toLocaleString("en", { month: "long" })}</option>)}</select>
            <select value={year} onChange={event => setYear(Number(event.target.value))} className="rounded-lg border px-3 py-2 text-sm">{[year - 1, year, year + 1].map(value => <option key={value} value={value}>{value}</option>)}</select>
          </div>
        </div>
        {attendance && <>
          <p className="text-sm text-slate-600">Working days this month: <b>{fmtDays(attendance.working_days)}</b></p>
          <div className="overflow-x-auto"><table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">Employee</th><th className="p-3">Working days</th><th className="p-3">Paid leave</th><th className="p-3">Unpaid leave</th><th className="p-3">Expected attendance</th></tr></thead>
            <tbody>{attendance.rows.map(row => <tr key={row.employee_id} className="border-t">
              <td className="p-3"><b>{row.employee_name}</b><br/><small className="text-slate-500">{row.employee_number}</small></td>
              <td className="p-3">{fmtDays(row.working_days)}</td>
              <td className="p-3">{Number(row.paid_leave_days) ? fmtDays(row.paid_leave_days) : "—"}</td>
              <td className={`p-3 ${Number(row.unpaid_leave_days) ? "font-semibold text-red-700" : ""}`}>{Number(row.unpaid_leave_days) ? fmtDays(row.unpaid_leave_days) : "—"}</td>
              <td className="p-3 font-semibold">{fmtDays(row.expected_attendance)}</td>
            </tr>)}</tbody>
          </table></div>
        </>}
      </div>}

      {tab === "Balances" && <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h3 className="font-bold">Leave balances {year}</h3><p className="mt-1 text-sm text-slate-500">Approved days used, pending requests, and what is left of each annual quota.</p></div>
          <select value={year} onChange={event => setYear(Number(event.target.value))} className="rounded-lg border px-3 py-2 text-sm">{[today.getFullYear() - 1, today.getFullYear(), today.getFullYear() + 1].map(value => <option key={value} value={value}>{value}</option>)}</select>
        </div>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">Employee</th><th className="p-3">Leave</th><th className="p-3">Quota</th><th className="p-3">Used</th><th className="p-3">Pending</th><th className="p-3">Left</th></tr></thead>
          <tbody>{balances.map(item => <tr key={`${item.employee_id}-${item.leave_type_code}`} className="border-t">
            <td className="p-3 font-semibold">{item.employee_name}</td>
            <td className="p-3">{item.leave_type_code}{!item.is_paid && <span className="ml-2 text-xs text-slate-500">unpaid</span>}</td>
            <td className="p-3">{item.quota ? fmtDays(item.quota) : "No quota"}</td>
            <td className="p-3">{fmtDays(item.approved)}</td>
            <td className="p-3">{fmtDays(item.pending)}</td>
            <td className={`p-3 font-semibold ${item.remaining !== null && Number(item.remaining) <= 0 ? "text-red-700" : ""}`}>{item.remaining !== null ? fmtDays(item.remaining) : "—"}</td>
          </tr>)}</tbody>
        </table></div>
      </div>}

      {tab === "Setup" && <SetupPanel companyId={company.id} types={types} holidays={holidays} year={year} setYear={setYear}
        onTypesChanged={loadTypes} onHolidaysChanged={loadHolidays} onError={setMessage} onInfo={setMessage} />}
    </div>
  </article>;
}

function NewRequestForm({ companyId, employees, types, onCreated, onError }: {
  companyId: string; employees: Employee[]; types: LeaveType[]; onCreated: () => Promise<void>; onError: (message: string) => void;
}) {
  const [form, setForm] = useState({ employeeId: "", leaveTypeId: "", startDate: "", endDate: "", halfDay: false, reason: "", requestedBy: "" });
  const [saving, setSaving] = useState(false);
  const [balance, setBalance] = useState<string | null>(null);

  useEffect(() => {
    setBalance(null);
    if (!form.employeeId || !form.leaveTypeId) return;
    void (async () => {
      const result = await call<Balance[]>(`/api/v1/leave/balances?organization_id=${companyId}&year=${new Date().getFullYear()}`);
      if (!result.ok) return;
      const type = types.find(item => item.id === form.leaveTypeId);
      const row = result.data.find(item => item.employee_id === form.employeeId && item.leave_type_code === type?.code);
      setBalance(row ? (row.remaining !== null ? `${fmtDays(row.remaining)} day(s) left this year` : "No quota for this leave type") : null);
    })();
  }, [form.employeeId, form.leaveTypeId]);

  async function submit() {
    if (!form.employeeId || !form.leaveTypeId || !form.startDate) { onError("Choose an employee, a leave type and a start date."); return; }
    const end = form.halfDay ? form.startDate : (form.endDate || form.startDate);
    setSaving(true);
    const result = await call<LeaveRequest>("/api/v1/leave/requests", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organization_id: companyId, employee_id: form.employeeId, leave_type_id: form.leaveTypeId,
        start_date: form.startDate, end_date: end, half_day: form.halfDay,
        reason: form.reason.trim() || null, requested_by: form.requestedBy.trim() || null,
      }),
    });
    setSaving(false);
    if (!result.ok) { onError(result.error); return; }
    setForm({ employeeId: "", leaveTypeId: "", startDate: "", endDate: "", halfDay: false, reason: "", requestedBy: "" });
    await onCreated();
  }

  return <div className="grid max-w-3xl gap-4 md:grid-cols-2">
    <label className="block text-sm font-semibold text-slate-700">Employee
      <select value={form.employeeId} onChange={event => setForm({ ...form, employeeId: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2.5">
        <option value="">Select employee</option>{employees.map(item => <option key={item.id} value={item.id}>{item.first_name} {item.last_name} · {item.employee_number}</option>)}
      </select>
    </label>
    <label className="block text-sm font-semibold text-slate-700">Leave type
      <select value={form.leaveTypeId} onChange={event => setForm({ ...form, leaveTypeId: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2.5">
        <option value="">Select leave type</option>{types.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name}{item.is_paid ? "" : " (unpaid)"}</option>)}
      </select>
      {balance && <span className="mt-1 block text-xs font-normal text-slate-500">{balance}</span>}
    </label>
    <label className="block text-sm font-semibold text-slate-700">From
      <input type="date" value={form.startDate} onChange={event => setForm({ ...form, startDate: event.target.value, endDate: form.halfDay ? event.target.value : form.endDate })} className="mt-1 w-full rounded-lg border px-3 py-2.5" />
    </label>
    <label className="block text-sm font-semibold text-slate-700">To
      <input type="date" disabled={form.halfDay} value={form.halfDay ? form.startDate : form.endDate} min={form.startDate} onChange={event => setForm({ ...form, endDate: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2.5 disabled:bg-slate-100" />
    </label>
    <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 md:col-span-2"><input type="checkbox" checked={form.halfDay} onChange={event => setForm({ ...form, halfDay: event.target.checked, endDate: event.target.checked ? form.startDate : form.endDate })} />Half day (counts as 0.5 day)</label>
    <label className="block text-sm font-semibold text-slate-700">Reason (optional)
      <textarea value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} rows={3} maxLength={500} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" />
    </label>
    <label className="block text-sm font-semibold text-slate-700">Requested by (optional)
      <input value={form.requestedBy} onChange={event => setForm({ ...form, requestedBy: event.target.value })} className="mt-1 w-full rounded-lg border px-3 py-2.5" />
    </label>
    <div className="flex justify-end md:col-span-2">
      <button disabled={saving} onClick={() => void submit()} className="rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">{saving ? "Submitting…" : "Submit request"}</button>
    </div>
  </div>;
}

function SetupPanel({ companyId, types, holidays, year, setYear, onTypesChanged, onHolidaysChanged, onError, onInfo }: {
  companyId: string; types: LeaveType[]; holidays: Holiday[]; year: number; setYear: (value: number) => void;
  onTypesChanged: () => Promise<void>; onHolidaysChanged: () => Promise<void>; onError: (message: string) => void; onInfo: (message: string) => void;
}) {
  const [newType, setNewType] = useState({ code: "", name: "", isPaid: true, quota: "0" });
  const [newHoliday, setNewHoliday] = useState({ date: "", name: "" });

  async function addType() {
    if (!newType.code.trim() || !newType.name.trim()) { onError("Enter a code and a name for the leave type."); return; }
    const result = await call("/api/v1/leave/types", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organization_id: companyId, code: newType.code.trim(), name: newType.name.trim(), is_paid: newType.isPaid, annual_quota: newType.quota || "0" }),
    });
    if (!result.ok) { onError(result.error); return; }
    setNewType({ code: "", name: "", isPaid: true, quota: "0" });
    onInfo("Leave type added.");
    await onTypesChanged();
  }

  async function updateType(item: LeaveType, patch: Record<string, unknown>) {
    const result = await call(`/api/v1/leave/types/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    if (!result.ok) { onError(result.error); return; }
    await onTypesChanged();
  }

  async function addHoliday() {
    if (!newHoliday.date || !newHoliday.name.trim()) { onError("Enter a date and a name for the holiday."); return; }
    const result = await call("/api/v1/leave/holidays", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organization_id: companyId, holiday_date: newHoliday.date, name: newHoliday.name.trim() }),
    });
    if (!result.ok) { onError(result.error); return; }
    setNewHoliday({ date: "", name: "" });
    onInfo("Holiday added.");
    await onHolidaysChanged();
  }

  async function removeHoliday(item: Holiday) {
    const result = await call<null>(`/api/v1/leave/holidays/${item.id}`, { method: "DELETE" });
    if (!result.ok) { onError(result.error); return; }
    await onHolidaysChanged();
  }

  return <div className="grid gap-6 lg:grid-cols-2">
    <section className="space-y-3">
      <h3 className="font-bold">Leave types</h3>
      <p className="text-sm text-slate-500">Paid types count as payable days. Unpaid types are deducted as LOP. A quota of 0 means no annual limit.</p>
      <div className="space-y-2">{types.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
        <div><b>{item.code}</b> · {item.name} <span className="text-slate-500">{item.is_paid ? "paid" : "unpaid"} · quota {fmtDays(item.annual_quota)}{item.is_active ? "" : " · inactive"}</span></div>
        <div className="flex gap-2">
          <button onClick={() => { const next = window.prompt(`Annual quota for ${item.code} (days, 0 = no limit)`, item.annual_quota); if (next !== null && next.trim() !== "") void updateType(item, { annual_quota: next.trim() }); }} className="rounded-lg border px-2.5 py-1 text-xs font-semibold">Quota</button>
          <button onClick={() => void updateType(item, { is_active: !item.is_active })} className="rounded-lg border px-2.5 py-1 text-xs font-semibold">{item.is_active ? "Deactivate" : "Activate"}</button>
        </div>
      </div>)}</div>
      <div className="grid gap-2 rounded-lg border border-dashed p-3 sm:grid-cols-2">
        <input placeholder="Code (e.g. MAT)" value={newType.code} onChange={event => setNewType({ ...newType, code: event.target.value })} className="rounded-lg border px-3 py-2 text-sm" />
        <input placeholder="Name" value={newType.name} onChange={event => setNewType({ ...newType, name: event.target.value })} className="rounded-lg border px-3 py-2 text-sm" />
        <input type="number" min="0" step="0.5" placeholder="Annual quota (days)" value={newType.quota} onChange={event => setNewType({ ...newType, quota: event.target.value })} className="rounded-lg border px-3 py-2 text-sm" />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={newType.isPaid} onChange={event => setNewType({ ...newType, isPaid: event.target.checked })} />Paid leave</label>
        <button onClick={() => void addType()} className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white sm:col-span-2">Add leave type</button>
      </div>
    </section>
    <section className="space-y-3">
      <div className="flex items-center justify-between"><h3 className="font-bold">Holiday calendar</h3>
        <select value={year} onChange={event => setYear(Number(event.target.value))} className="rounded-lg border px-3 py-1.5 text-sm">{[year - 1, year, year + 1].map(value => <option key={value} value={value}>{value}</option>)}</select>
      </div>
      <p className="text-sm text-slate-500">Holidays are not counted as leave days.</p>
      <div className="max-h-72 space-y-2 overflow-y-auto">{holidays.length ? holidays.map(item => <div key={item.id} className="flex items-center justify-between rounded-lg border p-3 text-sm"><span><b>{item.holiday_date}</b> · {item.name}</span><button onClick={() => void removeHoliday(item)} className="text-xs font-semibold text-red-600">Remove</button></div>) : <p className="text-sm text-slate-500">No holidays for {year}.</p>}</div>
      <div className="grid gap-2 rounded-lg border border-dashed p-3 sm:grid-cols-2">
        <input type="date" value={newHoliday.date} onChange={event => setNewHoliday({ ...newHoliday, date: event.target.value })} className="rounded-lg border px-3 py-2 text-sm" />
        <input placeholder="Holiday name" value={newHoliday.name} onChange={event => setNewHoliday({ ...newHoliday, name: event.target.value })} className="rounded-lg border px-3 py-2 text-sm" />
        <button onClick={() => void addHoliday()} className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white sm:col-span-2">Add holiday</button>
      </div>
    </section>
  </div>;
}
