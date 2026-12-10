"use client";

import { useEffect, useState } from "react";
import { Input, MultiCombobox, Select } from "@/components/ui/form";
import { api, ApiError } from "@/lib/api";
import { CUSTOMER_TYPES, type Country, type Customer } from "@/lib/masters";
import { ENGAGEMENT, opts, REPORT_PRIORITY, SUPPORT_TYPE } from "@/lib/support";

const NONE = "__none";

export type SaveHandle = { current: (() => Promise<Customer | null>) | null };

/**
 * The customer's details card. Read-only unless the page is in edit (or create) mode; then each value turns into a field where it is.
 * The page's Save button calls `saveRef.current()`, which validates, saves and returns the saved customer (or null when it could not).
 * With `cur` null the card is the empty form of a new customer.
 */
export default function CustomerOverview({ cur, countries, editing, saveRef, onConflict }: { cur: Customer | null; countries: Country[]; editing: boolean; saveRef: SaveHandle; onConflict: () => void }) {
  const [f, setF] = useState({ name: "", type: "", countryIds: [] as string[], engagement: "", supportType: "", reportPriority: "" });
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!editing) return;
    setErr(null);
    setF({ name: cur?.name ?? "", type: cur?.customer_type ?? "", countryIds: cur ? (cur.country_ids ?? (cur.country_id ? [cur.country_id] : [])) : [], engagement: cur?.engagement ?? "", supportType: cur?.support_type ?? "", reportPriority: cur?.report_priority ?? "" });
  }, [editing, cur]);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  useEffect(() => {
    saveRef.current = async () => {
      if (!f.name.trim()) { setErr("Enter the customer name"); return null; }
      setErr(null);
      const body = { name: f.name.trim(), country_ids: f.countryIds, customer_type: f.type || null, engagement: f.engagement || null, support_type: f.supportType || null, report_priority: f.reportPriority || null };
      try {
        return cur ? await api<Customer>(`/customers/${cur.id}`, { method: "PATCH", body: { ...body, version: cur.version } }) : await api<Customer>("/customers", { method: "POST", body });
      } catch (e) {
        if (e instanceof ApiError && e.status === 409 && (e.detail as { code?: string })?.code === "version_conflict") onConflict();
        else setErr(e instanceof Error ? e.message : "Could not save");
        return null;
      }
    };
    return () => { saveRef.current = null; };
  }, [f, cur, saveRef, onConflict]);

  const countriesText = cur?.countries?.length ? cur.countries.map((x) => `${x.flag} ${x.name}`).join(", ") : cur?.country ? `${cur.flag ?? ""} ${cur.country}` : null;
  const rows: [string, React.ReactNode, React.ReactNode][] = [
    ["Customer name", cur?.name, <Input key="n" autoFocus={!cur} aria-label="Customer name" autoComplete="off" placeholder="For example Tegra" value={f.name} onChange={(e) => set({ name: e.target.value })} />],
    ["Customer code", cur?.code, <span key="c" className="font-medium text-fg-muted" title="Set automatically; it cannot be changed">{cur?.code ?? "Given when you save"}</span>],
    ["Customer type", cur?.customer_type, <Select key="t" aria-label="Customer type" value={f.type || "__none"} onValueChange={(v) => set({ type: v === "__none" ? "" : v })} options={[{ value: "__none", label: "Not set" }, ...CUSTOMER_TYPES.map((t) => ({ value: t, label: t }))]} />],
    ["Countries", countriesText, <MultiCombobox key="co" values={f.countryIds} onValuesChange={(v) => set({ countryIds: v })} placeholder="Choose countries" searchPlaceholder="Search countries" options={countries.map((c) => ({ value: c.id, label: `${c.flag} ${c.name}` }))} />],
    ["Customer is in", cur?.engagement ? ENGAGEMENT[cur.engagement].label : null, <Select key="e" aria-label="Customer is in" value={f.engagement || NONE} onValueChange={(v) => set({ engagement: v === NONE ? "" : v })} options={[{ value: NONE, label: "Not tagged" }, ...opts(ENGAGEMENT)]} />],
    ["Support type", cur?.support_type ? SUPPORT_TYPE[cur.support_type] : null, <Select key="st" aria-label="Support type" value={f.supportType || NONE} onValueChange={(v) => set({ supportType: v === NONE ? "" : v })} options={[{ value: NONE, label: "Not set" }, ...opts(SUPPORT_TYPE)]} />],
    ["Report priority", cur?.report_priority ? REPORT_PRIORITY[cur.report_priority] : null, <Select key="rp" aria-label="Report priority" value={f.reportPriority || NONE} onValueChange={(v) => set({ reportPriority: v === NONE ? "" : v })} options={[{ value: NONE, label: "Not set" }, ...opts(REPORT_PRIORITY)]} />],
    ["Status", cur?.status ? cur.status.toLowerCase() : null, <span key="s" className="font-medium text-fg-muted">{cur?.status?.toLowerCase() ?? "active"}</span>],
  ];
  return (
    <div className="rounded-card border-[1.5px] border-card-edge bg-elevated p-6 shadow-raised">
      <dl className="grid gap-x-8 gap-y-4 text-small sm:grid-cols-2">
        {rows.map(([k, v, field]) => (
          <div key={k}><dt className="text-caption text-fg-muted">{k}{editing && k === "Customer name" && <span className="text-danger"> *</span>}</dt><dd className="mt-0.5 flex items-center gap-1.5 font-medium">
            {editing ? <div className="w-full">{field}</div> : (v || <span className="font-normal text-fg-subtle">Not set</span>)}
          </dd></div>
        ))}
      </dl>
      {err && <p role="alert" className="mt-4 text-small text-danger">{err}</p>}
    </div>
  );
}
