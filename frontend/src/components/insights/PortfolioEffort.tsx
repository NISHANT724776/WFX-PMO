"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { api, qs } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Health = "green" | "amber" | "red" | "none";
type Num = number | null;
type EffortProject = {
  project_id: string; code: string; name: string; hours_per_day: number; budget_md: Num; baseline_md: number; reference: "budget" | "baseline" | "plan";
  totals: { planned_md: number; actual_md: number; remaining_md: number; forecast_md: number; earned_md: number; planned_to_date_md: number };
  kpis: { used_pct: Num; variance_pct: Num; epi: Num; spi: Num; unplanned_pct: Num; rework_pct: Num };
  health: Health; tasks: { counted: number; estimated: number; excluded: number }; baseline_over_budget: boolean; logged: boolean;
};
type EffortRes = {
  as_of: string; projects: EffortProject[];
  totals: { planned_md: number; actual_md: number; forecast_md: number; earned_md: number; budget_md: number; over_budget: number; epi: Num };
  utilisation: { user_id: string; name: string; pct: Num }[];
};

const md = (n: Num | undefined) => (n === null || n === undefined ? "n/a" : n.toLocaleString("en-GB", { maximumFractionDigits: 1 }));
const pct = (n: Num) => (n === null ? "n/a" : `${Math.round(n)}%`);
const signed = (n: Num) => (n === null ? "n/a" : `${n > 0 ? "+" : ""}${Math.round(n)}%`);
const ratio = (n: Num) => (n === null ? "n/a" : n.toFixed(2));
const TONE: Record<Health, string> = { green: "text-success", amber: "text-warning", red: "text-danger", none: "text-fg-muted" };
const PILL: Record<Health, [string, string]> = { green: ["On track", "bg-success-soft text-success"], amber: ["Watch", "bg-warning-soft text-warning"], red: ["Off track", "bg-danger-soft text-danger"], none: ["No reference", "bg-surface-2 text-fg-muted"] };
const REF: Record<EffortProject["reference"], string> = { budget: "against the effort budget", baseline: "against the baseline estimate", plan: "against the current plan" };

