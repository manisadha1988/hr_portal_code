import { KeyboardEvent, useEffect, useState } from "react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { call } from "./apiClient";

type Kind = "branch" | "department" | "designation" | "work_location";
interface SetupItem { id: string; name: string; is_active: boolean; in_use: number }
type SetupData = Record<Kind, SetupItem[]>;

const CARDS: Array<{ kind: Kind; title: string; help: string; placeholder: string }> = [
  { kind: "branch", title: "Branches", help: "Offices or sites where employees are based.", placeholder: "e.g. Bengaluru HQ" },
  { kind: "department", title: "Departments", help: "Functions such as Engineering or Finance.", placeholder: "e.g. Engineering" },
  { kind: "designation", title: "Designations", help: "Job titles used in offer letters and payslips.", placeholder: "e.g. Software Engineer" },
  { kind: "work_location", title: "Work locations", help: "Cities or places where work is done.", placeholder: "e.g. Chennai" },
];

export function EmployeeSetup({ company, onChanged, onMessage }: {
  company: { id: string; name: string };
  onChanged: () => Promise<void> | void;
  onMessage: (text: string) => void;
}) {
  const [data, setData] = useState<SetupData | null>(null);

  async function load() {
    const result = await call<SetupData>(`/api/v1/employee-setup?organization_id=${company.id}`);
    if (result.ok) setData(result.data);
    else onMessage(result.error);
  }

  useEffect(() => { void load(); }, [company.id]);

  async function changed(message?: string) {
    await load();
    await onChanged();
    if (message) onMessage(message);
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-slate-700">
        <p className="font-semibold">Setup for {company.name}</p>
        <p className="mt-1 text-xs text-slate-600">
          Employee profiles and bulk imports can only use these values. Renaming an entry updates every employee who uses it.
          An entry that is in use cannot be deleted; deactivate it to hide it from new profiles.
        </p>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {CARDS.map(card => (
          <SetupCard
            key={card.kind}
            kind={card.kind}
            title={card.title}
            help={card.help}
            placeholder={card.placeholder}
            items={data?.[card.kind] ?? []}
            loading={!data}
            organizationId={company.id}
            onChanged={changed}
            onMessage={onMessage}
          />
        ))}
      </div>
    </div>
  );
}

function SetupCard({ kind, title, help, placeholder, items, loading, organizationId, onChanged, onMessage }: {
  kind: Kind;
  title: string;
  help: string;
  placeholder: string;
  items: SetupItem[];
  loading: boolean;
  organizationId: string;
  onChanged: (message?: string) => Promise<void>;
  onMessage: (text: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showInactive, setShowInactive] = useState(false);

  const visible = items.filter(item => showInactive || item.is_active);
  const activeCount = items.filter(item => item.is_active).length;

  async function add() {
    const name = draft.trim();
    if (!name) return;
    setBusy(true);
    setError("");
    const result = await call(`/api/v1/employee-setup`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organization_id: organizationId, kind, name }),
    });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setDraft("");
    await onChanged(`${title.slice(0, -1)} "${name}" added.`);
  }

  async function rename(item: SetupItem) {
    const name = editName.trim();
    if (!name || name === item.name) { setEditingId(null); return; }
    setBusy(true);
    setError("");
    const result = await call(`/api/v1/employee-setup/${item.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
    });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setEditingId(null);
    await onChanged(item.in_use ? `Renamed to "${name}". ${item.in_use} employee${item.in_use === 1 ? "" : "s"} updated.` : `Renamed to "${name}".`);
  }

  async function toggle(item: SetupItem) {
    setBusy(true);
    setError("");
    const result = await call(`/api/v1/employee-setup/${item.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ is_active: !item.is_active }),
    });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    await onChanged(item.is_active ? `"${item.name}" hidden from new profiles.` : `"${item.name}" is available again.`);
  }

  async function remove(item: SetupItem) {
    setBusy(true);
    setError("");
    const result = await call(`/api/v1/employee-setup/${item.id}`, { method: "DELETE" });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    await onChanged(`"${item.name}" deleted.`);
  }

  function onDraftKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") { event.preventDefault(); void add(); }
  }

  return (
    <article className="flex flex-col rounded-xl border border-slate-200 bg-white">
      <div className="flex items-start justify-between border-b border-slate-100 p-5">
        <div>
          <h2 className="font-bold">{title}</h2>
          <p className="mt-1 text-xs text-slate-500">{help}</p>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{activeCount} active</span>
      </div>

      <div className="flex gap-2 border-b border-slate-100 p-4">
        <input
          value={draft}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={onDraftKey}
          maxLength={100}
          placeholder={placeholder}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-600"
        />
        <button type="button" disabled={busy || !draft.trim()} onClick={add} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40">
          <Plus size={15} />Add
        </button>
      </div>

      {error && <p className="border-b border-red-100 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700">{error}</p>}

      <div className="flex-1">
        {loading ? (
          <p className="p-5 text-sm text-slate-500">Loading…</p>
        ) : visible.length ? (
          <ul className="divide-y divide-slate-100">
            {visible.map(item => (
              <li key={item.id} className={`flex items-center gap-3 px-4 py-2.5 text-sm ${item.is_active ? "" : "bg-slate-50 text-slate-400"}`}>
                {editingId === item.id ? (
                  <>
                    <input
                      autoFocus
                      value={editName}
                      maxLength={100}
                      onChange={event => setEditName(event.target.value)}
                      onKeyDown={event => { if (event.key === "Enter") void rename(item); if (event.key === "Escape") setEditingId(null); }}
                      className="min-w-0 flex-1 rounded-md border border-brand-600 px-2 py-1 text-sm outline-none"
                    />
                    <button type="button" aria-label="Save name" onClick={() => rename(item)} disabled={busy} className="rounded p-1 text-green-700 hover:bg-green-50"><Check size={16} /></button>
                    <button type="button" aria-label="Cancel" onClick={() => setEditingId(null)} className="rounded p-1 text-slate-500 hover:bg-slate-100"><X size={16} /></button>
                  </>
                ) : (
                  <>
                    <span className={`min-w-0 flex-1 truncate font-medium ${item.is_active ? "text-slate-900" : ""}`}>{item.name}</span>
                    <span className="shrink-0 text-xs text-slate-500">{item.in_use ? `${item.in_use} in use` : "Not used"}</span>
                    {!item.is_active && <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600">Hidden</span>}
                    <button type="button" aria-label="Rename" onClick={() => { setEditingId(item.id); setEditName(item.name); }} className="rounded p-1 text-slate-500 hover:bg-slate-100"><Pencil size={15} /></button>
                    <button type="button" onClick={() => toggle(item)} disabled={busy} className="shrink-0 text-xs font-semibold text-brand-700 disabled:opacity-40">{item.is_active ? "Hide" : "Show"}</button>
                    <button
                      type="button"
                      aria-label="Delete"
                      title={item.in_use ? "In use. Hide it instead." : "Delete"}
                      onClick={() => remove(item)}
                      disabled={busy || item.in_use > 0}
                      className="rounded p-1 text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
                    ><Trash2 size={15} /></button>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-5 text-sm text-slate-500">Nothing here yet. Add the first {title.toLowerCase()} above.</p>
        )}
      </div>

      {items.some(item => !item.is_active) && (
        <button type="button" onClick={() => setShowInactive(value => !value)} className="border-t border-slate-100 px-4 py-2 text-left text-xs font-semibold text-slate-500 hover:text-slate-700">
          {showInactive ? "Hide hidden entries" : `Show ${items.filter(item => !item.is_active).length} hidden`}
        </button>
      )}
    </article>
  );
}
