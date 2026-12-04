"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui";
import { api, qs } from "@/lib/api";
import { fmt } from "@/lib/plan";
import { cn } from "@/lib/cn";
import { useRouter } from "next/navigation";
import Workload from "@/components/project/Workload";
import type { WorkItem } from "@/lib/plan";
import { HealthPill, LIGHT, type Insight, type Portfolio } from "./parts";
import PortfolioGantt from "./PortfolioGantt";
import PortfolioKpis, { type Periods } from "./PortfolioKpis";
import PortfolioEffort from "./PortfolioEffort";
import KpiBoard from "./KpiBoard";

type P = Insight & { products?: { id: string; name: string }[]; people?: { id: string; name: string }[] };
type GroupBy = "customer" | "product" | "user";
// grouping levels, lowest first: 1 customer / project, 2 product, 3 user (the top-most)
const GROUPS: { key: GroupBy; label: string; level: number }[] = [{ key: "customer", label: "Customer / project", level: 1 }, { key: "product", label: "Product", level: 2 }, { key: "user", label: "User", level: 3 }];
const STATE = { done: { c: "#3e7a5c", l: "Done" }, in_progress: { c: "#2f5a7a", l: "In progress" }, overdue: { c: "#a8403c", l: "Overdue" }, upcoming: { c: "#cfd3da", l: "Not started" } } as Record<string, { c: string; l: string }>;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

/** A timeline that says something: start and go-live on the axis, each phase coloured by its state, milestones as diamonds, and where today sits. */
function Timeline({ p }: { p: P }) {
  const t = p.timeline;
  const a = Date.parse(t.start ?? ""), b = Date.parse(t.end ?? "");
  if (Number.isNaN(a) || Number.isNaN(b) || b <= a) return <p className="rounded-ctl bg-surface-2 px-3 py-2 text-xs text-fg-muted">No start or go-live date yet, so there is no timeline.</p>;
  const x = (d: string) => Math.min(100, Math.max(0, ((Date.parse(d) - a) / (b - a)) * 100));
  const now = x(p.as_of), inside = Date.parse(p.as_of) >= a && Date.parse(p.as_of) <= b;
  const elapsed = Math.round(now), left = days(p.as_of, t.end!);
  const done = t.phases.filter((f) => f.state === "done").length;
  return (
    <div>
      <div className="relative h-7" role="img" aria-label={`Timeline from ${fmt(t.start)} to ${fmt(t.end)}: ${done} of ${t.phases.length} phases done, ${elapsed}% of the time used`}>
        <div className="absolute inset-x-0 top-3 h-1.5 rounded-full bg-surface-2" />
        {t.phases.map((f, i) => <span key={i} title={`${f.label}: ${STATE[f.state]?.l ?? f.state}, ${f.pct}% · ${fmt(f.start)} → ${fmt(f.end)}`} className="absolute top-2.5 h-2.5 rounded-sm ring-1 ring-surface" style={{ left: `${x(f.start)}%`, width: `${Math.max(1.5, x(f.end) - x(f.start))}%`, background: STATE[f.state]?.c ?? "#cbd5e1" }} />)}
        {t.stars.slice(0, 10).map((s, i) => <span key={i} title={`Milestone: ${s.title} · ${fmt(s.date)}`} className="absolute top-1.5 size-2.5 rotate-45 border border-surface bg-[var(--accent)]" style={{ left: `calc(${x(s.date)}% - 5px)` }} />)}
        {inside && <span className="absolute -top-0.5 bottom-0 w-0.5 rounded bg-primary" style={{ left: `${now}%` }} title={`Today, ${fmt(p.as_of)}`}><span className="absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap text-[9px] font-semibold uppercase text-primary">Today</span></span>}
      </div>
      <div className="mt-0.5 flex justify-between text-[11px] text-fg-muted"><span>{fmt(t.start)}</span><span>{done}/{t.phases.length} phases done · {left >= 0 ? `${left} d to go-live` : `${-left} d past go-live`}</span><span>{fmt(t.end)}</span></div>
    </div>
  );
}

