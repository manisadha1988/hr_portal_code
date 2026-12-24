import { useEffect, useState } from "react";
import { call } from "./apiClient";

export type CtcBreakdownData = Record<string, string>;

const money = (value: string | undefined) => (value === undefined || value === "" ? "—" : `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

/** Live split of a monthly CTC under the company's rates. Re-runs (debounced) as the CTC or PF/ESI choice changes. */
export function useCtcPreview(organizationId: string | null, monthlyCtc: string, pfApplicable: boolean, esiApplicable: boolean) {
  const [state, setState] = useState<{ data: CtcBreakdownData | null; error: string; loading: boolean }>({ data: null, error: "", loading: false });

  useEffect(() => {
    const value = Number(monthlyCtc);
    if (!organizationId || !monthlyCtc.trim() || !(value > 0)) {
      setState({ data: null, error: "", loading: false });
      return;
    }
    setState(current => ({ ...current, loading: true }));
    const timer = window.setTimeout(async () => {
      const result = await call<CtcBreakdownData>("/api/v1/payroll/compensation/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organization_id: organizationId, monthly_ctc: value, pf_applicable: pfApplicable, esi_applicable: esiApplicable }),
      });
      setState(result.ok ? { data: result.data, error: "", loading: false } : { data: null, error: result.error, loading: false });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [organizationId, monthlyCtc, pfApplicable, esiApplicable]);

  return state;
}

/** The components of a CTC, as HR reads them on a salary slip. */
export function CtcBreakdown({ data, currencyNote = true }: { data: CtcBreakdownData; currencyNote?: boolean }) {
  const rows: Array<[string, string | undefined, boolean?]> = [
    ["Monthly CTC", data.monthly_ctc],
    ["Monthly gross (CTC less employer contributions)", data.gross],
    ["Basic", data.basic],
    ["HRA", data.hra],
    ["Special allowance", data.special_allowance],
    ["Employee PF", data.employee_pf],
    ["Employee ESI", data.employee_esi],
    ["Employer PF, EPS and EDLI", (Number(data.employer_epf ?? 0) + Number(data.employer_eps ?? 0) + Number(data.employer_edli ?? 0)).toFixed(2)],
    ["Employer ESI", data.employer_esi],
    ["Estimated take-home before TDS and deductions", data.estimated_net, true],
  ];
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <dl className="divide-y divide-slate-200 text-sm">
        {rows.map(([label, value, strong]) => (
          <div key={label} className="flex justify-between gap-4 py-1.5">
            <dt className={strong ? "font-semibold text-slate-800" : "text-slate-600"}>{label}</dt>
            <dd className={strong ? "font-bold text-slate-900" : "font-medium text-slate-900"}>{money(value)}</dd>
          </div>
        ))}
      </dl>
      {currencyNote && <p className="mt-3 text-xs text-slate-500">Basic is a share of gross, HRA a share of basic, and special allowance is the rest. Employee and employer contributions follow the company's PF and ESI rates.</p>}
    </div>
  );
}