/** Effort in man-days across the projects shown on the dashboard: budget, plan, spent and forecast, how well the effort turned into work, and how busy the team was. */
export default function PortfolioEffort({ projectIds, customer = "" }: { projectIds: string[]; customer?: string }) {
  const key = projectIds.join(",");
  const [state, setState] = useState<{ key: string; data: EffortRes | null; error: string | null } | null>(null);
  const [retry, setRetry] = useState(0);
  const stateKey = `${key}|${customer}|${retry}`;

  useEffect(() => {
    if (!key) return;
    let live = true;
    api<EffortRes>(`/insights/effort${qs({ project_ids: key, customer_id: customer || undefined })}`)
      .then((d) => { if (live) setState({ key: stateKey, data: d, error: null }); })
      .catch((e) => { if (live) setState({ key: stateKey, data: null, error: e instanceof Error ? e.message : "Could not load the effort figures" }); });
    return () => { live = false; };
  }, [key, customer, stateKey]);

  if (!key) return <p className="rounded-card border border-dashed border-line p-6 text-center text-sm text-fg-muted">No project matches.</p>;
  if (state?.key === stateKey && state.error) return <ErrorState description={state.error} onRetry={() => setRetry((n) => n + 1)} />;
  const data = state?.key === stateKey ? state.data : null;
  if (!data) return <div className="space-y-4"><div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-64" /></div>;
  if (data.projects.length === 0) return <EmptyState title="No effort recorded yet" description="Effort appears here once a project has an effort budget or estimates on its tasks. Set the budget in Edit project and the estimates in the Plan." />;

  const t = data.totals;
  const epiTone = t.epi === null ? "text-fg" : t.epi >= 0.95 ? "text-success" : t.epi >= 0.85 ? "text-warning" : "text-danger";
  const tiles: { label: string; value: string; sub: string; tone?: string }[] = [
    { label: "Budget", value: md(t.budget_md), sub: "man-days budgeted" },
    { label: "Planned", value: md(t.planned_md), sub: "man-days in the plans" },
    { label: "Spent", value: md(t.actual_md), sub: "man-days logged" },
    { label: "Forecast", value: md(t.forecast_md), sub: "spent + still to do", tone: t.budget_md && t.forecast_md > t.budget_md ? "text-danger" : undefined },
    { label: "Effort performance index", value: ratio(t.epi), sub: "earned ÷ spent", tone: epiTone },
    { label: "Projects over budget", value: String(t.over_budget), sub: `of ${data.projects.length} with effort`, tone: t.over_budget ? "text-danger" : undefined },
  ];
  const maxUtil = Math.max(100, ...data.utilisation.map((u) => u.pct ?? 0));

  return (
    <div className="space-y-5">
      <section aria-label="Effort totals" className="space-y-2">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {tiles.map((x) => (
            <div key={x.label} className="wfx-tile p-4">
              <span className="block text-xs font-medium text-fg-muted">{x.label}</span>
              <span className={cn("mt-1 block text-3xl font-semibold tabular leading-none", x.tone ?? "text-fg")}>{x.value}</span>
              <span className="mt-1 block text-[11px] text-fg-subtle">{x.sub}</span>
            </div>
          ))}
        </div>
        <p className="text-caption text-fg-subtle">One man-day is a day of one person&apos;s time. Earned is the estimate of the work actually done, so an index of 1.00 means the effort spent bought exactly the work it was meant to; below 1 means it cost more. SPI compares the work done with the work that should be done by today. Variance is how far the forecast is from the budget (or, without one, the baseline estimate or the plan): within 5% is green, up to 15% amber, beyond that red.</p>
      </section>

      <section aria-label="Effort by project" className="overflow-x-auto rounded-card border-[1.5px] border-card-edge bg-surface shadow-card">
        <table className="w-full min-w-[52rem] text-left">
          <thead><tr className="border-b border-line text-small text-fg-muted">
            <th className="p-3 font-medium">Project</th><th className="p-3 text-right font-medium">Budget</th><th className="p-3 text-right font-medium">Planned</th><th className="p-3 text-right font-medium">Spent</th><th className="p-3 text-right font-medium">Forecast</th>
            <th className="p-3 text-right font-medium">Used</th><th className="p-3 text-right font-medium">Variance</th><th className="p-3 text-right font-medium">EPI</th><th className="p-3 text-right font-medium">SPI</th><th className="p-3 font-medium">Health</th>
          </tr></thead>
          <tbody className="divide-y divide-line">
            {data.projects.map((p) => (
              <tr key={p.project_id} className="align-top transition-colors hover:bg-surface-2">
                <td className="p-3"><Link href={`/projects/${p.project_id}?tab=Dashboard`} className="font-medium text-primary hover:underline">{p.code} · {p.name}</Link>
                  <div className="text-caption text-fg-subtle">{REF[p.reference]} · {p.tasks.estimated} of {p.tasks.counted} tasks estimated{p.logged ? "" : " · no time logged yet"}{p.baseline_over_budget ? <span className="text-warning"> · baseline is over the budget</span> : ""}</div></td>
                <td className="p-3 text-right tabular-nums">{md(p.budget_md)}</td>
                <td className="p-3 text-right tabular-nums">{md(p.totals.planned_md)}</td>
                <td className="p-3 text-right tabular-nums">{md(p.totals.actual_md)}</td>
                <td className="p-3 text-right tabular-nums">{md(p.totals.forecast_md)}</td>
                <td className="p-3 text-right tabular-nums">{pct(p.kpis.used_pct)}</td>
                <td className={cn("p-3 text-right font-medium tabular-nums", p.kpis.variance_pct === null ? "text-fg-muted" : TONE[p.health])}>{signed(p.kpis.variance_pct)}</td>
                <td className="p-3 text-right tabular-nums">{ratio(p.kpis.epi)}</td>
                <td className="p-3 text-right tabular-nums">{ratio(p.kpis.spi)}</td>
                <td className="p-3"><span className={cn("inline-block whitespace-nowrap rounded-full px-3 py-1 text-small font-medium", PILL[p.health][1])}>{PILL[p.health][0]}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-label="Team utilisation" className="rounded-card border border-line bg-surface p-4 shadow-card">
        <h3 className="text-h3 font-semibold text-fg">Team utilisation (last 4 weeks)</h3>
        <p className="mb-3 text-small text-fg-muted">Hours logged as a share of each person&apos;s available hours. Over 100% means overtime; under 50% may mean time is not being logged.</p>
        {data.utilisation.length === 0 ? <p className="py-3 text-sm text-fg-muted">Nobody has logged time in the last 4 weeks.</p> : (
          <ul className="space-y-2">
            {data.utilisation.map((u) => {
              const v = u.pct;
              const bar = v === null ? "" : v > 100 ? "bg-danger" : v >= 80 ? "bg-success" : v < 50 ? "bg-fg-subtle" : "bg-primary";
              const txt = v === null ? "text-fg-muted" : v > 100 ? "text-danger" : v >= 80 ? "text-success" : v < 50 ? "text-fg-muted" : "text-fg";
              return (
                <li key={u.user_id} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_3.5rem] items-center gap-3 text-sm sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_3.5rem]">
                  <span className="truncate text-fg" title={u.name}>{u.name}</span>
                  <span className="relative block h-2.5 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${u.name}: ${pct(v)} of available hours`}>
                    {v !== null && <span className={cn("block h-full rounded-full", bar)} style={{ width: `${Math.min(100, (v / maxUtil) * 100)}%` }} />}
                    {maxUtil > 100 && <span aria-hidden="true" className="absolute inset-y-0 w-px bg-line-strong" style={{ left: `${(100 / maxUtil) * 100}%` }} />}
                  </span>
                  <span className={cn("text-right font-medium tabular-nums", txt)}>{pct(v)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <p className="text-[11px] text-fg-subtle">As of {fmt(data.as_of)}. Only projects with an effort budget, estimates or logged time are listed.</p>
    </div>
  );
}