function ProjectCard({ p }: { p: P }) {
  const pct = p.progress.pct;
  const late = p.health.delayed;
  const m = p.milestones.next;
  return (
    <Link href={`/projects/${p.project.id}`} className="wfx-enter group flex flex-col gap-3 rounded-card border-[1.5px] border-card-edge bg-surface p-4 shadow-card transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-raised">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><div className="truncate text-body font-semibold text-fg">{p.project.name}</div><div className="truncate text-xs text-fg-muted">{p.project.code}{p.project.customer ? ` · ${p.project.customer}` : ""}</div></div>
        <HealthPill light={p.health.light} title={p.health.reasons.join(" ")} />
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-ctl bg-surface-2 px-2 py-1.5"><div className="text-lg font-semibold tabular text-fg">{pct === null ? "–" : `${pct}%`}</div><div className="text-[11px] text-fg-muted">Progress</div></div>
        <div className={cn("rounded-ctl px-2 py-1.5", late ? "bg-danger-soft" : "bg-surface-2")}><div className={cn("text-lg font-semibold tabular", late ? "text-danger" : "text-fg")}>{late}</div><div className="text-[11px] text-fg-muted">Late</div></div>
        <div className="rounded-ctl bg-surface-2 px-2 py-1.5"><div className="text-lg font-semibold tabular text-fg">{p.progress.done}/{p.progress.total}</div><div className="text-[11px] text-fg-muted">Tasks done</div></div>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-2"><div className={cn("h-full rounded-full", p.health.light === "red" ? "bg-danger" : p.health.light === "amber" ? "bg-warning" : "bg-success")} style={{ width: `${pct ?? 0}%` }} /></div>
      <div className="flex items-center gap-2 text-xs"><span className="size-2 rotate-45 bg-[var(--accent)]" aria-hidden="true" /><span className="text-fg-muted">Next milestone</span>{m ? <span className="min-w-0 flex-1 truncate font-medium text-fg" title={m.title}>{m.title} · {fmt(m.date)} <span className={m.days < 0 ? "text-danger" : "text-fg-muted"}>({m.days < 0 ? `${-m.days} d late` : `in ${m.days} d`})</span></span> : <span className="text-fg-subtle">none ahead</span>}</div>
      <Timeline p={p} />
    </Link>
  );
}

