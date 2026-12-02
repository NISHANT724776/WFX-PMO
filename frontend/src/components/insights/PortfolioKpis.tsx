"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { fmt, type WorkItem } from "@/lib/plan";
import type { Insight } from "./parts";

type P = Insight & { products?: { id: string; name: string }[] };
type GroupBy = "customer" | "product" | "user";
type Metric = "user" | "project" | "product" | "customer" | "thisweek" | "nextweek" | "thismonth";
type Group = { key: string; label: string; items: WorkItem[] };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const due = (w: WorkItem) => (w.effective_finish ?? w.planned_finish ?? null) as string | null;
const begin = (w: WorkItem) => (w.effective_start ?? w.planned_start ?? null) as string | null;
const people = (w: WorkItem) => { const n = [...(w.responsible_users ?? []).map((u) => u.full_name), ...(w.responsible_user_name ? [w.responsible_user_name] : [])]; return n.length ? [...new Set(n)] : [w.owner_name || "Nobody yet"]; };

function by(rows: WorkItem[], keyOf: (w: WorkItem) => string[]): Group[] {
  const m = new Map<string, Group>();
  rows.forEach((w) => keyOf(w).forEach((k) => { const g = m.get(k) ?? { key: k, label: k, items: [] }; g.items.push(w); m.set(k, g); }));
  return [...m.values()].sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label));
}

/**
 * The portfolio's key figures, over every project shown (the customer and health filters apply): overdue by user, project, product and customer,
 * and the work planned for this week and next week. A tile opens its detail; the plans are listed by the dashboard's Group by.
 */
