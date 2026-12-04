"use client";

import { Gauge, Sparkles, Target } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt, md } from "@/lib/plan";

type Totals = { planned_md: number; actual_md: number; remaining_md: number; forecast_md: number; earned_md: number; planned_to_date_md: number };
type Kpis = { used_pct: number | null; variance_pct: number | null; epi: number | null; spi: number | null; unplanned_pct: number | null; rework_pct: number | null };
export type Effort = {
  project_id: string; code: string; name: string; as_of: string; hours_per_day: number; budget_md: number | null; baseline_md: number | null; baseline_at: string | null;
  reference: "budget" | "baseline" | "plan"; totals: Totals; kpis: Kpis; health: "green" | "amber" | "red" | "none"; tasks: { counted: number; estimated: number; excluded: number };
  baseline_over_budget: boolean; logged: boolean; can_edit?: boolean;
  by_milestone?: { phase_id: string | null; name: string; planned_md: number; actual_md: number; forecast_md: number; earned_md: number }[];
  by_person?: { user_id: string; name: string; planned_md: number; actual_md: number; utilisation_pct: number | null }[];
  burnup?: { week: string; planned_md: number; actual_md: number | null }[];
};

export const HEALTH_TONE = { green: "bg-success-soft text-success", amber: "bg-warning-soft text-warning", red: "bg-danger-soft text-danger", none: "bg-surface-2 text-fg-muted" } as const;
export const HEALTH_LABEL = { green: "On budget", amber: "Watch", red: "Over budget", none: "No estimate yet" } as const;
const pct = (v: number | null) => (v === null ? "n/a" : `${v}%`);
const signed = (v: number | null) => (v === null ? "n/a" : `${v > 0 ? "+" : ""}${v}%`);
const ratio = (v: number | null) => (v === null ? "n/a" : v.toFixed(2));
const refName = (e: Effort) => (e.reference === "budget" ? "the budget" : e.reference === "baseline" ? "the baseline" : "the plan");

/** One line for the Summary: spent of budget, used %, forecast and how far over or under. Click goes to the Dashboard. */
export function EffortSummary({ projectId, onOpen }: { projectId: string; onOpen: () => void }) {
  const [e, setE] = useState<Effort | null>(null);
  useEffect(() => { api<Effort>(`/projects/${projectId}/effort`).then(setE).catch(() => setE(null)); }, [projectId]);
  if (!e || (!e.budget_md && !e.tasks.estimated && !e.logged)) return null;
  const t = e.totals;
  return (
    <button type="button" onClick={onOpen} className="wfx-tile flex w-full flex-wrap items-center gap-x-5 gap-y-2 rounded-card border-[1.5px] border-card-edge bg-surface px-5 py-4 text-left shadow-card transition-transform hover:-translate-y-0.5">
      <span className="grid size-9 place-items-center rounded-full bg-info-soft text-info"><Gauge className="size-[18px]" aria-hidden /></span>
      <div className="min-w-0">
        <div className="text-small text-fg-muted">Effort</div>
        <div className="text-h3 font-semibold tabular-nums text-fg">{md(t.actual_md)}{e.budget_md ? ` / ${md(e.budget_md)}` : ""} <span className="text-small font-normal text-fg-muted">man-days spent{e.budget_md ? ` · ${pct(e.kpis.used_pct)} of the budget` : ""}</span></div>
      </div>
      <div className="text-small text-fg">Forecast <b className="tabular-nums">{md(t.forecast_md)}</b> md <span className="text-fg-muted">({signed(e.kpis.variance_pct)} against {refName(e)})</span></div>
      <span className={cn("ml-auto rounded-full px-2.5 py-0.5 text-xs font-medium", HEALTH_TONE[e.health])}>{HEALTH_LABEL[e.health]}</span>
    </button>
  );
}

