"use client";

import { useEffect, useMemo, useState } from "react";
import PlanTab from "@/components/project/PlanTab";
import { api, qs, type Row } from "@/lib/api";
import type { Periods } from "@/components/insights/PortfolioKpis";
import { type DashRow, type Overall } from "@/lib/dash";
import { fmt, type WorkItem } from "@/lib/plan";
import { DashFooter, PhaseTimeline } from "./parts";

function Card({ title, hint, right, children, className = "" }: { title: string; hint?: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`wfx-enter rounded-xl border border-line bg-surface p-4 ${className}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-sm font-semibold text-primary">{title}</h2>{hint && <p className="text-[11px] text-fg-subtle">{hint}</p>}</div>
        {right}
      </div>
      {children}
    </section>
  );
}

type Metric = "user" | "product" | "project" | "customer" | "thisweek" | "week" | "month";
type Group = { key: string; label: string; n: number; ids: string[] };
const iso = (d: Date) => d.toISOString().slice(0, 10);
const due = (w: WorkItem) => (w.effective_finish ?? w.planned_finish ?? null) as string | null;

/** Counts per name, biggest first, as bars you can click to open the tasks behind them. */
function GroupBars({ groups, color, empty, onOpen }: { groups: Group[]; color: string; empty: string; onOpen: (g: Group) => void }) {
  if (!groups.length) return <p className="py-3 text-sm text-fg-muted">{empty}</p>;
  const top = Math.max(...groups.map((g) => g.n), 1);
  return (
    <ul className="space-y-2">
      {groups.slice(0, 8).map((g) => (
        <li key={g.key}>
          <button type="button" onClick={() => onOpen(g)} className="block w-full rounded-ctl px-1 py-0.5 text-left transition-colors hover:bg-surface-2" title="Show these tasks">
            <span className="flex items-baseline justify-between gap-2 text-sm"><span className="truncate text-fg">{g.label}</span><b className="tabular shrink-0 text-fg">{g.n}</b></span>
            <span className="mt-1 block h-2 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full" style={{ width: `${(g.n / top) * 100}%`, background: color }} /></span>
          </button>
        </li>
      ))}
      {groups.length > 8 && <li className="text-xs text-fg-muted">and {groups.length - 8} more</li>}
    </ul>
  );
}

/**
 * The project dashboard: what is overdue (by person, product, project and customer), what is planned for next week and this month,
 * then the Gantt chart and the phase status. Nothing else.
 */
export default function MyDashboard({ d, projectId, products, onRow, onItem, onChanged, setEditing, tick }: {
  d: Overall; projectId: string; products: Row[]; canEdit: boolean; onRow: (r: DashRow) => void; onDrill: (metric: string) => void; onItem: (id: string) => void;
  onChanged: () => void; editing: boolean; setEditing: (e: boolean) => void; tick: number; onTab?: (tab: string) => void;
}) {
  const [items, setItems] = useState<WorkItem[] | null>(null);
  const [srv, setSrv] = useState<{ total: number; periods: Periods } | null>(null);
  const [view, setView] = useState<"Gantt" | "Phases">("Gantt");
  const [list, setList] = useState<{ title: string; ids: string[] } | null>(null);
  const [sel, setSel] = useState<Metric | null>(null);
  // counted on the server over every task (no page limit); "planned" uses the Weekly plan's rule, so the tiles and the Weekly plan agree
  useEffect(() => {
    api<{ rows: WorkItem[]; periods: Periods; counts: { total: number } }>(`/insights/tiles${qs({ project_ids: projectId, as_of: d.as_of })}`)
      .then((r) => { setItems(r.rows); setSrv({ total: r.counts.total, periods: r.periods }); }).catch(() => { setItems([]); setSrv({ total: 0, periods: {} }); });
  }, [projectId, d.as_of, tick]);

  const k = useMemo(() => {
    const all = (items ?? []).filter((w) => w.kind !== "milestone");
    const open = all.filter((w) => !w.is_closed);
    const late = open.filter((w) => w.is_overdue);
    const by = (rows: WorkItem[], keyOf: (w: WorkItem) => string[]): Group[] => {
      const m = new Map<string, Group>();
      rows.forEach((w) => keyOf(w).forEach((name) => { const g = m.get(name) ?? { key: name, label: name, n: 0, ids: [] }; g.n += 1; g.ids.push(w.id); m.set(name, g); }));
      return [...m.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
    };
    const pname = new Map(products.map((p) => [String(p.id), String(p.name)]));
    const people = (w: WorkItem) => { const n = [...(w.responsible_users ?? []).map((u) => u.full_name), ...(w.responsible_user_name ? [w.responsible_user_name] : [])]; return n.length ? [...new Set(n)] : [w.owner_name || "Unassigned"]; };
    // next week: Monday to Sunday after this one; this month: the calendar month of the report date
    const t = new Date(`${d.as_of}T00:00:00Z`);
    const mon = new Date(t); mon.setUTCDate(t.getUTCDate() + ((8 - t.getUTCDay()) % 7 || 7));
    const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
    // planned for a period = the tasks the Weekly plan has for it (due, starting, running through it, or put on it), worked out on the server
    const byId = new Map(open.map((w) => [w.id, w]));
    const planned = (key: keyof Periods) => (srv?.periods[key]?.ids ?? []).map((id) => byId.get(id)).filter((w): w is WorkItem => !!w).sort((x, y) => (due(x) ?? "").localeCompare(due(y) ?? ""));
    const tMon = new Date(t); tMon.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); const tSun = new Date(tMon); tSun.setUTCDate(tMon.getUTCDate() + 6);
    return {
      total: srv?.total ?? all.length, open: open.length, late,
      byUser: by(late, people), byProduct: by(late, (w) => [w.product_id ? pname.get(String(w.product_id)) ?? "Other product" : "All products"]),
      byProject: by(late, () => [d.project.name]), byCustomer: by(late, () => [d.project.customer ?? "No customer"]),
      thisWeek: planned("this_week"), thisWeekLabel: `${fmt(iso(tMon))} – ${fmt(iso(tSun))}`,
      nextWeek: planned("next_week"), month: planned("this_month"), weekLabel: `${fmt(iso(mon))} – ${fmt(iso(sun))}`, monthLabel: t.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }),
    };
  }, [items, srv, products, d.as_of, d.project.name, d.project.customer]);
  const byId = useMemo(() => new Map((items ?? []).map((w) => [w.id, w])), [items]);
  const openGroup = (what: string) => (g: Group) => setList({ title: `${g.label}: ${g.n} overdue (${what})`, ids: g.ids });

  const pct = (n: number) => (k.open ? Math.round((n / k.open) * 100) : 0);
  const top = (g: Group[]) => (g[0] ? `most: ${g[0].label} (${g[0].n})` : "none");
  const tiles: { key: Metric; label: string; value: number; pct: number; sub: string; color: string }[] = [
    { key: "user", label: "Overdue by user", value: k.late.length, pct: pct(k.late.length), sub: `${k.byUser.length} ${k.byUser.length === 1 ? "person" : "people"} · ${top(k.byUser)}`, color: "#a8403c" },
    { key: "product", label: "Overdue by product", value: k.late.length, pct: pct(k.late.length), sub: `${k.byProduct.length} product${k.byProduct.length === 1 ? "" : "s"} · ${top(k.byProduct)}`, color: "#b0843a" },
    { key: "project", label: "Overdue by project", value: k.late.length, pct: pct(k.late.length), sub: d.project.name, color: "#4a6488" },
    { key: "customer", label: "Overdue by customer", value: k.late.length, pct: pct(k.late.length), sub: d.project.customer ?? "No customer", color: "#5d5683" },
    { key: "thisweek", label: "Planned this week", value: k.thisWeek.length, pct: pct(k.thisWeek.length), sub: k.thisWeekLabel, color: "#3e6b5c" },
    { key: "week", label: "Planned next week", value: k.nextWeek.length, pct: pct(k.nextWeek.length), sub: k.weekLabel, color: "#2f5a7a" },
    { key: "month", label: "Planned this month", value: k.month.length, pct: pct(k.month.length), sub: k.monthLabel, color: "#3e6b5c" },
  ];
  const groupsOf: Partial<Record<Metric, Group[]>> = { user: k.byUser, product: k.byProduct, project: k.byProject, customer: k.byCustomer };
  const selTile = tiles.find((t) => t.key === sel) ?? null;
  const planned = (rows: WorkItem[], empty: string) => rows.length === 0 ? <p className="py-3 text-sm text-fg-muted">{empty}</p> : (
    <ul className="max-h-72 divide-y divide-line overflow-y-auto">{rows.map((w) => (
      <li key={w.id}><button type="button" onClick={() => onItem(w.id)} className="flex w-full items-center justify-between gap-3 px-1 py-2 text-left text-sm hover:bg-surface-2">
        <span className="min-w-0 flex-1 truncate text-fg">{w.title}</span><span className="shrink-0 text-xs text-fg-muted">{fmt(due(w))}</span></button></li>
    ))}</ul>
  );

  return (
    <div className="space-y-5">
      <div><h2 className="text-xl font-semibold text-primary">{d.project.customer ?? d.project.name} · Project dashboard</h2><p className="text-xs text-fg-muted">{d.project.name} · as of {fmt(d.as_of)} · {k.open} open of {k.total} tasks · <b className="text-danger">{k.late.length} overdue</b></p></div>

      {!items ? <p className="text-sm text-fg-muted">Loading…</p> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" role="group" aria-label="Key figures">
            {tiles.map((t) => (
              <button key={t.key} type="button" onClick={() => { setSel(sel === t.key ? null : t.key); setList(null); }} aria-pressed={sel === t.key}
                className={`wfx-tile relative overflow-hidden rounded-xl border bg-surface p-4 text-left transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-raised ${sel === t.key ? "border-brand ring-2 ring-brand/30" : "border-line"}`}>
                <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1" style={{ background: t.color }} />
                <span className="block text-xs font-medium text-fg-muted">{t.label}</span>
                <span className="mt-1 flex items-baseline gap-2"><span className="text-3xl font-semibold tabular leading-none" style={{ color: t.value ? t.color : undefined }}>{t.value}</span><span className="text-sm font-medium text-fg-muted">{t.pct}%</span></span>
                <span className="mt-1 block text-[11px] text-fg-subtle">of {k.open} open tasks</span>
                <span className="mt-1 block truncate text-[11px] text-fg-muted" title={t.sub}>{t.sub}</span>
              </button>
            ))}
          </div>
          {selTile && (
            <Card title={`${selTile.label} · ${selTile.value} (${selTile.pct}% of open tasks)`} hint={selTile.key === "thisweek" || selTile.key === "week" || selTile.key === "month" ? selTile.sub : "Click a bar to see its tasks; click a task to open it."} right={<button type="button" onClick={() => setSel(null)} className="text-xs text-fg-muted underline">Close</button>}>
              {groupsOf[selTile.key]
                ? <div className="grid gap-5 lg:grid-cols-2"><GroupBars groups={groupsOf[selTile.key]!} color={selTile.color} empty="Nothing is overdue." onOpen={openGroup(selTile.label.replace("Overdue ", ""))} />
                    <div><p className="mb-1 text-xs font-medium text-fg-muted">All overdue tasks</p><ul className="max-h-72 divide-y divide-line overflow-y-auto">{k.late.length === 0 ? <li className="py-3 text-sm text-fg-muted">Nothing is overdue.</li> : k.late.map((w) => (
                      <li key={w.id}><button type="button" onClick={() => onItem(w.id)} className="flex w-full items-center justify-between gap-3 px-1 py-2 text-left text-sm hover:bg-surface-2"><span className="min-w-0 flex-1 truncate">{w.title}</span><span className="shrink-0 text-xs font-medium text-danger">{w.days_late} d overdue</span></button></li>
                    ))}</ul></div></div>
                : planned(selTile.key === "thisweek" ? k.thisWeek : selTile.key === "week" ? k.nextWeek : k.month, selTile.key === "month" ? "Nothing is planned for this month." : "Nothing is planned for that week.")}
            </Card>
          )}
          {list && (
            <Card title={list.title} right={<button type="button" onClick={() => setList(null)} className="text-xs text-fg-muted underline">Close</button>}>
              <ul className="max-h-72 divide-y divide-line overflow-y-auto">{list.ids.map((id) => byId.get(id)).filter((w): w is WorkItem => !!w).map((w) => (
                <li key={w.id}><button type="button" onClick={() => onItem(w.id)} className="flex w-full items-center justify-between gap-3 px-1 py-2 text-left text-sm hover:bg-surface-2"><span className="min-w-0 flex-1 truncate">{w.title}</span><span className="shrink-0 text-xs font-medium text-danger">{w.days_late} d overdue</span></button></li>
              ))}</ul>
            </Card>
          )}
        </>
      )}

      <Card title={view === "Gantt" ? "Gantt chart" : "Phase status"} hint={view === "Gantt" ? "Every task and milestone with its dates and dependencies." : "Each phase: done, in progress, overdue or not started."}
        right={(
          <div className="inline-flex rounded-lg bg-surface-2 p-0.5 print:hidden" role="tablist" aria-label="Timeline view">
            {(["Gantt", "Phases"] as const).map((v) => <button key={v} role="tab" aria-selected={view === v} onClick={() => { setView(v); setEditing(v === "Gantt"); }} className={`whitespace-nowrap rounded-ctl px-3 py-1 text-sm transition-colors duration-150 ${view === v ? "bg-surface font-medium text-primary shadow-sm" : "text-fg-muted hover:text-fg"}`}>{v === "Phases" ? "Phase status" : "Gantt"}</button>)}
          </div>
        )}>
        {view === "Gantt" ? <PlanTab key="gantt" projectId={projectId} products={products} initialView="Gantt" onChanged={onChanged} hideViews /> : d.rows.length === 0 ? <p className="rounded-ctl border border-dashed border-line-strong p-4 text-sm text-fg-muted">No phases yet.</p> : <PhaseTimeline rows={d.rows} asOf={d.as_of} onRow={onRow} />}
      </Card>

      <DashFooter meta={d} extra={d.notes[0]} />
    </div>
  );
}