/** Dashboard: every project the person can see, as cards with health, progress, late tasks, the next milestone and a timeline. Filter by customer; group by customer / project, product or user. */
export default function HomeDashboard() {
  const [data, setData] = useState<Portfolio | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [customer, setCustomer] = useState("");
  const [light, setLight] = useState("");
  const [group, setGroup] = useState<GroupBy>("customer");
  type Tab = "kpis" | "projects" | "effort";
  const [tab, setTabState] = useState<Tab>("kpis");
  useEffect(() => { try { const v = new URLSearchParams(window.location.search).get("tab") ?? localStorage.getItem("wfx.dash.tab"); if (v === "kpis" || v === "projects" || v === "effort") setTabState(v); } catch { /* only a convenience */ } }, []);
  const setTab = (v: Tab) => { setTabState(v); try { localStorage.setItem("wfx.dash.tab", v); } catch { /* ignore */ } };
  type View = "projects" | "gantt" | "workload";
  const [view, setViewState] = useState<View>("projects");
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem("wfx.dash.view", v); } catch { /* ignore */ } };
  useEffect(() => { try { const v = localStorage.getItem("wfx.dash.view"); if (v === "projects" || v === "gantt" || v === "workload") setViewState(v); } catch { /* only a convenience */ } }, []);
  const router = useRouter();
  const [work, setWork] = useState<{ key: string; items: WorkItem[]; where: Record<string, string>; periods: Periods } | null>(null);
  useEffect(() => { try { const g = localStorage.getItem("wfx.dash.group"); if (g === "customer" || g === "product" || g === "user") setGroup(g); } catch { /* only a convenience */ } }, []);
  const pickGroup = (g: GroupBy) => { setGroup(g); try { localStorage.setItem("wfx.dash.group", g); } catch { /* ignore */ } };

  useEffect(() => {
    let live = true;
    api<Portfolio>(`/insights/portfolio${qs({ customer_id: customer || undefined })}`)
      .then((d) => { if (live) { setData(d); setError(null); } })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : "Could not load the dashboard"); });
    return () => { live = false; };
  }, [customer]);

  const groups = useMemo(() => {
    const rows = ((data?.projects ?? []) as P[]).filter((p) => !light || p.health.light === light);
    const m = new Map<string, { label: string; items: P[] }>();
    const put = (key: string, label: string, p: P) => { const g = m.get(key) ?? { label, items: [] }; g.items.push(p); m.set(key, g); };
    rows.forEach((p) => {
      if (group === "customer") put(p.project.customer_id ?? "none", p.project.customer ?? "No customer", p);
      else if (group === "product") (p.products?.length ? p.products : [{ id: "none", name: "No product" }]).forEach((x) => put(x.id, x.name, p));
      else (p.people?.length ? p.people : [{ id: "none", name: "Nobody on the team" }]).forEach((x) => put(x.id, x.name, p));
    });
    return [...m.entries()].map(([key, g]) => ({ key, ...g, late: g.items.reduce((s, p) => s + p.health.delayed, 0) })).sort((a, b) => a.label.localeCompare(b.label));
  }, [data, light, group]);

  const shownIds = groups.flatMap((g) => g.items.map((p) => p.project.id)).filter((id, i, a) => a.indexOf(id) === i);
  const workKey = shownIds.join(",");
  useEffect(() => {
    if (!data || work?.key === workKey) return; // every view uses the tasks: the key figures on top, and the workload
    let live = true;
    const projects = (data.projects as P[]).filter((p) => shownIds.includes(p.project.id));
    // counted on the server over every task (no page limit), with the Weekly plan's rule for what is planned in a period
    const code = new Map(projects.map((p) => [p.project.id, p.project.code]));
    api<{ rows: (WorkItem & { project_id: string })[]; periods: Periods }>(`/insights/tiles${qs({ project_ids: projects.map((p) => p.project.id).join(","), as_of: data.as_of })}`)
      .then((r) => { if (!live) return; const where: Record<string, string> = {};
        const items = r.rows.map((w) => { where[w.id] = w.project_id; return { ...w, phase_name: `${code.get(w.project_id) ?? ""}${w.phase_name ? ` · ${w.phase_name}` : ""}` } as WorkItem; });
        setWork({ key: workKey, items, where, periods: r.periods }); })
      .catch(() => { if (live) setWork({ key: workKey, items: [], where: {}, periods: {} }); });
    return () => { live = false; };
  }, [view, data, workKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>;
  if (!data) return <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-64" />)}</div>;
  const t = data.totals;
  if (!t.projects && !customer) return <div className="rounded-card border border-dashed border-line p-8 text-center text-sm text-fg-muted">No projects yet. Create a project or import one: the dashboard fills itself.</div>;

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Dashboard" className="inline-flex rounded-ctl border border-line bg-surface-2 p-1">
        {([["kpis", "KPIs"], ["projects", "Projects"], ["effort", "Effort"]] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("rounded-md px-5 py-1.5 text-small font-medium transition-colors", tab === k ? "bg-brand text-brand-on shadow-soft" : "text-fg-muted hover:text-fg")}>{l}</button>)}
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface-2/60 p-3">
        <label className="text-xs font-medium text-fg-muted">Customer
          <select value={customer} onChange={(e) => setCustomer(e.target.value)} className="mt-1 block h-9 min-w-48 rounded-ctl border border-line bg-surface px-2 text-sm text-fg outline-none focus:border-brand">
            <option value="">All customers</option>{data.filters.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        {tab !== "effort" && <div className="text-xs font-medium text-fg-muted">Group by
          <div className="mt-1 inline-flex rounded-ctl border border-line bg-surface p-0.5" role="tablist" aria-label="Group by">
            {GROUPS.map((g) => <button key={g.key} type="button" role="tab" aria-selected={group === g.key} onClick={() => pickGroup(g.key)} title={`Level ${g.level}`} className={cn("rounded-md px-3 py-1 text-sm transition-colors", group === g.key ? "bg-brand font-medium text-brand-on" : "text-fg-muted hover:text-fg")}>{g.label}</button>)}
          </div></div>}
        {tab === "projects" && <div className="text-xs font-medium text-fg-muted">View
          <div className="mt-1 inline-flex rounded-ctl border border-line bg-surface p-0.5" role="tablist" aria-label="View">
            {([["projects", "Projects"], ["gantt", "Gantt"], ["workload", "Workload"]] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)} className={cn("rounded-md px-3 py-1 text-sm transition-colors", view === k ? "bg-brand font-medium text-brand-on" : "text-fg-muted hover:text-fg")}>{l}</button>)}
          </div></div>}
        {tab === "projects" && <div className="ml-auto flex flex-wrap items-center gap-1.5" role="group" aria-label="Health">
          <button type="button" onClick={() => setLight("")} className={cn("rounded-full border px-3 py-1 text-xs", !light ? "border-brand bg-brand-soft font-medium text-brand-fg" : "border-line text-fg-muted")}>All {t.projects}</button>
          {(["green", "amber", "red"] as const).map((l) => <button key={l} type="button" onClick={() => setLight(light === l ? "" : l)} className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs", light === l ? "border-brand bg-brand-soft font-medium text-brand-fg" : "border-line text-fg-muted")}><span className={cn("size-2 rounded-full", LIGHT[l].dot)} />{LIGHT[l].label} {t[l]}</button>)}
        </div>}
      </div>

      {tab === "effort" ? <PortfolioEffort projectIds={shownIds} customer={customer} />
      : tab === "kpis" ? <KpiBoard customer={customer} extra={groups.length > 0 ? (!work || work.key !== workKey ? <Skeleton className="h-28" /> : <PortfolioKpis projects={(data.projects as P[]).filter((p) => shownIds.includes(p.project.id))} items={work.items} where={work.where} periods={work.periods} asOf={data.as_of} group={group} customer={customer} onOpen={(id) => router.push(`/projects/${work.where[id]}?tab=Plan&task=${id}`)} />) : undefined} />
      : groups.length === 0 ? <p className="rounded-card border border-dashed border-line p-6 text-center text-sm text-fg-muted">No project matches.</p>
        : view === "gantt" ? <PortfolioGantt groups={groups} asOf={data.as_of} />
        : view === "workload" ? (!work || work.key !== workKey ? <Skeleton className="h-64" /> : <div><p className="mb-2 text-small text-fg-muted">Open work of every person across the {shownIds.length} project{shownIds.length === 1 ? "" : "s"} shown, week by week. Click a cell for the tasks; each one says which project it belongs to.</p><Workload items={work.items} asOf={data.as_of} onOpen={(id) => router.push(`/projects/${work.where[id]}?tab=Plan&task=${id}`)} /></div>)
        : <>
      {groups.map((g) => (
        <section key={g.key} aria-label={g.label}>
          <h2 className="mb-2 flex items-baseline gap-2 text-h4 font-semibold text-fg">{g.label}<span className="text-small font-normal text-fg-muted">{g.items.length} project{g.items.length === 1 ? "" : "s"}{g.late ? <> · <span className="text-danger">{g.late} late</span></> : ""}</span></h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{g.items.map((p) => <ProjectCard key={p.project.id} p={p} />)}</div>
        </section>
      ))}
        </>}
      {tab === "projects" && <p className="text-[11px] text-fg-subtle">As of {fmt(data.as_of)}. Timeline: <span className="text-success">■</span> done, <span className="text-[#2f5a7a]">■</span> in progress, <span className="text-danger">■</span> overdue, <span className="text-fg-subtle">■</span> not started, <span className="text-[var(--accent)]">◆</span> milestone.</p>}
    </div>
  );
}