/** The Weekly plan's load check: planned man-days per person in the week against the days they have. */
export function EffortWeek({ projectId }: { projectId: string }) {
  const [which, setWhich] = useState<"this" | "next">("this");
  const [rows, setRows] = useState<{ user_id: string; name: string; planned_md: number; available_md: number; over: boolean }[] | null>(null);
  const start = useMemo(() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + (which === "next" ? 7 : 0)); return d.toISOString().slice(0, 10); }, [which]);
  useEffect(() => { setRows(null); api<{ people: NonNullable<typeof rows> }>(`/projects/${projectId}/effort/week?start=${start}`).then((r) => setRows(r.people)).catch(() => setRows([])); }, [projectId, start]);
  return (
    <section aria-label="Team load" className="mb-4 rounded-card border-[1.5px] border-card-edge bg-surface p-4 shadow-card">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="text-body font-semibold">Team load in man-days</h3>
        <div className="inline-flex rounded-ctl bg-surface-2 p-0.5" role="tablist">{(["this", "next"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={which === k} onClick={() => setWhich(k)} className={cn("rounded-md px-3 py-1 text-small", which === k ? "bg-brand text-brand-on" : "text-fg-muted hover:text-fg")}>{k === "this" ? "This week" : "Next week"}</button>)}</div>
        <span className="text-caption text-fg-muted">Week of {fmt(start)}: each task&rsquo;s planned effort spread over its working days and shared by its people.</span>
      </div>
      {rows === null ? <Skeleton className="h-16" /> : rows.length === 0 ? <p className="text-small text-fg-muted">No planned effort falls in this week. Put estimates on the Plan (the &ldquo;Effort md&rdquo; column) to see who is loaded.</p> : (
        <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {rows.map((r) => { const w = r.available_md ? Math.min(r.planned_md / r.available_md, 1.5) / 1.5 : 0; return (
            <li key={r.user_id} className="grid grid-cols-[8rem_1fr_6.5rem] items-center gap-2 text-small">
              <span className="truncate">{r.name}</span>
              <span className="relative h-2.5 rounded-full bg-surface-2" aria-hidden="true"><span className={cn("absolute inset-y-0 left-0 rounded-full", r.over ? "bg-danger" : "bg-[var(--series-1)]")} style={{ width: `${w * 100}%` }} /><span className="absolute inset-y-[-3px] w-px bg-fg-subtle" style={{ left: `${100 / 1.5}%` }} title="Days available" /></span>
              <span className={cn("text-right tabular-nums", r.over && "font-semibold text-danger")}>{md(r.planned_md)} / {r.available_md} md{r.over ? " ⚠" : ""}</span>
            </li>); })}
        </ul>
      )}
    </section>
  );
}

