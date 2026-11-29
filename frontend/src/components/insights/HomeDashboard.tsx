"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CountUp, Skeleton } from "@/components/ui";
import { Icon } from "@/components/icons";
import { api, qs } from "@/lib/api";
import { fmt } from "@/lib/plan";
import PresentMode from "./PresentMode";
import { Bars, Columns, Donut, HealthPill, MiniTimeline, PARTY_COLOR, RadarList, type Portfolio } from "./parts";

function Card({ title, hint, children, className = "" }: { title: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`wfx-enter rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] ${className}`}>
      <div className="mb-3 flex items-baseline justify-between gap-2"><h3 className="text-sm font-semibold text-blue-950">{title}</h3>{hint && <span className="text-[11px] text-slate-400">{hint}</span>}</div>
      {children}
    </section>
  );
}

function Kpi({ label, value, sub, tone, suffix = "" }: { label: string; value: number | null; sub?: string; tone?: "bad" | "good"; suffix?: string }) {
  return (
    <div className="wfx-enter rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-3xl font-semibold tabular-nums tracking-tight ${tone === "bad" ? "text-red-700" : tone === "good" ? "text-green-700" : "text-blue-950"}`}>{value === null ? "–" : <><CountUp value={value} />{suffix}</>}</div>
      {sub && <div className="mt-0.5 text-[11px] text-slate-500">{sub}</div>}
    </div>
  );
}

