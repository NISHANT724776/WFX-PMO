"use client";

import { AlertTriangle, Building2, LayoutGrid, List, Network, Plus, Search, Upload, UserRound, Users, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import SidedHierarchy from "@/components/hierarchy/SidedHierarchy";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { PageContainer, Stagger, StaggerItem } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { Customer } from "@/lib/masters";
import { projectColor } from "@/lib/project-color";
import { byRoleOrder, ENGAGEMENT, opts, REPORT_PRIORITY, SUPPORT_TYPE, type CustomerRow, type Role } from "@/lib/support";
import { AllocationImportDialog } from "./ImportDialogs";
import SupportTaskDialog from "./SupportTaskDialog";

const ALL = "__all";
type Persp = "customers" | "users";
type Disp = "cards" | "table";
type UserRow = { id: string; name: string; designation: string | null; customers: { id: string; name: string; code: string; roles: string[] }[]; byRole: Record<string, string[]> };

const PERSP = ["customers", "users"] as const;
const DISP = ["cards", "table"] as const;
function useStored<T extends string>(key: string, init: T, allowed: readonly T[]): [T, (v: T) => void] {
  const [v, setV] = useState<T>(init);
  useEffect(() => { try { const s = localStorage.getItem(key) as T | null; if (s && allowed.includes(s)) setV(s); } catch { /* convenience */ } }, [key, allowed]);
  return [v, (n: T) => { setV(n); try { localStorage.setItem(key, n); } catch { /* ignore */ } }];
}

/** The Customer Hub: who works on which customer. Seen by customer (the people on each) or by person (the customers each one is on), as cards or a table.
 *  Laid out like the Projects list. Each customer's hierarchy comes from the customer master. */
export default function CustomersHome() {
  const [persp, setPersp] = useStored<Persp>("wfx.customers.persp", "customers", PERSP);
  const [disp, setDisp] = useStored<Disp>("wfx.customers.disp", "cards", DISP);
  const [rows, setRows] = useState<CustomerRow[] | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [err, setErr] = useState(false);
  const [q, setQ] = useState("");
  const [eng, setEng] = useState(ALL);
  const [typ, setTyp] = useState(ALL);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [hier, setHier] = useState<{ id: string; name: string } | null>(null);
  const load = useCallback(() => {
    setErr(false);
    const p = new URLSearchParams();
    if (eng !== ALL) p.set("engagement", eng);
    if (typ !== ALL) p.set("support_type", typ);
    api<{ items: CustomerRow[]; roles: Role[]; can_edit: boolean }>(`/support/customers?${p}`).then((r) => { setRows(r.items); setRoles(byRoleOrder(r.roles ?? [])); setCanEdit(r.can_edit); }).catch(() => setErr(true));
  }, [eng, typ]);
  useEffect(() => { load(); }, [load]);

  const term = q.trim().toLowerCase();
  const customers = useMemo(() => (rows ?? []).filter((r) => !term || `${r.name} ${r.code} ${r.people.flatMap((p) => p.names).join(" ")}`.toLowerCase().includes(term)), [rows, term]);
  /** the same allocation turned round: each person and the customers they are on */
  const users = useMemo(() => {
    const m = new Map<string, UserRow>();
    (rows ?? []).forEach((c) => c.people.forEach((p) => p.users.forEach((u) => {
      const e = m.get(u.id) ?? { id: u.id, name: u.name, designation: u.designation, customers: [], byRole: {} };
      let cc = e.customers.find((x) => x.id === c.id);
      if (!cc) { cc = { id: c.id, name: c.name, code: c.code, roles: [] }; e.customers.push(cc); }
      cc.roles.push(p.role);
      (e.byRole[p.role_id] ??= []).push(c.name);
      m.set(u.id, e);
    })));
    return [...m.values()].filter((u) => !term || `${u.name} ${u.designation ?? ""} ${u.customers.map((c) => c.name).join(" ")}`.toLowerCase().includes(term))
      .sort((a, b) => b.customers.length - a.customers.length || a.name.localeCompare(b.name));
  }, [rows, term]);
  const count = (k: string) => customers.filter((r) => r.engagement === k).length;
  const filtered = !!q || eng !== ALL || typ !== ALL;

  return (
    <PageContainer title="Customer Hub" description="Who works on which customer: the people allocated to each customer, or the customers each person is on."
      breadcrumbs={[{ label: "Customer Hub" }]}
      actions={<>{canEdit && <Button variant="secondary" onClick={() => setImporting(true)}><Upload className="size-4" aria-hidden="true" />Import allocation</Button>}<Button onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden="true" />New support task</Button></>}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-72 shrink-0"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" /><Input aria-label="Search" className="pl-9" placeholder="Search customers or people" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="w-72 shrink-0"><Select aria-label="Implementation or support" value={eng} onValueChange={setEng} options={[{ value: ALL, label: "Implementation and support" }, ...opts(ENGAGEMENT)]} /></div>
        <div className="w-56 shrink-0"><Select aria-label="Support type" value={typ} onValueChange={setTyp} options={[{ value: ALL, label: "Every support type" }, ...opts(SUPPORT_TYPE)]} /></div>
        {filtered && <Button variant="ghost" size="sm" onClick={() => { setQ(""); setEng(ALL); setTyp(ALL); }}><X className="size-4" aria-hidden="true" />Clear</Button>}
        <div className="ml-auto flex items-center gap-2">
          <div role="radiogroup" aria-label="See by" className="inline-flex rounded-ctl border border-line bg-surface-2 p-0.5">
            {([["customers", Building2, "Customers"], ["users", UserRound, "Users"]] as const).map(([k, Icon, l]) => <button key={k} type="button" role="radio" aria-checked={persp === k} onClick={() => setPersp(k)} className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-small font-medium focus-visible:outline-none focus-visible:shadow-glow ${persp === k ? "bg-surface text-fg shadow-soft" : "text-fg-muted"}`}><Icon className="size-4" aria-hidden="true" />{l}</button>)}
          </div>
          <div role="radiogroup" aria-label="View" className="inline-flex rounded-ctl border border-line bg-surface-2 p-0.5">
            {([["cards", LayoutGrid, "Cards"], ["table", List, "Table"]] as const).map(([k, Icon, l]) => <button key={k} type="button" role="radio" aria-checked={disp === k} aria-label={l} title={l} onClick={() => setDisp(k)} className={`grid size-8 place-items-center rounded-md focus-visible:outline-none focus-visible:shadow-glow ${disp === k ? "bg-surface shadow-soft" : "text-fg-muted"}`}><Icon className="size-4" aria-hidden="true" /></button>)}
          </div>
        </div>
      </div>
      {rows && <div className="mb-3 flex justify-end text-small text-fg-muted" aria-live="polite">{persp === "users" ? `${users.length} ${users.length === 1 ? "person" : "people"} on ${customers.length} customer${customers.length === 1 ? "" : "s"}` : `${customers.length} customer${customers.length === 1 ? "" : "s"} · ${count("support")} in support · ${count("implementation")} in implementation`}</div>}

      {err ? <ErrorState onRetry={load} /> : !rows ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-label="Loading">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-52" />)}</div>
        : persp === "customers" ? (
          customers.length === 0 ? <EmptyState title="No customers match" description="Change the filters, or add customers under Masters › Customers." />
            : disp === "cards" ? <Stagger className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{customers.map((r) => <StaggerItem key={r.id}><CustomerCard r={r} roles={roles} onHierarchy={() => setHier(r)} /></StaggerItem>)}</Stagger>
              : <CustomersTable rows={customers} roles={roles} onHierarchy={setHier} />
        ) : (
          users.length === 0 ? <EmptyState title="Nobody allocated yet" description="Import the allocation sheet, or allocate people on each customer's page." />
            : disp === "cards" ? <Stagger className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{users.map((u) => <StaggerItem key={u.id}><UserCard u={u} /></StaggerItem>)}</Stagger>
              : <UsersTable rows={users} />
        )}
      {hier && <HierarchyDialog customer={hier} onClose={() => setHier(null)} />}
      {importing && <AllocationImportDialog onClose={() => setImporting(false)} onDone={() => { setImporting(false); load(); }} />}
      {adding && <SupportTaskDialog task={null} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
    </PageContainer>
  );
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const holders = (r: CustomerRow, roleId: string) => r.people.find((p) => p.role_id === roleId)?.names ?? [];
const tint = (hue: string) => ({ borderColor: `color-mix(in srgb, ${hue} 38%, var(--line))`, background: `linear-gradient(180deg, color-mix(in srgb, ${hue} 9%, var(--surface)) 0%, var(--surface) 62%)` });
const CARD = "relative flex h-full flex-col gap-3 overflow-hidden rounded-card border bg-surface p-4 pt-5 shadow-card transition-[transform,box-shadow] duration-[var(--dur-base)] hover:-translate-y-0.5 hover:shadow-pop";

function HierButton({ onClick, name }: { onClick: () => void; name: string }) {
  return <Button variant="secondary" size="sm" onClick={onClick} aria-label={`Hierarchy of ${name}`} title="Build or view the customer's hierarchy"><Network className="size-4" aria-hidden="true" />Hierarchy</Button>;
}

/** A customer at a glance, laid out like a project card: what it is, how many people are on it and who holds each role. */
function CustomerCard({ r, roles, onHierarchy }: { r: CustomerRow; roles: Role[]; onHierarchy: () => void }) {
  const filled = roles.filter((x) => holders(r, x.id).length);
  const hue = projectColor(r.id);
  return (
    <div style={tint(hue)} className={CARD}>
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1.5" style={{ background: hue }} />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><div className="truncate text-body font-semibold text-fg" title={r.name}>{r.name}</div><div className="text-caption text-fg-muted"><b className="font-semibold" style={{ color: hue }}>{r.code}</b></div></div>
        {r.engagement ? <Badge tone={ENGAGEMENT[r.engagement].tone}>{ENGAGEMENT[r.engagement].label}</Badge> : <Badge>Not tagged</Badge>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-small">
        {r.support_type && <Badge>{SUPPORT_TYPE[r.support_type]} support</Badge>}
        {r.report_priority && <Badge tone="neutral">Reports: {REPORT_PRIORITY[r.report_priority]}</Badge>}
        <span className="ml-auto inline-flex items-center gap-1 text-fg-muted"><Users className="size-3.5" aria-hidden="true" /><b className="text-fg">{r.user_count}</b> {r.user_count === 1 ? "person" : "people"}</span>
      </div>
      <dl className="flex-1 space-y-1 text-small">
        {filled.length ? filled.map((x) => { const n = holders(r, x.id); return <div key={x.id} className="flex gap-2"><dt className="w-40 shrink-0 truncate text-fg-muted">{x.name}</dt><dd className="min-w-0 truncate font-medium" title={n.join(", ")}>{n.join(", ")}</dd></div>; })
          : <div className="text-fg-subtle">Nobody allocated yet</div>}
      </dl>
      <div className="flex items-center justify-between gap-2 border-t border-line pt-2 text-small text-fg-muted">
        <span className="flex items-center gap-3">{r.open_tasks > 0 ? <span className="tabular"><b className="text-fg">{r.open_tasks}</b> open task{r.open_tasks === 1 ? "" : "s"}</span> : <span className="text-fg-subtle">No open tasks</span>}
          {r.overdue_tasks > 0 && <span className="inline-flex items-center gap-1 font-semibold text-danger"><AlertTriangle className="size-3.5" aria-hidden="true" />{r.overdue_tasks} late</span>}</span>
        <HierButton onClick={onHierarchy} name={r.name} />
      </div>
    </div>
  );
}

const TH = "whitespace-nowrap px-3 py-2 text-left font-semibold";
const TD = "px-3 py-2 align-top";

/** A table column: its heading, its cell, and the text its floating filter matches (left out: the column has no filter). */
type Col<T> = { key: string; head: string; cell: (r: T) => React.ReactNode; text?: (r: T) => string; right?: boolean; sticky?: boolean };

/** A table with a filter under every column heading: type in any of them and only matching rows stay (all filters together). */
function FilterTable<T extends { id: string }>({ rows, cols, label }: { rows: T[]; cols: Col<T>[]; label: string }) {
  const [f, setF] = useState<Record<string, string>>({});
  const active = Object.entries(f).filter(([, v]) => v.trim());
  const shown = active.length ? rows.filter((r) => active.every(([k, v]) => { const c = cols.find((x) => x.key === k); return !c?.text || c.text(r).toLowerCase().includes(v.trim().toLowerCase()); })) : rows;
  return (
    <div className="space-y-2">
      {active.length > 0 && <div className="flex items-center justify-end gap-2 text-small text-fg-muted" aria-live="polite">{shown.length} of {rows.length} shown<Button variant="ghost" size="sm" onClick={() => setF({})}><X className="size-4" aria-hidden="true" />Clear column filters</Button></div>}
      <div className="max-h-[70vh] overflow-auto rounded-card border border-line">
        <table className="w-full min-w-max text-small" aria-label={label}>
          <thead className="sticky top-0 z-[3] bg-surface-2">
            <tr>{cols.map((c) => <th scope="col" key={c.key} className={cn(TH, c.right && "text-right", c.sticky && "sticky left-0 z-[4] bg-surface-2")}>{c.head}</th>)}</tr>
            <tr className="border-t border-line">{cols.map((c) => (
              <th key={c.key} className={cn("px-2 pb-2 pt-1 font-normal", c.sticky && "sticky left-0 z-[4] bg-surface-2")}>
                {c.text ? <input aria-label={`Filter ${c.head}`} placeholder="Filter…" value={f[c.key] ?? ""} onChange={(e) => setF((o) => ({ ...o, [c.key]: e.target.value }))}
                  className="h-7 w-full min-w-20 rounded-md border border-line bg-surface px-2 text-caption text-fg placeholder:text-fg-subtle focus:border-primary focus:outline-none" /> : null}
              </th>))}</tr>
          </thead>
          <tbody>{shown.length === 0 ? <tr><td colSpan={cols.length} className="px-3 py-8 text-center text-fg-muted">No rows match these filters.</td></tr> : shown.map((r) => (
            <tr key={r.id} className="group border-t border-line hover:bg-surface-2">
              {cols.map((c) => <td key={c.key} className={cn(TD, c.right && "text-right tabular", c.sticky && "sticky left-0 z-[1] bg-surface font-medium group-hover:bg-surface-2")}>{c.cell(r)}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

const dash = <span className="text-fg-subtle">–</span>;

/** Every customer with the allocation sheet's columns: Impl/Support, Support type, each role (Report priority after BI Consultant), and its hierarchy. */
function CustomersTable({ rows, roles, onHierarchy }: { rows: CustomerRow[]; roles: Role[]; onHierarchy: (c: { id: string; name: string }) => void }) {
  const roleCols: Col<CustomerRow>[] = roles.map((x) => ({ key: x.id, head: x.name, text: (r) => holders(r, x.id).join(" "), cell: (r) => holders(r, x.id).length ? holders(r, x.id).map((n) => <div key={n} className="whitespace-nowrap">{n}</div>) : dash }));
  const prio: Col<CustomerRow> = { key: "prio", head: "Report priority", text: (r) => (r.report_priority ? REPORT_PRIORITY[r.report_priority] : ""), cell: (r) => (r.report_priority ? REPORT_PRIORITY[r.report_priority] : dash) };
  const bi = roles.findIndex((r) => r.code === "bi_consultant");
  roleCols.splice(bi >= 0 ? bi + 1 : roleCols.length, 0, prio);
  const cols: Col<CustomerRow>[] = [
    { key: "name", head: "Customer", sticky: true, text: (r) => `${r.name} ${r.code}`, cell: (r) => <>{r.name}<div className="text-caption font-normal text-fg-muted">{r.code}</div></> },
    { key: "eng", head: "Impl/Support", text: (r) => (r.engagement ? ENGAGEMENT[r.engagement].label : ""), cell: (r) => (r.engagement ? <Badge tone={ENGAGEMENT[r.engagement].tone}>{ENGAGEMENT[r.engagement].label}</Badge> : dash) },
    { key: "type", head: "Support type", text: (r) => (r.support_type ? SUPPORT_TYPE[r.support_type] : ""), cell: (r) => (r.support_type ? SUPPORT_TYPE[r.support_type] : dash) },
    ...roleCols,
    { key: "people", head: "People", right: true, text: (r) => String(r.user_count), cell: (r) => <b>{r.user_count}</b> },
    { key: "hier", head: "Hierarchy", cell: (r) => <HierButton onClick={() => onHierarchy(r)} name={r.name} /> },
  ];
  return <FilterTable rows={rows} cols={cols} label="Customers" />;
}

/** A person at a glance: how many customers they are on, and their role on each. */
function UserCard({ u }: { u: UserRow }) {
  const hue = projectColor(u.id);
  return (
    <div style={tint(hue)} className={CARD}>
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1.5" style={{ background: hue }} />
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full text-small font-semibold text-white" style={{ background: hue }} aria-hidden="true">{initials(u.name)}</span>
        <div className="min-w-0 flex-1"><div className="truncate text-body font-semibold text-fg" title={u.name}>{u.name}</div><div className="truncate text-caption text-fg-muted">{u.designation ?? "–"}</div></div>
        <span className="shrink-0 text-right"><b className="block text-h4 tabular leading-none text-fg">{u.customers.length}</b><span className="text-caption text-fg-muted">customer{u.customers.length === 1 ? "" : "s"}</span></span>
      </div>
      <ul className="flex-1 space-y-1 border-t border-line pt-2 text-small">
        {u.customers.map((c) => <li key={c.id} className="flex gap-2"><span className="w-40 shrink-0 truncate font-medium" title={c.name}>{c.name}</span><span className="min-w-0 truncate text-fg-muted" title={c.roles.join(", ")}>{c.roles.join(", ")}</span></li>)}
      </ul>
    </div>
  );
}

/** User-wise: one row per person, their designation, then every customer they handle and their role on each. */
function UsersTable({ rows }: { rows: UserRow[] }) {
  const cols: Col<UserRow>[] = [
    { key: "name", head: "Person", sticky: true, text: (u) => u.name, cell: (u) => u.name },
    { key: "desig", head: "Designation", text: (u) => u.designation ?? "", cell: (u) => <span className="text-fg-muted">{u.designation ?? "–"}</span> },
    { key: "n", head: "Customers", right: true, text: (u) => String(u.customers.length), cell: (u) => <b>{u.customers.length}</b> },
    { key: "cust", head: "Customers handled", text: (u) => u.customers.map((c) => `${c.name} ${c.code}`).join(" "),
      cell: (u) => <ul className="space-y-0.5">{u.customers.map((c) => <li key={c.id} className="whitespace-nowrap"><span className="font-medium">{c.name}</span> <span className="text-caption text-fg-muted">{c.code}</span></li>)}</ul> },
    { key: "role", head: "Role on each", text: (u) => u.customers.flatMap((c) => c.roles).join(" "),
      cell: (u) => <ul className="space-y-0.5">{u.customers.map((c) => <li key={c.id} className="whitespace-nowrap text-fg-muted">{c.roles.join(", ")}</li>)}</ul> },
  ];
  return <FilterTable rows={rows} cols={cols} label="People and the customers they handle" />;
}

/** The customer's own hierarchy, built here on the same canvas as a project's: a Customer tab and a WFX tab. */
function HierarchyDialog({ customer, onClose }: { customer: { id: string; name: string }; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title={`${customer.name} · Hierarchy`} description="Build the customer's hierarchy: its own people on the Customer tab, the WFX people on the WFX tab. Changes save by themselves." className="max-w-[96vw]">
        <SidedHierarchy base={`/support/customers/${customer.id}`} label={`${customer.name} hierarchy`} />
      </DialogContent>
    </Dialog>
  );
}