/** The project's effort: budget and man-day length, the KPIs, a burn-up chart, and effort by milestone and by person. */
export default function EffortPanel({ projectId }: { projectId: string }) {
  const toast = useToast();
  const [e, setE] = useState<Effort | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [budget, setBudget] = useState("");
  const [hpd, setHpd] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setErr(null); const r = await api<Effort>(`/projects/${projectId}/effort`); setE(r); setBudget(r.budget_md != null ? String(r.budget_md) : ""); }
    catch (x) { setErr(x instanceof Error ? x.message : "Could not load the effort"); }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<{ hours_per_day: number | null }>(`/projects/${projectId}`).then((p) => setHpd(p.hours_per_day != null ? String(p.hours_per_day) : "")).catch(() => {}); }, [projectId]);

  async function save(body: Record<string, unknown>, done: string) {
    setBusy(true);
    try { await api(`/projects/${projectId}/effort/settings`, { method: "PUT", body }); toast.success(done); await load(); }
    catch (x) { toast.error(x instanceof Error ? x.message : "Could not save"); } finally { setBusy(false); }
  }
  async function suggest() {
    setBusy(true);
    try { const r = await api<{ filled: number }>(`/projects/${projectId}/effort/suggest`, { method: "POST", body: { only_empty: true } }); toast.success(r.filled ? `Estimated ${r.filled} task${r.filled === 1 ? "" : "s"} from their dates and people. Adjust them on the Plan.` : "Every counted task already has an estimate."); await load(); }
    catch (x) { toast.error(x instanceof Error ? x.message : "Could not fill the estimates"); } finally { setBusy(false); }
  }

  if (err) return <ErrorState description={err} onRetry={() => void load()} />;
  if (!e) return <Skeleton className="h-64" />;
  const t = e.totals, k = e.kpis;
  const field = "h-9 w-24 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-2 text-body outline-none focus:border-brand";
  const tiles: { label: string; value: string; sub: string; tone?: string }[] = [
    { label: "Budget", value: e.budget_md != null ? `${md(e.budget_md)} md` : "Not set", sub: e.baseline_md != null ? `baseline ${md(e.baseline_md)} md` : "man-days sold" },
    { label: "Planned", value: `${md(t.planned_md)} md`, sub: `${e.tasks.estimated} of ${e.tasks.counted} tasks estimated`, tone: e.baseline_over_budget ? "text-danger" : undefined },
    { label: "Spent", value: `${md(t.actual_md)} md`, sub: e.budget_md ? `${pct(k.used_pct)} of the budget used` : "from logged time" },
    { label: "Forecast", value: `${md(t.forecast_md)} md`, sub: `${signed(k.variance_pct)} against ${refName(e)}`, tone: e.health === "red" ? "text-danger" : e.health === "amber" ? "text-warning" : undefined },
    { label: "Effort performance", value: ratio(k.epi), sub: "earned ÷ spent; under 1 = less done per man-day than planned", tone: k.epi !== null && k.epi < 0.9 ? "text-danger" : undefined },
    { label: "Schedule (effort)", value: ratio(k.spi), sub: "earned ÷ planned to date; under 1 = behind", tone: k.spi !== null && k.spi < 0.9 ? "text-danger" : undefined },
    { label: "Unplanned work", value: pct(k.unplanned_pct), sub: e.baseline_at ? `on tasks added after ${fmt(e.baseline_at.slice(0, 10))}` : "set a baseline to measure it" },
    { label: "Rework", value: pct(k.rework_pct), sub: "on tasks linked to UAT defects" },
  ];

  return (
    <section aria-labelledby="effort-h" className="space-y-4 rounded-card border-[1.5px] border-card-edge bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="effort-h" className="flex items-center gap-2 text-h3 font-semibold"><Gauge className="size-5 text-primary" aria-hidden />Effort</h2>
        <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", HEALTH_TONE[e.health])}>{HEALTH_LABEL[e.health]}</span>
        <span className="text-caption text-fg-muted">1 man-day = {e.hours_per_day} hours · as of {fmt(e.as_of)}</span>
        {e.can_edit && (
          <div className="ml-auto flex flex-wrap items-end gap-2">
            <label className="text-caption text-fg-muted">Budget (md)<input aria-label="Effort budget in man-days" inputMode="decimal" value={budget} onChange={(x) => setBudget(x.target.value.replace(/[^\d.]/g, ""))} className={cn(field, "mt-0.5 block")} /></label>
            <label className="text-caption text-fg-muted">Hours / man-day<input aria-label="Hours in a man-day" inputMode="decimal" placeholder={String(e.hours_per_day)} value={hpd} onChange={(x) => setHpd(x.target.value.replace(/[^\d.]/g, ""))} className={cn(field, "mt-0.5 block w-20")} /></label>
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void save({ budget_md: budget.trim() ? Number(budget) : null, hours_per_day: hpd.trim() ? Number(hpd) : null }, "Effort budget saved.")}>Save</Button>
            <Button size="sm" variant="ghost" disabled={busy || !t.planned_md} title="Fix today's planned total as the baseline. Tasks added later count as unplanned work." onClick={() => void save({ set_baseline: true }, "Baseline set from today's plan.")}><Target className="size-4" aria-hidden />Set baseline</Button>
            <Button size="sm" variant="ghost" disabled={busy} title="Estimate the tasks that have none: working days × people on the task × their allocation" onClick={() => void suggest()}><Sparkles className="size-4" aria-hidden />Estimate from dates</Button>
          </div>
        )}
      </div>

      {!e.tasks.estimated && !e.logged ? (
        <EmptyState title="No effort yet" description={`None of the ${e.tasks.counted} tasks that count has an estimate. Use “Estimate from dates”, or type man-days in the Plan's “Effort md” column; people then log their time on the task or in My tasks → Timesheet.`} />
      ) : <>
        {e.baseline_over_budget && <p role="alert" className="rounded-ctl border border-danger-line bg-danger-soft px-3 py-2 text-small text-danger">The plan adds up to {md(t.planned_md)} man-days, more than the {md(e.budget_md)} sold.</p>}
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
          {tiles.map((x) => <div key={x.label} className="rounded-ctl bg-surface-2 px-3 py-2.5"><div className="text-caption text-fg-muted">{x.label}</div><div className={cn("text-h3 font-semibold tabular-nums", x.tone)}>{x.value}</div><div className="text-caption text-fg-subtle">{x.sub}</div></div>)}
        </div>
        <p className="text-caption text-fg-muted">Earned = planned × % complete ({md(t.earned_md)} md so far). Health compares the forecast with {refName(e)}: under 5% over is on budget, 5–15% is watch, more is over. Figures without logged time show n/a.</p>
        {!!e.burnup?.length && <BurnUp weeks={e.burnup} budget={e.budget_md} earned={t.earned_md} asOf={e.as_of} />}
        <div className="grid gap-4 lg:grid-cols-2">
          <Table title="By milestone" cols={["Milestone", "Planned", "Spent", "Forecast", "Earned"]} rows={(e.by_milestone ?? []).map((m) => [m.name, md(m.planned_md), md(m.actual_md), md(m.forecast_md), md(m.earned_md)])} />
          <Table title="By person" note="Planned is shared equally by the people on a task. Busy = hours logged on any project in the last 4 weeks ÷ hours available." cols={["Person", "Planned", "Spent", "Busy (4 wk)"]}
            rows={(e.by_person ?? []).map((p) => [p.name, md(p.planned_md), md(p.actual_md), <span key="u" className={cn("tabular-nums", p.utilisation_pct !== null && p.utilisation_pct > 100 && "font-semibold text-danger")}>{pct(p.utilisation_pct)}</span>])} />
        </div>
      </>}
    </section>
  );
}

