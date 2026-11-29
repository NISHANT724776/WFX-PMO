"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Builder from "@/components/builder/Builder";
import StagePanel from "@/components/governance/StagePanel";
import { Bars, HealthPill, MiniTimeline, PARTY_COLOR, RadarList, type Insight } from "@/components/insights/parts";
import PlanTab from "@/components/project/PlanTab";
import { Button, Input } from "@/components/ui";
import { api, qs, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { STATE_COLOR, type DashRow, type Overall, type RowState } from "@/lib/dash";
import { fmt, type WorkItem } from "@/lib/plan";
import { DashFooter, Kpi, PhaseTimeline } from "./parts";
import { WidgetBody, useWidgetData } from "@/components/builder/widgets";
import { Dialog, DialogContent } from "@/components/ui/overlays";

type MineFilter = "overdue" | "week" | "open";
const STATE_LABEL: Record<RowState, string> = { done: "Completed", in_progress: "In progress", overdue: "Overdue", upcoming: "Upcoming" } as Record<RowState, string>;

function Card({ title, hint, right, children, className = "" }: { title: string; hint?: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`wfx-enter rounded-xl border border-slate-200 bg-white p-4 ${className}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-sm font-semibold text-blue-950">{title}</h2>{hint && <p className="text-[11px] text-slate-400">{hint}</p>}</div>
        {right}
      </div>
      {children}
    </section>
  );
}

/** A section heading: a number, a title and one line saying what the section is for, so the page reads top to bottom as a story. */
function SectionTitle({ n, title, hint }: { n: number; title: string; hint?: string }) {
  return (
    <div className="flex items-center gap-3 pt-3">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-brand text-small font-semibold text-brand-on">{n}</span>
      <div><h2 className="text-h3 font-semibold text-fg">{title}</h2>{hint && <p className="text-small text-fg-muted">{hint}</p>}</div>
    </div>
  );
}

/** One of the status widgets (needs attention, week plan, sign-off gates, coverage), read live from the same data as before. */
function WidgetCard({ projectId, type, config = {}, title, hint, asOf, tick, onDrill }: { projectId: string; type: string; config?: Record<string, unknown>; title: string; hint?: string; asOf: string; tick: number; onDrill: (m: string) => void }) {
  const { data, error } = useWidgetData(projectId, type, config, {}, asOf, tick);
  return (
    <Card title={title} hint={hint}>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : !data ? <p className="text-sm text-slate-500">Loading…</p> : <WidgetBody data={data} config={config} onDrill={(m) => onDrill(m)} />}
    </Card>
  );
}

/** My Dashboard: the project Summary, the old Overview (stage, health, risks, delay rule) and your own widgets, as one page whose cards talk to each other. */
export default function MyDashboard({ d, projectId, products, canEdit, onRow, onDrill, onItem, onChanged, editing, setEditing, tick }: {
  d: Overall; projectId: string; products: Row[]; canEdit: boolean; onRow: (r: DashRow) => void; onDrill: (metric: string) => void; onItem: (id: string) => void;
  onChanged: () => void; editing: boolean; setEditing: (e: boolean) => void; tick: number;
}) {
  const { can } = useAuth();
  const [state, setState] = useState<RowState | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [ins, setIns] = useState<Insight | null>(null);
  const [mine, setMine] = useState<WorkItem[] | null>(null);
  const [mineTab, setMineTab] = useState<MineFilter>("overdue");
  const [esc, setEsc] = useState<{ id: string; title: string; step: number; since: string | null; owner: string | null; level: string | null; days_late: number | null }[] | null>(null);
  const [matrix, setMatrix] = useState<{ steps: { id: string; name: string; response_hours: number | null; members: { id: string; full_name: string }[] }[] } | null>(null);
  const [pend, setPend] = useState<{ open: number; overdue: number } | null>(null);
  const [grace, setGrace] = useState(String(d.grace_days));
  const [graceMsg, setGraceMsg] = useState<string | null>(null);
  const [custom, setCustom] = useState(false);

  const reload = useCallback(() => {
    api<Insight>(`/insights/projects/${projectId}${qs({ as_of: d.as_of })}`).then(setIns).catch(() => setIns(null));
    api<{ items: WorkItem[] }>(`/projects/${projectId}/work-items${qs({ mine: true, size: 200, as_of: d.as_of })}`).then((r) => setMine(r.items)).catch(() => setMine([]));
    api<{ items: NonNullable<typeof esc> }>(`/projects/${projectId}/escalations`).then((r) => setEsc(r.items)).catch(() => setEsc([]));
    api<NonNullable<typeof matrix>>(`/projects/${projectId}/escalation`).then(setMatrix).catch(() => setMatrix(null));
    api<{ by_owner: Record<string, { open: number; overdue: number }> }>(`/projects/${projectId}/pending-summary${qs({ as_of: d.as_of })}`).then((r) => { const o = Object.values(r.by_owner); setPend({ open: o.reduce((n, x) => n + x.open, 0), overdue: o.reduce((n, x) => n + x.overdue, 0) }); }).catch(() => setPend(null));
  }, [projectId, d.as_of]);
  useEffect(() => { reload(); }, [reload, tick]);
  useEffect(() => { setGrace(String(d.grace_days)); }, [d.grace_days]);

  const k = d.kpis, act = k.activities;
  const rows = useMemo(() => d.rows.filter((r) => (!state || r.state === state) && (!stage || r.label === stage || r.area === stage)), [d.rows, state, stage]);
  const tog = (s: RowState) => setState((x) => (x === s ? null : s));
  const open = (mine ?? []).filter((w) => !w.is_closed);
  const weekEnd = new Date(Date.parse(`${d.as_of}T00:00:00Z`) + 7 * 864e5).toISOString().slice(0, 10); // a week from the report date
  const week = open.filter((w) => w.effective_finish && w.effective_finish >= d.as_of && w.effective_finish <= weekEnd);
  const shown = mineTab === "overdue" ? open.filter((w) => w.is_overdue) : mineTab === "week" ? week : open;
  const counts = { overdue: open.filter((w) => w.is_overdue).length, week: week.length, open: open.length };

  async function saveGrace() {
    setGraceMsg(null);
    try { await api(`/projects/${projectId}/grace`, { method: "PUT", body: { grace_days: Number(grace) } }); setGraceMsg("Saved. Delays now count from this many days after each due date."); onChanged(); reload(); }
    catch (e) { setGraceMsg(e instanceof Error ? e.message : "Could not save"); }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div><h2 className="text-xl font-semibold text-blue-950">{d.project.customer ?? d.project.name} · Project status</h2><p className="text-xs text-slate-500">{d.project.name} · as of {fmt(d.as_of)}</p></div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button onClick={() => setCustom(true)}>Customize widgets</Button>
        </div>
        {(state || stage) && (
          <div className="flex flex-wrap items-center gap-1.5 print:hidden" aria-label="Active filters">
            <span className="text-xs text-slate-500">Focused on</span>
            {stage && <button className="rounded-full border border-blue-300 bg-blue-50 px-2.5 py-0.5 text-xs text-blue-900" onClick={() => setStage(null)}>Stage: {stage} ✕</button>}
            {state && <button className="rounded-full border border-blue-300 bg-blue-50 px-2.5 py-0.5 text-xs text-blue-900" onClick={() => setState(null)}>{STATE_LABEL[state]} ✕</button>}
            <button className="text-xs text-slate-500 underline" onClick={() => { setState(null); setStage(null); }}>Clear all</button>
          </div>
        )}
      </div>

      <SectionTitle n={1} title="Project overview" hint="Health, where the project is and the numbers that matter" />
      {/* health, the next milestone and the delay rule */}
      {ins && (
        <Card title="Health" right={ins.milestones.next ? <span className="text-xs text-slate-500">Next milestone: <b className="text-slate-700">{ins.milestones.next.title}</b> in {ins.milestones.next.days} d ({fmt(ins.milestones.next.date)})</span> : undefined}>
          <div className="flex flex-wrap items-center gap-3"><HealthPill light={ins.health.light} /><span className="text-sm text-slate-700">{ins.health.reasons.join(" ")}</span></div>
          <div className="mt-3"><MiniTimeline ins={ins} /></div>
          <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3 print:hidden">
            <label className="text-xs text-slate-500" htmlFor="grace">Delay rule: an item is late this many days after its due date<Input id="grace" type="number" min={0} max={60} className="mt-0.5 w-24" disabled={!canEdit} value={grace} onChange={(e) => setGrace(e.target.value)} /></label>
            {canEdit && <Button disabled={grace === String(d.grace_days) || grace === ""} onClick={() => void saveGrace()}>Save</Button>}
            {graceMsg && <span className="text-xs text-slate-500">{graceMsg}</span>}
          </div>
        </Card>
      )}

      {/* where the project is: click a stage to focus the page on it */}
      {can("projects:read") && <StagePanel projectId={projectId} onChanged={() => { onChanged(); reload(); }} picked={stage} onPick={setStage} />}

      {/* one KPI band: click a tile to focus the timeline or open its list */}
      <div className="grid gap-x-5 gap-y-4 lg:grid-cols-2 2xl:grid-cols-[1fr_1fr_0.42fr]">
        <div><p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">Phases</p>
          <div className="grid grid-cols-5 gap-2">
            <Kpi value={k.overall.pct_display === null ? "n/a" : `${k.overall.pct_display}%`} label="OVERALL" sub={`${k.overall.done}/${k.overall.total} items`} />
            <Kpi value={k.completed.value} label="DONE" color={STATE_COLOR.done} onClick={() => tog("done")} active={state === "done"} />
            <Kpi value={k.in_progress.value} label="ACTIVE" color={STATE_COLOR.in_progress} onClick={() => tog("in_progress")} active={state === "in_progress"} />
            <Kpi value={k.overdue.value} label="OVERDUE" color={STATE_COLOR.overdue} onClick={() => tog("overdue")} active={state === "overdue"} />
            <Kpi value={k.upcoming.value} label="UPCOMING" color={STATE_COLOR.upcoming} onClick={() => tog("upcoming")} active={state === "upcoming"} />
          </div></div>
        <div><p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">Activities <span className="normal-case tracking-normal">· click for the list</span></p>
          <div className="grid grid-cols-5 gap-2">
            <Kpi value={act.all} label="ALL" onClick={() => onDrill("phases")} />
            <Kpi value={act.completed} label="DONE" color={STATE_COLOR.done} onClick={() => onDrill("completed")} />
            <Kpi value={act.in_progress} label="ACTIVE" color={STATE_COLOR.in_progress} onClick={() => onDrill("in_progress")} />
            <Kpi value={act.overdue} label="OVERDUE" color={act.overdue ? STATE_COLOR.overdue : STATE_COLOR.done} onClick={() => onDrill("overdue")} />
            <Kpi value={act.upcoming_milestones} label="MILESTONES" color="#b45309" onClick={() => onDrill("upcoming_milestones")} />
          </div></div>
        <div><p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">Pending</p>
          <div className="grid grid-cols-2 gap-2"><Kpi value={pend?.open ?? "–"} label="OPEN" /><Kpi value={pend?.overdue ?? "–"} label="OVERDUE" color={pend?.overdue ? STATE_COLOR.overdue : STATE_COLOR.done} /></div></div>
      </div>

      <SectionTitle n={2} title="Project progress" hint="One timeline, two views: phase status, or every task with its dependencies" />
      <Card title="Timeline" hint={editing ? (canEdit ? "Tasks, milestones, dependencies and progress. Drag a bar to reschedule." : "Tasks, milestones, dependencies and progress.") : `${rows.length} of ${d.rows.length} rows${state || stage ? " (focused)" : ""} · click a row to open its tasks`}
        right={(
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 print:hidden">
            {([false, true] as const).map((e) => <button key={String(e)} onClick={() => setEditing(e)} className={`rounded-md px-3 py-1 text-sm transition-colors duration-150 ${editing === e ? "bg-white font-medium text-blue-950 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>{e ? "Task timeline" : "Status view"}</button>)}
          </div>
        )}>
        {editing ? <PlanTab projectId={projectId} products={products} initialView="Gantt" onChanged={onChanged} /> : rows.length === 0 ? <p className="rounded-md border border-dashed border-slate-300 p-4 text-sm text-slate-500">Nothing matches that focus. <button className="text-blue-900 underline" onClick={() => { setState(null); setStage(null); }}>Clear it</button>.</p> : <PhaseTimeline rows={rows} asOf={d.as_of} onRow={onRow} />}
      </Card>

      <SectionTitle n={3} title="Task insights" hint="What is yours, what needs attention and what is due this week" />
      <div className="grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
          <Card title="My work" hint="Tasks you own, are responsible for, are assigned to or are told about">
            <div className="mb-2 inline-flex rounded-lg bg-slate-100 p-0.5 text-xs" role="tablist" aria-label="My work filter">
              {([["overdue", "Overdue"], ["week", "Due this week"], ["open", "All open"]] as const).map(([key, label]) => (
                <button key={key} role="tab" aria-selected={mineTab === key} onClick={() => setMineTab(key)} className={`rounded-md px-2.5 py-1 transition-colors ${mineTab === key ? "bg-white font-medium text-blue-950 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>{label} <span className={key === "overdue" && counts.overdue ? "font-semibold text-red-700" : "text-slate-400"}>{counts[key]}</span></button>
              ))}
            </div>
            {mine === null ? <p className="text-sm text-slate-500">Loading…</p> : shown.length === 0 ? <p className="rounded-md border border-dashed border-slate-300 p-3 text-sm text-slate-500">{open.length === 0 ? "Nothing is assigned to you on this project yet." : mineTab === "overdue" ? "Nothing of yours is overdue." : "Nothing of yours is due this week."}</p> : (
              <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-sm">
                {shown.slice(0, 30).map((w) => (
                  <li key={w.id}><button type="button" onClick={() => onItem(w.id)} className="flex w-full items-start justify-between gap-2 py-1.5 text-left hover:bg-blue-50">
                    <span className="min-w-0"><span className="block truncate font-medium text-slate-900">{w.kind === "milestone" ? "◆ " : ""}{w.title}</span><span className="block truncate text-xs text-slate-500">{w.phase_name ?? "No phase"}{w.status_raw ? ` · ${w.status_raw}` : ""}</span></span>
                    <span className={`shrink-0 whitespace-nowrap text-xs ${w.is_overdue ? "font-medium text-red-700" : "text-slate-500"}`}>{w.is_overdue ? `${w.days_late}d late` : fmt(w.effective_finish)}</span>
                  </button></li>
                ))}
              </ul>
            )}
          </Card>
        <WidgetCard projectId={projectId} type="needs_attention" title="Needs attention" hint="Overdue or waiting, with the action and owner" asOf={d.as_of} tick={tick} onDrill={onDrill} />
        <WidgetCard projectId={projectId} type="week_plan" title="Due this week" hint="Planned and carried-over work, by workstream" asOf={d.as_of} tick={tick} onDrill={onDrill} />
      </div>

      <SectionTitle n={4} title="Team and escalation" hint="Who holds delayed work and who is called when it slips" />
      <div className="grid items-start gap-4 lg:grid-cols-2">
          <Card title="Escalations" hint="Delayed tasks moved up the hierarchy. Click one to open it">
            {esc === null ? <p className="text-sm text-slate-500">Loading…</p> : esc.length === 0 ? <p className="rounded-md border border-dashed border-slate-300 p-3 text-sm text-slate-500">No task is escalated. A delayed task moves up a level each day at 18:00 once its grace days have passed.</p> : (
              <ul className="max-h-60 divide-y divide-slate-100 overflow-y-auto text-sm">
                {esc.map((e) => <li key={e.id}><button type="button" onClick={() => onItem(e.id)} className="flex w-full items-start justify-between gap-2 py-1.5 text-left hover:bg-blue-50"><span className="min-w-0"><span className="block truncate font-medium text-slate-900">{e.title}</span><span className="block truncate text-xs text-slate-500">With {e.owner ?? "nobody"} ({e.level ?? "?"}){e.since ? ` since ${fmt(e.since)}` : ""}</span></span><span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">step {e.step}</span></button></li>)}
              </ul>
            )}
          </Card>
          {matrix && matrix.steps.length > 0 && (
            <Card title="Escalation matrix" hint="Who is called, in order, and how fast they must answer">
              <ol className="space-y-1.5 text-sm">{matrix.steps.map((s) => <li key={s.id} className="flex gap-2"><span className="w-24 shrink-0 truncate font-medium text-slate-800" title={s.name}>{s.name.split(" - ")[0]}</span><span className="min-w-0 flex-1 text-slate-600">{s.members.length ? s.members.map((m) => m.full_name).join(", ") : <span className="text-slate-400">nobody</span>}{s.response_hours ? <span className="ml-1 text-xs text-slate-400">· {s.response_hours}h</span> : null}</span></li>)}</ol>
            </Card>
          )}
          {ins && (
            <>
              <Card title="Risk radar" hint="What needs attention first"><RadarList items={ins.radar} limit={5} empty="No risks found for this project." /></Card>
              <Card title="Delay-days by who holds the item" hint="Days past each due date (plus grace days), added up">
                <Bars unit=" d" rows={ins.delay.by_party.map((p) => ({ label: `${p.label} (${p.count})`, value: p.days, color: PARTY_COLOR[p.party] }))} />
              </Card>
            </>
          )}
      </div>

      <SectionTitle n={5} title="Milestones and sign-offs" hint="Gates, approvals and coverage" />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <WidgetCard projectId={projectId} type="gate_tracker" title="Sign-off gates" hint="Planned and actual dates, and approvals so far" asOf={d.as_of} tick={tick} onDrill={onDrill} />
        <WidgetCard projectId={projectId} type="coverage" config={{ view: "locations", chart_type: "bar" }} title="Department and location coverage" hint="Completed against planned activities" asOf={d.as_of} tick={tick} onDrill={onDrill} />
      </div>

      <DashFooter meta={d} extra={d.notes[0]} />

      {custom && (
        <Dialog open onOpenChange={(o) => { if (!o) setCustom(false); }}>
          <DialogContent title="Your own widgets" description="Add charts, tables and numbers of your own and arrange them. They are kept as a dashboard of yours." className="max-h-[92vh] max-w-[min(96vw,80rem)] overflow-y-auto">
            <Builder projectId={projectId} products={products} asOf={d.as_of} refreshKey={tick} onItem={onItem} onDirty={() => {}} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
