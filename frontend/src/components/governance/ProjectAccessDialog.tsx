"use client";

import { useEffect, useMemo, useState } from "react";
import { api, type Page, type Row } from "@/lib/api";
import { MultiCombobox } from "@/components/ui/form";
import { BodyPortal } from "@/components/ui/portal";

type Level = "full" | "view";
type Access = { projects: { id: string; access_level: Level }[]; customers: { id: string; access_level: Level }[] };

/** Which projects a user may open: customer by customer (every project, now and later) and project by project, each full or view-only. */
export default function ProjectAccessDialog({ user, canWrite, onClose }: { user: { id: string; full_name: string; role: { name: string }; account_type?: string }; canWrite: boolean; onClose: () => void }) {
  const [projects, setProjects] = useState<Row[]>([]);
  const [customers, setCustomers] = useState<Row[]>([]);
  const [pSel, setPSel] = useState<Map<string, Level>>(new Map());
  const [cSel, setCSel] = useState<Map<string, Level>>(new Map());
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const isCustomerUser = user.account_type === "customer";

  useEffect(() => {
    Promise.all([api<Page<Row>>("/projects?size=200"), api<Access>(`/users/${user.id}/access`), api<Page<Row>>("/customers?size=200").catch(() => ({ items: [] as Row[] }))])
      .then(([p, a, c]) => {
        setProjects(p.items); setCustomers(c.items);
        setPSel(new Map(a.projects.map((x) => [x.id, x.access_level])));
        setCSel(new Map(a.customers.map((x) => [x.id, x.access_level])));
        setReady(true);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, [user.id]);

  const shown = useMemo(() => projects.filter((p) => `${p.code} ${p.name}`.toLowerCase().includes(q.toLowerCase())), [projects, q]);
  const cname = (id: unknown) => String(customers.find((c) => c.id === id)?.name ?? "");
  const flip = (m: Map<string, Level>, set: (x: Map<string, Level>) => void, id: string) => { const n = new Map(m); if (n.has(id)) n.delete(id); else n.set(id, "full"); set(n); };
  const level = (m: Map<string, Level>, set: (x: Map<string, Level>) => void, id: string, l: Level) => { const n = new Map(m); n.set(id, l); set(n); };

  async function save() {
    setBusy(true); setErr(null);
    try {
      const ids = [...pSel.keys()];
      await api(`/users/${user.id}/project-access`, { method: "PUT", body: { project_ids: ids, view_only_ids: ids.filter((i) => pSel.get(i) === "view") } });
      if (!isCustomerUser) {
        const cids = [...cSel.keys()];
        await api(`/users/${user.id}/customer-access`, { method: "PUT", body: { customer_ids: cids, view_only_ids: cids.filter((i) => cSel.get(i) === "view") } });
      }
      onClose();
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save"); setBusy(false); }
  }

  const LevelPick = ({ m, set, id }: { m: Map<string, Level>; set: (x: Map<string, Level>) => void; id: string }) => (
    <select aria-label="Access level" disabled={!canWrite || !m.has(id)} value={m.get(id) ?? "full"} onChange={(e) => level(m, set, id, e.target.value as Level)} className="rounded-ctl border border-line-strong bg-surface px-1.5 py-0.5 text-xs disabled:opacity-40"><option value="full">Full</option><option value="view">View only</option></select>
  );

  return (
    <BodyPortal><div role="dialog" aria-modal="true" aria-label={`Access for ${user.full_name}`} className="fixed inset-0 z-[80] grid place-items-center bg-[var(--overlay)] p-4" onClick={onClose}>
      <div className="wfx-enter flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col rounded-xl bg-surface p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-sm font-semibold text-primary">Access for {user.full_name}</h3>
        <p className="mb-2 text-xs text-fg-muted">Permission set: {user.role.name}. It decides what the user can do; these grants decide where. Without a grant a non-Admin sees no project. &ldquo;View only&rdquo; lets them open it but not change it.</p>
        {err && <p role="alert" className="mb-2 text-xs text-danger">{err}</p>}
        <div className="min-h-[8rem] flex-1 overflow-y-auto pr-1">
          {!isCustomerUser && (
            <>
              <h4 className="mb-1 text-xs font-medium uppercase tracking-wider text-fg-subtle">Customers (all their projects, including future ones)</h4>
              <MultiCombobox values={[...cSel.keys()]} disabled={!canWrite} placeholder="Choose customers" searchPlaceholder="Search customers" options={customers.map((c) => ({ value: String(c.id), label: String(c.name) }))} onValuesChange={(ids: string[]) => { const n = new Map<string, Level>(); ids.forEach((id) => n.set(id, cSel.get(id) ?? "full")); setCSel(n); }} />
              <ul className="mb-3 mt-1.5 space-y-0.5">
                {customers.filter((c) => cSel.has(String(c.id))).map((c) => (
                  <li key={c.id} className="flex items-center gap-2 rounded-ctl px-2 py-1 text-sm hover:bg-surface-2"><label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2"><input type="checkbox" disabled={!canWrite} checked={cSel.has(c.id)} onChange={() => flip(cSel, setCSel, c.id)} /><span className="truncate font-medium text-fg">{String(c.name)}</span></label><LevelPick m={cSel} set={setCSel} id={c.id} /></li>
                ))}
                {ready && customers.length === 0 && <li className="px-2 text-xs text-fg-subtle">No customers.</li>}
              </ul>
            </>
          )}
          <h4 className="mb-1 text-xs font-medium uppercase tracking-wider text-fg-subtle">Single projects</h4>
          <MultiCombobox values={[...pSel.keys()]} disabled={!canWrite} placeholder="Choose projects" searchPlaceholder="Search projects" options={projects.map((p) => ({ value: String(p.id), label: `${p.code} ${p.name}` }))} onValuesChange={(ids: string[]) => { const n = new Map<string, Level>(); ids.forEach((id) => n.set(id, pSel.get(id) ?? "full")); setPSel(n); }} />
          <ul className="mt-1.5 space-y-0.5">
            {!ready && !err && <li className="py-4 text-center text-sm text-fg-subtle">Loading…</li>}
            {projects.filter((p) => pSel.has(String(p.id))).map((p) => {
              const viaCustomer = cSel.has(String(p.customer_id));
              return (
                <li key={p.id} className="flex items-center gap-2 rounded-ctl px-2 py-1 text-sm hover:bg-surface-2">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2"><input type="checkbox" disabled={!canWrite} checked={pSel.has(p.id)} onChange={() => flip(pSel, setPSel, p.id)} /><b className="font-medium text-fg">{String(p.code)}</b><span className="truncate text-fg-muted">{String(p.name)}</span></label>
                  {viaCustomer && !pSel.has(p.id) && <span className="text-[11px] text-fg-subtle" title={`Open through the customer ${cname(p.customer_id)}`}>via customer</span>}
                  <LevelPick m={pSel} set={setPSel} id={p.id} />
                </li>
              );
            })}
          </ul>
        </div>
        <div className="mt-3 flex items-center justify-between">
          <span className="text-xs text-fg-muted">{cSel.size} customer(s), {pSel.size} project(s)</span>
          <div className="flex gap-2"><button onClick={onClose} className="rounded-ctl px-3 py-1.5 text-sm text-fg-muted hover:bg-surface-2">{canWrite ? "Cancel" : "Close"}</button>{canWrite && <button disabled={busy || !ready} onClick={() => void save()} className="rounded-ctl bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">{busy ? "Saving…" : "Save access"}</button>}</div>
        </div>
      </div>
    </div></BodyPortal>
  );
}