function Table({ title, note, cols, rows }: { title: string; note?: string; cols: string[]; rows: React.ReactNode[][] }) {
  return (
    <div>
      <h3 className="mb-1 text-body font-semibold">{title}</h3>
      {rows.length === 0 ? <p className="text-small text-fg-muted">Nothing yet.</p> : (
        <div className="overflow-x-auto"><table className="w-full text-small">
          <thead><tr className="border-b border-line text-left text-caption text-fg-muted">{cols.map((c, i) => <th key={c} className={cn("py-1 font-medium", i > 0 && "text-right")}>{c}</th>)}</tr></thead>
          <tbody>{rows.map((r, n) => <tr key={n} className="border-b border-line/60">{r.map((c, i) => <td key={i} className={cn("py-1", i > 0 ? "text-right tabular-nums" : "max-w-[14rem] truncate")}>{c}</td>)}</tr>)}</tbody>
        </table></div>
      )}
      {note && <p className="mt-1 text-caption text-fg-subtle">{note}</p>}
    </div>
  );
}

/** Burn-up: planned effort (cumulative, from the task spreads) and spent effort (cumulative, from logged time) by week, with the budget as a reference
 * line and today's earned effort as a dot. Hover shows the week's numbers; the numbers are also in a table. */
function BurnUp({ weeks, budget, earned, asOf }: { weeks: { week: string; planned_md: number; actual_md: number | null }[]; budget: number | null; earned: number; asOf: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const W = 720, H = 240, L = 44, R = 64, T = 12, B = 26;
  const max = Math.max(1, budget ?? 0, ...weeks.map((w) => Math.max(w.planned_md, w.actual_md ?? 0))) * 1.08;
  const x = (i: number) => L + (weeks.length === 1 ? 0 : (i / (weeks.length - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const line = (vals: (number | null)[]) => vals.map((v, i) => (v === null ? "" : `${i === 0 || vals[i - 1] === null ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join("");
  const today = weeks.findIndex((w, i) => w.week <= asOf && (i === weeks.length - 1 || weeks[i + 1].week > asOf));
  const lastActual = weeks.reduce((n, w, i) => (w.actual_md !== null ? i : n), -1);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f / 1.08));
  const every = Math.max(1, Math.ceil(weeks.length / 8));
  const h = hover !== null ? weeks[hover] : null;
  return (
    <figure className="m-0">
      <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-fg-muted">
        <b className="text-small text-fg">Burn-up (man-days)</b>
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 rounded bg-[var(--series-1)]" />Planned</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 rounded bg-[var(--series-2)]" />Spent</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-[var(--series-3)]" />Earned today</span>
        {budget != null && <span className="inline-flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-fg-subtle" />Budget</span>}
        <button type="button" onClick={() => setTable(!table)} className="ml-auto text-primary underline">{table ? "Show the chart" : "Show the numbers"}</button>
      </div>
      {table ? (
        <div className="max-h-64 overflow-auto"><table className="w-full text-small"><thead><tr className="text-left text-caption text-fg-muted"><th className="py-1 font-medium">Week of</th><th className="text-right font-medium">Planned</th><th className="text-right font-medium">Spent</th></tr></thead>
          <tbody>{weeks.map((w) => <tr key={w.week} className="border-t border-line/60"><td className="py-0.5">{fmt(w.week)}</td><td className="text-right tabular-nums">{md(w.planned_md)}</td><td className="text-right tabular-nums">{md(w.actual_md)}</td></tr>)}</tbody></table></div>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Burn-up: planned ${md(weeks[weeks.length - 1].planned_md)} man-days by the end, ${md(weeks[lastActual]?.actual_md ?? 0)} spent so far${budget != null ? `, budget ${md(budget)}` : ""}`}
            onMouseLeave={() => setHover(null)} onMouseMove={(ev) => { const r = (ev.currentTarget as SVGSVGElement).getBoundingClientRect(); const px = ((ev.clientX - r.left) / r.width) * W; const i = Math.round(((px - L) / (W - L - R)) * (weeks.length - 1)); setHover(Math.min(Math.max(i, 0), weeks.length - 1)); }}>
            {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeWidth={1} /><text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="var(--fg-subtle)">{v}</text></g>)}
            {weeks.map((w, i) => i % every === 0 && <text key={w.week} x={x(i)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--fg-subtle)">{fmt(w.week).replace(/,? \d{2,4}$/, "")}</text>)}
            {budget != null && <><line x1={L} x2={W - R} y1={y(budget)} y2={y(budget)} stroke="var(--fg-subtle)" strokeWidth={1.5} strokeDasharray="5 4" /><text x={W - R + 4} y={y(budget) + 4} fontSize={11} fill="var(--fg-muted)">Budget</text></>}
            {today >= 0 && <line x1={x(today)} x2={x(today)} y1={T} y2={H - B} stroke="var(--line-strong)" strokeWidth={1} strokeDasharray="2 3" />}
            <path d={line(weeks.map((w) => w.planned_md))} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            <path d={line(weeks.map((w) => w.actual_md))} fill="none" stroke="var(--series-2)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            <text x={x(weeks.length - 1) + 4} y={y(weeks[weeks.length - 1].planned_md) + 4} fontSize={11} fill="var(--fg-muted)">Planned</text>
            {lastActual >= 0 && <text x={x(lastActual) + 6} y={y(weeks[lastActual].actual_md ?? 0) + 14} fontSize={11} fill="var(--fg-muted)">Spent</text>}
            {today >= 0 && <circle cx={x(today)} cy={y(earned)} r={4.5} fill="var(--series-3)" stroke="var(--surface)" strokeWidth={2} />}
            {hover !== null && <><line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--fg-subtle)" strokeWidth={1} />
              <circle cx={x(hover)} cy={y(weeks[hover].planned_md)} r={4} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />
              {weeks[hover].actual_md !== null && <circle cx={x(hover)} cy={y(weeks[hover].actual_md ?? 0)} r={4} fill="var(--series-2)" stroke="var(--surface)" strokeWidth={2} />}</>}
          </svg>
          {h && hover !== null && <div className="pointer-events-none absolute top-1 rounded-ctl border border-line bg-surface px-2.5 py-1.5 text-caption shadow-pop" style={{ left: `${Math.min((x(hover) / W) * 100, 72)}%` }}>
            <div className="font-semibold text-fg">Week of {fmt(h.week)}</div>
            <div className="text-fg-muted">Planned <b className="text-fg tabular-nums">{md(h.planned_md)}</b> md</div>
            <div className="text-fg-muted">Spent <b className="text-fg tabular-nums">{md(h.actual_md)}</b>{h.actual_md !== null ? " md" : ""}</div>
            {hover === today && <div className="text-fg-muted">Earned <b className="text-fg tabular-nums">{md(earned)}</b> md</div>}
          </div>}
        </div>
      )}
    </figure>
  );
}