export default function PortfolioKpis({ projects, items, where, asOf, group, onOpen }: { projects: P[]; items: WorkItem[]; where: Record<string, string>; asOf: string; group: GroupBy; onOpen: (id: string) => void }) {
  const [sel, setSel] = useState<Metric | null>(null);
  const [pick, setPick] = useState<Group | null>(null);
  const k = useMemo(() => {
    const proj = new Map(projects.map((p) => [p.project.id, p]));
    const prodName = new Map(projects.flatMap((p) => (p.products ?? []).map((x) => [x.id, x.name] as const)));
    const projOf = (w: WorkItem) => proj.get(where[w.id]);
    const open = items.filter((w) => !w.is_closed && w.kind !== "milestone");
    const late = open.filter((w) => w.is_overdue);
    const t = new Date(`${asOf}T00:00:00Z`);
    const mon = new Date(t); mon.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
    const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
    const nmon = new Date(mon); nmon.setUTCDate(mon.getUTCDate() + 7);
    const nsun = new Date(nmon); nsun.setUTCDate(nmon.getUTCDate() + 6);
    const inRange = (a: string, b: string) => open.filter((w) => { const f = due(w), s = begin(w) ?? f; return !!f && !!s && s <= b && f >= a; }); // starts, ends or runs through it
    const keys = {
      user: people,
      project: (w: WorkItem) => [projOf(w) ? `${projOf(w)!.project.code} · ${projOf(w)!.project.name}` : "Project"],
      product: (w: WorkItem) => [w.product_id ? prodName.get(String(w.product_id)) ?? "Other product" : "All products"],
      customer: (w: WorkItem) => [projOf(w)?.project.customer ?? "No customer"],
    };
    const groupKey = group === "customer" ? (w: WorkItem) => [`${projOf(w)?.project.customer ?? "No customer"} › ${projOf(w)?.project.name ?? ""}`] : group === "product" ? keys.product : keys.user;
    const m0 = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1)), m1 = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0));
    const thisWeek = inRange(iso(mon), iso(sun)), nextWeek = inRange(iso(nmon), iso(nsun)), thisMonth = inRange(iso(m0), iso(m1));
    return {
      open: open.length, late, thisWeek, nextWeek, thisMonth, keys, groupKey,
      groups: { user: by(late, keys.user), project: by(late, keys.project), product: by(late, keys.product), customer: by(late, keys.customer), thisweek: by(thisWeek, groupKey), nextweek: by(nextWeek, groupKey), thismonth: by(thisMonth, groupKey) } as Record<Metric, Group[]>,
      labels: { thisweek: `${fmt(iso(mon))} – ${fmt(iso(sun))}`, nextweek: `${fmt(iso(nmon))} – ${fmt(iso(nsun))}`, thismonth: t.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) },
      projOf,
    };
  }, [projects, items, where, asOf, group]);

  const pct = (n: number) => (k.open ? Math.round((n / k.open) * 100) : 0);
  const top = (g: Group[]) => (g[0] ? `most: ${g[0].label} (${g[0].items.length})` : "none");
  const groupName = group === "customer" ? "customer › project" : group;
  const tiles: { key: Metric; label: string; n: number; sub: string; color: string }[] = [
    { key: "user", label: "Overdue by user", n: k.late.length, sub: `${k.groups.user.length} people · ${top(k.groups.user)}`, color: "#a8403c" },
    { key: "project", label: "Overdue by project", n: k.late.length, sub: `${k.groups.project.length} projects · ${top(k.groups.project)}`, color: "#8c4a3c" },
    { key: "product", label: "Overdue by product", n: k.late.length, sub: `${k.groups.product.length} products · ${top(k.groups.product)}`, color: "#b0843a" },
    { key: "customer", label: "Overdue by customer", n: k.late.length, sub: `${k.groups.customer.length} customers · ${top(k.groups.customer)}`, color: "#5d5683" },
    { key: "thisweek", label: "This week's plan", n: k.thisWeek.length, sub: `${k.labels.thisweek} · by ${groupName}`, color: "#3e6b5c" },
    { key: "nextweek", label: "Next week's plan", n: k.nextWeek.length, sub: `${k.labels.nextweek} · by ${groupName}`, color: "#2f5a7a" },
    { key: "thismonth", label: "This month's plan", n: k.thisMonth.length, sub: `${k.labels.thismonth} · by ${groupName}`, color: "#4a6488" },
  ];
  const t = tiles.find((x) => x.key === sel);
  const rows = (list: WorkItem[]) => (
    <ul className="max-h-80 divide-y divide-line overflow-y-auto">{list.map((w) => { const p = k.projOf(w); return (
      <li key={w.id}><button type="button" onClick={() => onOpen(w.id)} className="flex w-full items-center gap-3 px-1 py-2 text-left text-sm hover:bg-surface-2">
        <span className="min-w-0 flex-1"><span className="block truncate text-fg">{w.title}</span><span className="block truncate text-[11px] text-fg-muted">{p?.project.code ?? ""}{w.phase_name ? ` · ${w.phase_name.replace(`${p?.project.code ?? ""} · `, "")}` : ""} · {people(w).join(", ")}</span></span>
        <span className={cn("shrink-0 text-xs", w.is_overdue ? "font-medium text-danger" : "text-fg-muted")}>{w.is_overdue ? `${w.days_late} d overdue` : `${fmt(begin(w))} → ${fmt(due(w))}`}</span>
      </button></li>); })}</ul>
  );

  return (
    <section aria-label="Key figures" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {tiles.map((x) => (
          <button key={x.key} type="button" onClick={() => { setSel(sel === x.key ? null : x.key); setPick(null); }} aria-pressed={sel === x.key}
            className={cn("wfx-tile relative overflow-hidden p-4 text-left", sel === x.key && "ring-2 ring-brand/40")}>
            <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1" style={{ background: x.color }} />
            <span className="block text-xs font-medium text-fg-muted">{x.label}</span>
            <span className="mt-1 flex items-baseline gap-2"><span className="text-3xl font-semibold tabular leading-none" style={{ color: x.n ? x.color : undefined }}>{x.n}</span><span className="text-sm font-medium text-fg-muted">{pct(x.n)}%</span></span>
            <span className="mt-1 block text-[11px] text-fg-subtle">of {k.open} open tasks</span>
            <span className="mt-0.5 block truncate text-[11px] text-fg-muted" title={x.sub}>{x.sub}</span>
          </button>
        ))}
      </div>
      {t && (
        <div className="rounded-card border border-line bg-surface p-4 shadow-card">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-sm font-semibold text-primary">{t.label} · {t.n} ({pct(t.n)}% of open tasks)</h3><button type="button" onClick={() => setSel(null)} className="text-xs text-fg-muted underline">Close</button></div>
          {k.groups[t.key].length === 0 ? <p className="py-3 text-sm text-fg-muted">{t.key === "thismonth" ? "Nothing is planned for this month." : t.key === "thisweek" || t.key === "nextweek" ? "Nothing is planned for that week." : "Nothing is overdue."}</p> : (
            <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <ul className="space-y-2">
                {k.groups[t.key].slice(0, 12).map((g) => { const max = k.groups[t.key][0].items.length || 1; return (
                  <li key={g.key}><button type="button" onClick={() => setPick(pick?.key === g.key ? null : g)} className={cn("block w-full rounded-ctl px-1.5 py-1 text-left transition-colors hover:bg-surface-2", pick?.key === g.key && "bg-brand-soft")}>
                    <span className="flex items-baseline justify-between gap-2 text-sm"><span className="truncate text-fg">{g.label}</span><b className="tabular shrink-0">{g.items.length}</b></span>
                    <span className="mt-1 block h-2 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full" style={{ width: `${(g.items.length / max) * 100}%`, background: t.color }} /></span>
                  </button></li>); })}
              </ul>
              <div><p className="mb-1 text-xs font-medium text-fg-muted">{pick ? `${pick.label}: ${pick.items.length} task${pick.items.length === 1 ? "" : "s"}` : "All tasks · click a bar to narrow"}</p>{rows(pick ? pick.items : k.groups[t.key].flatMap((g) => g.items).filter((w, i, a) => a.findIndex((x) => x.id === w.id) === i))}</div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
