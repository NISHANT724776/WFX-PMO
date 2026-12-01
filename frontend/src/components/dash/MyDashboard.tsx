"use client";

import { useEffect, useMemo, useState } from "react";
import PlanTab from "@/components/project/PlanTab";
import { api, qs, type Row } from "@/lib/api";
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
  const [view, setView] = useState<"Gantt" | "Phases">("Gantt");
  const [list, setList] = useState<{ title: string; ids: string[] } | null>(null);
  useEffect(() => { api<{ items: WorkItem[] }>(`/projects/${projectId}/work-items${qs({ size: 500, as_of: d.as_of })}`).then((r) => setItems(r.items)).catch(() => setItems([])); }, [projectId, d.as_of, tick]);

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
    const m0 = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1)), m1 = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0));
    const inRange = (a: string, b: string) => open.filter((w) => { const x = due(w); return !!x && x >= a && x <= b; }).sort((x, y) => (due(x) ?? "").localeCompare(due(y) ?? ""));
    return {
      total: all.length, open: open.length, late,
      byUser: by(late, people), byProduct: by(late, (w) => [w.product_id ? pname.get(String(w.product_id)) ?? "Other product" : "All products"]),
      byProject: by(late, () => [d.project.name]), byCustomer: by(late, () => [d.project.customer ?? "No customer"]),
      nextWeek: inRange(iso(mon), iso(sun)), month: inRange(iso(m0), iso(m1)), weekLabel: `${fmt(iso(mon))} – ${fmt(iso(sun))}`, monthLabel: t.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }),
    };
  }, [items, products, d.as_of, d.project.name, d.project.customer]);
  const byId = useMemo(() => new Map((items ?? []).map((w) => [w.id, w])), [items]);
  const openGroup = (what: string) => (g: Group) => setList({ title: `${g.label}: ${g.n} overdue (${what})`, ids: g.ids });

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
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Card title="Overdue by user" hint="Who holds the overdue tasks"><GroupBars groups={k.byUser} color="#dc2626" empty="Nothing is overdue." onOpen={openGroup("by user")} /></Card>
            <Card title="Overdue by product" hint="Which products are behind"><GroupBars groups={k.byProduct} color="#ea580c" empty="Nothing is overdue." onOpen={openGroup("by product")} /></Card>
            <Card title="Overdue by project" hint="This project"><GroupBars groups={k.byProject} color="#b45309" empty="Nothing is overdue." onOpen={openGroup("by project")} /></Card>
            <Card title="Overdue by customer" hint="The customer of this project"><GroupBars groups={k.byCustomer} color="#7c3aed" empty="Nothing is overdue." onOpen={openGroup("by customer")} /></Card>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={`Planned for next week · ${k.nextWeek.length}`} hint={k.weekLabel}>{planned(k.nextWeek, "Nothing is planned for next week.")}</Card>
            <Card title={`Planned for this month · ${k.month.length}`} hint={k.monthLabel}>{planned(k.month, "Nothing is planned for this month.")}</Card>
          </div>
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