/** The Power BI-style view of every project the signed-in user can see. Each number links to the project screen that explains it. */
export default function HomeDashboard() {
  const [data, setData] = useState<Portfolio | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [customer, setCustomer] = useState("");
  const [light, setLight] = useState("");
  const [present, setPresent] = useState(false);

  useEffect(() => {
    let live = true;
    api<Portfolio>(`/insights/portfolio${qs({ customer_id: customer || undefined })}`)
      .then((d) => { if (live) { setData(d); setError(null); } })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : "Could not load the dashboard"); });
    return () => { live = false; };
  }, [customer]);

  if (error) return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>;
  if (!data) return <div className="grid gap-3 md:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)}<Skeleton className="h-56 md:col-span-2" /><Skeleton className="h-56 md:col-span-2" /></div>;
  const t = data.totals;
  if (!t.projects && !customer) return <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">No projects yet. Create masters and a project, then upload a workbook: the dashboard fills itself.<div className="mt-3"><Link href="/excel-intelligence" className="font-medium text-blue-900 underline">Open Smart Import</Link></div></div>;
  const rows = data.projects.filter((p) => !light || p.health.light === light);
  const days = data.charts.delay_days_by_party;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-500">Customer
          <select value={customer} onChange={(e) => setCustomer(e.target.value)} className="mt-0.5 block rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800">
            <option value="">All customers</option>
            {data.filters.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-500">Health
          <select value={light} onChange={(e) => setLight(e.target.value)} className="mt-0.5 block rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800">
            <option value="">All</option><option value="red">Off track</option><option value="amber">At risk</option><option value="green">On track</option><option value="none">No data yet</option>
          </select>
        </label>
        <span className="text-xs text-slate-400">As of {fmt(data.as_of)}</span>
        <button onClick={() => setPresent(true)} className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-50"><Icon name="dashboards" size={15} />Present</button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Projects" value={t.projects} sub={`${t.green} on track · ${t.amber} at risk · ${t.red} off track`} />
        <Kpi label="Overall progress" value={t.progress_pct} suffix="%" sub="Plan tasks and tracker events done" />
        <Kpi label="Late items" value={t.delayed} tone={t.delayed ? "bad" : "good"} sub={`of ${t.open} open items`} />
        <Kpi label="Milestones done" value={t.milestones_done} sub={`of ${t.milestones_total} · ${t.milestones_overdue} overdue`} tone={t.milestones_overdue ? "bad" : undefined} />
        <div className="wfx-enter col-span-2 rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] lg:col-span-1">
          <div className="text-xs text-slate-500">Health</div>
          <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${t.green} on track, ${t.amber} at risk, ${t.red} off track`}>
            {[["green", t.green, "bg-green-500"], ["amber", t.amber, "bg-amber-500"], ["red", t.red, "bg-red-500"], ["none", t.none, "bg-slate-300"]].map(([k, n, c]) => Number(n) > 0 && <div key={String(k)} className={`${c} wfx-grow`} style={{ width: `${(Number(n) / Math.max(1, t.projects)) * 100}%` }} />)}
          </div>
          <div className="mt-2 text-[11px] text-slate-500">Green: no late items. Amber: some. Red: over 25% late or past go-live.</div>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Phases by state"><Donut data={data.charts.phase_states} centre={`${t.progress_pct ?? 0}%`} /></Card>
        <Card title="Delay-days by who holds the item" hint="Customer delays are reported apart from WFX">
          <Bars unit=" d" rows={days.map((d) => ({ label: `${d.label} (${d.count})`, value: d.days, color: PARTY_COLOR[d.party] }))} />
        </Card>
        <Card title="Late items by age" hint="days past due"><Columns rows={data.charts.ageing.map((a) => ({ label: a.bucket, value: a.count }))} /></Card>
        <Card title="Where the delays are" className="lg:col-span-1"><Bars rows={data.charts.delay_by_source.slice(0, 7).map((s) => ({ label: s.label, value: s.count, color: "#dc2626" }))} /></Card>
        <Card title="Needs attention" hint={`${data.radar.length} signal(s)`} className="lg:col-span-2"><RadarList items={data.radar} limit={5} empty="No risks found. Every project is on plan." /></Card>
      </div>

      <Card title="Projects" hint="Open a project to drill into its dashboards" className="mt-4 !p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead><tr className="border-y border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><th className="px-4 py-2 font-medium">Project</th><th className="px-3 py-2 font-medium">Health</th><th className="px-3 py-2 font-medium">Progress</th><th className="px-3 py-2 font-medium">Late</th><th className="px-3 py-2 font-medium">Next milestone</th><th className="w-[24%] px-3 py-2 font-medium">Timeline</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.project.id} className="border-b border-slate-100 transition-colors hover:bg-blue-50/40">
                  <td className="px-4 py-2.5"><Link href={`/projects/${p.project.id}`} className="font-medium text-blue-950 hover:underline">{p.project.code}</Link><div className="text-xs text-slate-500">{p.project.customer} · go-live {fmt(p.project.go_live)}</div>{p.project.current_stage && <div className="mt-0.5 inline-block rounded bg-blue-50 px-1.5 text-[11px] text-blue-900">Stage: {p.project.current_stage}</div>}</td>
                  <td className="px-3 py-2.5"><HealthPill light={p.health.light} title={p.health.reasons.join(" ")} /></td>
                  <td className="px-3 py-2.5"><div className="flex items-center gap-2"><div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100"><div className="wfx-grow h-full rounded-full bg-blue-700" style={{ width: `${p.progress.pct ?? 0}%` }} /></div><span className="text-xs tabular-nums text-slate-600">{p.progress.pct ?? 0}%</span></div></td>
                  <td className="px-3 py-2.5"><Link href={`/projects/${p.project.id}?tab=Dashboards&kind=delays`} className={`tabular-nums ${p.health.delayed ? "font-medium text-red-700 hover:underline" : "text-slate-500"}`}>{p.health.delayed}</Link><span className="text-xs text-slate-400"> / {p.health.open}</span></td>
                  <td className="px-3 py-2.5 text-xs text-slate-600">{p.milestones.next ? <>{p.milestones.next.title}<div className="text-slate-400">in {p.milestones.next.days} d · {fmt(p.milestones.next.date)}</div></> : "–"}</td>
                  <td className="px-3 py-2.5"><MiniTimeline ins={p} /></td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">No project matches this filter.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      {present && <PresentMode data={data} onClose={() => setPresent(false)} />}
    </>
  );
}
