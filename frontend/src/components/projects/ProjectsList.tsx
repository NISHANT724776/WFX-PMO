"use client";

import { AlertTriangle, Bookmark, LayoutGrid, List, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Avatar, Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Combobox, Input, Select } from "@/components/ui/form";
import { PageContainer, Stagger, StaggerItem } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api, qs, type Page, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { STATUS_LABEL, STATUS_TONE, type OwnerOpt, type ProjectRow } from "@/lib/planning";

type Filters = { q: string; customer_id: string; owner_id: string; status: string; go_live_from: string; go_live_to: string; needs_review: boolean };
const NONE: Filters = { q: "", customer_id: "", owner_id: "", status: "", go_live_from: "", go_live_to: "", needs_review: false };
const store = (k: string, v?: string): string | null => { try { if (v === undefined) return window.localStorage.getItem(k); window.localStorage.setItem(k, v); } catch { /* a convenience only */ } return null; };

/** A project keeps one colour for good: it comes from the project's id, so it never changes between visits or screens. */
const HUES = ["#4f46e5", "#0891b2", "#059669", "#b45309", "#db2777", "#7c3aed", "#0d9488", "#2563eb", "#c2410c", "#4d7c0f", "#be123c", "#0369a1"];
export const projectColor = (id: string) => { let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; };

function DaysBadge({ p }: { p: ProjectRow }) {
  if (p.days_to_go_live === undefined || p.days_to_go_live === null) return null;
  const d = p.days_to_go_live;
  if (p.status === "CLOSED") return <Badge>closed</Badge>;
  if (d < 0) return <Badge tone="danger">{-d} day{d === -1 ? "" : "s"} past go-live</Badge>;
  if (d === 0) return <Badge tone="warning">Go-live today</Badge>;
  return <Badge tone={d <= 30 ? "warning" : "info"}>{d} day{d === 1 ? "" : "s"} to go-live</Badge>;
}
const Chips = ({ p }: { p: ProjectRow }) => <div className="flex flex-wrap gap-1">{p.product_chips.slice(0, 4).map((c) => <span key={c.id} title={c.name} className="rounded-full bg-surface-2 px-2 py-0.5 text-caption font-medium text-fg-muted">{c.code}</span>)}{p.product_chips.length > 4 && <span className="text-caption text-fg-subtle">+{p.product_chips.length - 4}</span>}</div>;

/** Projects as cards or a table, with filters, saved filters, a days-to-go-live badge, and the Data Fix list for people who maintain projects. */
export default function ProjectsList() {
  const { can, me } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const canCreate = can("projects:create");
  const isCustomer = me?.account_type === "customer";
  const [view, setView] = useState<"cards" | "table">("cards");
  const [f, setF] = useState<Filters>(NONE);
  const [qd, setQd] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<ProjectRow> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [customers, setCustomers] = useState<Row[]>([]);
  const [owners, setOwners] = useState<OwnerOpt[]>([]);
  const [saved, setSaved] = useState<{ name: string; f: Filters }[]>([]);
  const [fix, setFix] = useState<{ count: number; items: { id: string; code: string; name: string; notes: string }[] } | null>(null);
  const [fixOpen, setFixOpen] = useState(false);
  const size = 12;

  useEffect(() => { setView(store("wfx_projects_view") === "table" ? "table" : "cards"); try { setSaved(JSON.parse(store("wfx_projects_filters") ?? "[]")); } catch { setSaved([]); } }, []);
  useEffect(() => { const t = setTimeout(() => { setQd(f.q); setPage(1); }, 250); return () => clearTimeout(t); }, [f.q]);
  useEffect(() => {
    if (can("master:read")) api<Page<Row>>("/customers?size=200").then((r) => setCustomers(r.items)).catch(() => {});
    if (!isCustomer) api<{ items: OwnerOpt[] }>("/projects/owners").then((r) => setOwners(r.items)).catch(() => {});
  }, [can, isCustomer]);
  const loadFix = useCallback(() => { if (canCreate) api<typeof fix>("/projects/data-fix").then(setFix).catch(() => setFix(null)); }, [canCreate]);
  useEffect(() => { loadFix(); }, [loadFix]);

  const load = useCallback(async () => {
    try {
      setErr(null);
      setData(await api<Page<ProjectRow>>(`/projects${qs({ q: qd || undefined, customer_id: f.customer_id || undefined, owner_id: f.owner_id || undefined, status: f.status || undefined, go_live_from: f.go_live_from || undefined, go_live_to: f.go_live_to || undefined, needs_review: f.needs_review || undefined, sort: "go_live_date", dir: "asc", page, size })}`));
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load projects"); }
  }, [qd, f.customer_id, f.owner_id, f.status, f.go_live_from, f.go_live_to, f.needs_review, page]);
  useEffect(() => { void load(); }, [load]);

  const active = useMemo(() => Object.entries(f).filter(([k, v]) => k !== "q" && v).length + (f.q ? 1 : 0), [f]);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => { setF((x) => ({ ...x, [k]: v })); setPage(1); };
  const persist = (list: typeof saved) => { setSaved(list); store("wfx_projects_filters", JSON.stringify(list)); };
  const pages = data ? Math.max(1, Math.ceil(data.total / size)) : 1;

  return (
    <PageContainer title="Projects" description="Every implementation, with its customer, owner, products and dates." actions={canCreate && <Link href="/projects/new" className="inline-flex h-9 items-center gap-2 rounded-ctl bg-brand px-4 text-body font-medium text-brand-on shadow-soft hover:brightness-110 focus-visible:outline-none focus-visible:shadow-glow"><Plus className="size-4" aria-hidden="true" />New project</Link>}>
      {canCreate && fix && fix.count > 0 && (
        <div className="mb-4 rounded-card border border-warning-line bg-warning-soft p-3 text-small text-warning">
          <button type="button" aria-expanded={fixOpen} onClick={() => setFixOpen(!fixOpen)} className="flex w-full items-center gap-2 text-left font-semibold focus-visible:outline-none focus-visible:shadow-glow"><AlertTriangle className="size-4" aria-hidden="true" />{fix.count} older project{fix.count === 1 ? "" : "s"} need{fix.count === 1 ? "s" : ""} review (Data Fix)<span className="ml-auto text-caption font-normal">{fixOpen ? "Hide" : "Show"}</span></button>
          {fixOpen && <ul className="mt-2 divide-y divide-warning-line">{fix.items.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5"><span><b>{i.code}</b> {i.name}: {i.notes}</span><Link href={`/projects/${i.id}/edit`} className="font-semibold underline">Fix</Link></li>)}</ul>}
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-64"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" /><Input aria-label="Search projects" className="pl-9" placeholder="Search code or name" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
        {!isCustomer && customers.length > 0 && <div className="w-52"><Combobox value={f.customer_id} onValueChange={(v) => set("customer_id", v === f.customer_id ? "" : v)} placeholder="All customers" searchPlaceholder="Search customers" options={customers.map((c) => ({ value: c.id, label: String(c.name) }))} /></div>}
        {!isCustomer && owners.length > 0 && <div className="w-52"><Combobox value={f.owner_id} onValueChange={(v) => set("owner_id", v === f.owner_id ? "" : v)} placeholder="All owners" searchPlaceholder="Search people" options={owners.map((o) => ({ value: o.id, label: o.full_name }))} /></div>}
        <div className="w-40"><Select aria-label="Status" value={f.status || "ALL"} onValueChange={(v) => set("status", v === "ALL" ? "" : v)} options={[{ value: "ALL", label: "All statuses" }, ...(["DRAFT", "ACTIVE", "ON_HOLD", "CLOSED"] as const).map((s) => ({ value: s, label: STATUS_LABEL[s] }))]} /></div>
        <label className="flex items-center gap-1.5 text-small text-fg-muted">Go-live <Input type="date" aria-label="Go-live from" value={f.go_live_from} onChange={(e) => set("go_live_from", e.target.value)} className="w-36" /> to <Input type="date" aria-label="Go-live to" value={f.go_live_to} onChange={(e) => set("go_live_to", e.target.value)} className="w-36" /></label>
        {canCreate && <label className="flex items-center gap-1.5 text-small text-fg-muted"><input type="checkbox" checked={f.needs_review} onChange={(e) => set("needs_review", e.target.checked)} className="size-4 accent-[var(--brand)]" />Needs review</label>}
        {active > 0 && <Button variant="ghost" size="sm" onClick={() => { setF(NONE); setPage(1); }}><X className="size-4" aria-hidden="true" />Clear</Button>}
        <div className="ml-auto flex items-center gap-2">
          <div role="radiogroup" aria-label="View" className="inline-flex rounded-ctl border border-line bg-surface-2 p-0.5">
            {([["cards", LayoutGrid, "Cards"], ["table", List, "Table"]] as const).map(([k, Icon, l]) => <button key={k} type="button" role="radio" aria-checked={view === k} aria-label={l} onClick={() => { setView(k); store("wfx_projects_view", k); }} className={`grid size-8 place-items-center rounded-md focus-visible:outline-none focus-visible:shadow-glow ${view === k ? "bg-surface shadow-soft" : "text-fg-muted"}`}><Icon className="size-4" aria-hidden="true" /></button>)}
          </div>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-small">
        <Bookmark className="size-4 text-fg-subtle" aria-hidden="true" /><span className="text-fg-muted">Saved filters</span>
        {saved.map((s, i) => <span key={s.name} className="inline-flex items-center rounded-full border border-line bg-surface"><button type="button" onClick={() => { setF(s.f); setPage(1); }} className="rounded-full py-0.5 pl-3 pr-1.5 hover:text-brand-fg focus-visible:outline-none focus-visible:shadow-glow">{s.name}</button><button type="button" aria-label={`Delete saved filter ${s.name}`} onClick={() => persist(saved.filter((_, j) => j !== i))} className="mr-1 grid size-5 place-items-center rounded-full text-fg-subtle hover:text-danger focus-visible:outline-none focus-visible:shadow-glow"><X className="size-3" aria-hidden="true" /></button></span>)}
        {active > 0 && <Button variant="secondary" size="sm" onClick={() => { const name = window.prompt("Name this filter"); if (name?.trim()) { persist([...saved.filter((s) => s.name !== name.trim()), { name: name.trim(), f }]); toast.success("Filter saved on this device"); } }}>Save this filter</Button>}
        {saved.length === 0 && active === 0 && <span className="text-fg-subtle">None yet. Set some filters, then save them.</span>}
        <span className="ml-auto text-fg-muted" aria-live="polite">{data ? `${data.total} project${data.total === 1 ? "" : "s"}` : ""}</span>
      </div>

      {err ? <ErrorState description={err} onRetry={() => void load()} /> : !data ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-label="Loading projects">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-44" />)}</div>
      ) : data.items.length === 0 ? <EmptyState title={active ? "No projects match" : "No projects yet"} description={active ? "Try fewer filters." : canCreate ? "Create the first project." : "No project has been assigned to you yet."} actionLabel={canCreate && !active ? "New project" : undefined} onAction={() => router.push("/projects/new")} />
        : view === "cards" ? (
          <Stagger className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.items.map((p) => (
              <StaggerItem key={p.id}>
                <div style={{ borderColor: `color-mix(in srgb, ${projectColor(p.id)} 38%, var(--line))`, background: `linear-gradient(180deg, color-mix(in srgb, ${projectColor(p.id)} 9%, var(--surface)) 0%, var(--surface) 62%)` }} className="relative flex h-full flex-col gap-3 overflow-hidden rounded-card border bg-surface p-4 pt-5 shadow-card transition-[transform,box-shadow] duration-[var(--dur-base)] hover:-translate-y-0.5 hover:shadow-pop">
                  <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1.5" style={{ background: projectColor(p.id) }} />
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><Link href={`/projects/${p.id}`} className="block truncate text-body font-semibold text-fg hover:text-brand-fg focus-visible:outline-none focus-visible:underline">{p.name}</Link><div className="text-caption text-fg-muted"><b className="font-semibold" style={{ color: projectColor(p.id) }}>{p.code}</b> · {p.customer_name}</div></div>
                    <Badge tone={STATUS_TONE[p.status] ?? "neutral"}>{STATUS_LABEL[p.status] ?? p.status}</Badge>
                  </div>
                  <Chips p={p} />
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-small">
                    <span className="text-fg-muted tabular">{p.start_date ?? "?"} to {p.go_live_date ?? "?"}</span><DaysBadge p={p} />
                  </div>
                  <div className="flex items-center justify-between border-t border-line pt-2">
                    {p.owner_name ? <span className="flex items-center gap-2 text-small"><Avatar name={p.owner_name} size="sm" />{p.owner_name}</span> : <span className="text-small text-fg-subtle">{p.needs_review ? "No owner" : ""}</span>}
                    <span className="flex items-center gap-2">{p.needs_review && <Badge tone="warning" title={p.review_notes ?? undefined}>needs review</Badge>}{can("projects:write") && <Link href={`/projects/${p.id}/edit`} className="text-small font-medium text-brand-fg hover:underline">Edit</Link>}</span>
                  </div>
                </div>
              </StaggerItem>
            ))}
          </Stagger>
        ) : (
          <div className="overflow-x-auto rounded-card border border-line">
            <table className="w-full min-w-[56rem] text-small">
              <thead className="bg-surface-2"><tr>{["Code", "Name", "Customer", "Owner", "Products", "Start", "Go-live", "", "Status"].map((h, i) => <th key={i} scope="col" className="px-3 py-2 text-left font-semibold">{h}</th>)}</tr></thead>
              <tbody>{data.items.map((p) => (
                <tr key={p.id} className="border-t border-line hover:bg-surface-2">
                  <td className="px-3 py-2 font-medium"><Link href={`/projects/${p.id}`} className="text-brand-fg hover:underline">{p.code}</Link></td>
                  <td className="px-3 py-2">{p.name}{p.needs_review && <AlertTriangle className="ml-1.5 inline size-3.5 text-warning" aria-label="Needs review" />}</td>
                  <td className="px-3 py-2 text-fg-muted">{p.customer_name}</td>
                  <td className="px-3 py-2">{p.owner_name ? <span className="flex items-center gap-1.5"><Avatar name={p.owner_name} size="sm" />{p.owner_name}</span> : <span className="text-fg-subtle">None</span>}</td>
                  <td className="px-3 py-2"><Chips p={p} /></td>
                  <td className="px-3 py-2 tabular">{p.start_date ?? ""}</td><td className="px-3 py-2 tabular">{p.go_live_date ?? ""}</td>
                  <td className="px-3 py-2"><DaysBadge p={p} /></td>
                  <td className="px-3 py-2"><Badge tone={STATUS_TONE[p.status] ?? "neutral"}>{STATUS_LABEL[p.status] ?? p.status}</Badge></td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      {pages > 1 && <nav aria-label="Pages" className="mt-4 flex items-center justify-end gap-2 text-small"><Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="tabular">Page {page} of {pages}</span><Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button></nav>}
    </PageContainer>
  );
}
