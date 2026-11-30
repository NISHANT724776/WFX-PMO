"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Builder from "@/components/builder/Builder";
import StagePanel from "@/components/governance/StagePanel";
import { Bars, HealthPill, PARTY_COLOR, RadarList, type Insight } from "@/components/insights/parts";
import PlanTab from "@/components/project/PlanTab";
import { Button, Input } from "@/components/ui";
import { api, qs, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { STATE_COLOR, type DashRow, type Overall, type RowState } from "@/lib/dash";
import { fmt, type WorkItem } from "@/lib/plan";
import { DashFooter, Kpi, PhaseTimeline } from "./parts";
import { WidgetBody, useWidgetData } from "@/components/builder/widgets";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import DragBoard from "./DragBoard";

type MineFilter = "overdue" | "week" | "open";
const STATE_LABEL: Record<RowState, string> = { done: "Completed", in_progress: "In progress", overdue: "Overdue", upcoming: "Upcoming" } as Record<RowState, string>;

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

/** A section heading: a number, a title and one line saying what the section is for, so the page reads top to bottom as a story. */
function SectionTitle({ n, title, hint }: { n: number; title: string; hint?: string }) {
  return (
    <div className="flex items-center gap-3 pt-3">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-brand text-small font-semibold text-brand-on">{n}</span>
      <div><h2 className="text-h3 font-semibold text-fg">{title}</h2>{hint && <p className="text-small text-fg-muted">{hint}</p>}</div>
    </div>
  );
}

/** One of the status widgets (needs attention, week plan, sign-off dates, coverage), read live from the same data as before. */
function WidgetCard({ projectId, type, config = {}, title, hint, asOf, tick, onDrill }: { projectId: string; type: string; config?: Record<string, unknown>; title: string; hint?: string; asOf: string; tick: number; onDrill: (m: string) => void }) {
  const { data, error } = useWidgetData(projectId, type, config, {}, asOf, tick);
  return (
    <Card title={title} hint={hint}>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : !data ? <p className="text-sm text-fg-muted">Loading…</p> : <WidgetBody data={data} config={config} onDrill={(m) => onDrill(m)} />}
    </Card>
  );
}

/** My Dashboard: the project Summary, the old Overview (stage, health, risks, delay rule) and your own widgets, as one page whose cards talk to each other. */
export default function MyDashboard({ d, projectId, products, canEdit, onRow, onDrill, onItem, onChanged, editing, setEditing, tick, onTab }: {
  d: Overall; projectId: string; products: Row[]; canEdit: boolean; onRow: (r: DashRow) => void; onDrill: (metric: string) => void; onItem: (id: string) => void;
  onChanged: () => void; editing: boolean; setEditing: (e: boolean) => void; tick: number; onTab?: (tab: string) => void;
}) {
  const { can } = useAuth();
  const [state, setState] = useState<RowState | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [ins, setIns] = useState<Insight | null>(null);
  const [mine, setMine] = useState<WorkItem[] | null>(null);
  const [mineTab, setMineTab] = useState<MineFilter>("overdue");
  const [esc, setEsc] = useState<{ id: string; title: string; step: number; since: string | null; owner: string | null; level: string | null; days_late: number | null }[] | null>(null);
  const [pend, setPend] = useState<{ open: number; overdue: number } | null>(null);
  const [grace, setGrace] = useState(String(d.grace_days));
  const [graceMsg, setGraceMsg] = useState<string | null>(null);
  const [custom, setCustom] = useState(false);
  const [view, setView] = useState<"Gantt" | "Table" | "Calendar" | "Phases">("Gantt");
  const pickView = (v: typeof view) => { setView(v); setEditing(v !== "Phases"); };

  const reload = useCallback(() => {
    api<Insight>(`/insights/projects/${projectId}${qs({ as_of: d.as_of })}`).then(setIns).catch(() => setIns(null));
    api<{ items: WorkItem[] }>(`/projects/${projectId}/work-items${qs({ mine: true, size: 200, as_of: d.as_of })}`).then((r) => setMine(r.items)).catch(() => setMine([]));
    api<{ items: NonNullable<typeof esc> }>(`/projects/${projectId}/escalations`).then((r) => setEsc(r.items)).catch(() => setEsc([]));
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
        <div><h2 className="text-xl font-semibold text-primary">{d.project.customer ?? d.project.name} · Project status</h2><p className="text-xs text-fg-muted">{d.project.name} · as of {fmt(d.as_of)}</p></div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button onClick={() => setCustom(true)}>Customize widgets</Button>
        </div>
        {(state || stage) && (
          <div className="flex flex-wrap items-center gap-1.5 print:hidden" aria-label="Active filters">
            <span className="text-xs text-fg-muted">Focused on</span>
            {stage && <button className="rounded-full border border-line-strong bg-info-soft px-2.5 py-0.5 text-xs text-primary" onClick={() => setStage(null)}>Stage: {stage} ✕</button>}
            {state && <button className="rounded-full border border-line-strong bg-info-soft px-2.5 py-0.5 text-xs text-primary" onClick={() => setState(null)}>{STATE_LABEL[state]} ✕</button>}
            <button className="text-xs text-fg-muted underline" onClick={() => { setState(null); setStage(null); }}>Clear all</button>
          </div>
        )}
      </div>

      {/* health, the next milestone and the delay rule */}
      {ins && (
        <Card title="Health" right={ins.milestones.next ? <span className="text-xs text-fg-muted">Next milestone: <b className="text-fg">{ins.milestones.next.title}</b> in {ins.milestones.next.days} d ({fmt(ins.milestones.next.date)})</span> : undefined}>
          <div className="flex flex-wrap items-center gap-3"><HealthPill light={ins.health.light} /><span className="text-sm text-fg">{ins.health.reasons.join(" ")}</span></div>
        </Card>
      )}


      {/* one KPI band: click a tile to focus the timeline or open its list */}
      <div className="grid gap-x-5 gap-y-4 lg:grid-cols-2 2xl:grid-cols-[1fr_1fr_0.42fr]">
        <div><p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">Phases</p>
          <div className="grid grid-cols-5 gap-2">
            <Kpi value={k.overall.pct_display === null ? "n/a" : `${k.overall.pct_display}%`} label="OVERALL" sub={`${k.overall.done}/${k.overall.total} items`} onClick={() => onDrill("phases")} />
            <Kpi value={k.completed.value} label="DONE" color={STATE_COLOR.done} onClick={() => tog("done")} active={state === "done"} />
            <Kpi value={k.in_progress.value} label="ACTIVE" color={STATE_COLOR.in_progress} onClick={() => tog("in_progress")} active={state === "in_progress"} />
            <Kpi value={k.overdue.value} label="OVERDUE" color={STATE_COLOR.overdue} onClick={() => tog("overdue")} active={state === "overdue"} />
            <Kpi value={k.upcoming.value} label="UPCOMING" color={STATE_COLOR.upcoming} onClick={() => tog("upcoming")} active={state === "upcoming"} />
          </div></div>
        <div><p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">Activities <span className="normal-case tracking-normal">· click for the list</span></p>
          <div className="grid grid-cols-5 gap-2">
            <Kpi value={act.all} label="ALL" onClick={() => onDrill("phases")} />
            <Kpi value={act.completed} label="DONE" color={STATE_COLOR.done} onClick={() => onDrill("completed")} />
            <Kpi value={act.in_progress} label="ACTIVE" color={STATE_COLOR.in_progress} onClick={() => onDrill("in_progress")} />
            <Kpi value={act.overdue} label="OVERDUE" color={act.overdue ? STATE_COLOR.overdue : STATE_COLOR.done} onClick={() => onDrill("overdue")} />
            <Kpi value={act.upcoming_milestones} label="MILESTONES" color="#b45309" onClick={() => onDrill("upcoming_milestones")} />
          </div></div>
        <div><p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">Pending</p>
          <div className="grid grid-cols-2 gap-2"><Kpi value={pend?.open ?? "–"} label="OPEN" onClick={onTab ? () => onTab("Pending") : undefined} /><Kpi value={pend?.overdue ?? "–"} label="OVERDUE" color={pend?.overdue ? STATE_COLOR.overdue : STATE_COLOR.done} onClick={onTab ? () => onTab("Pending") : undefined} /></div></div>
      </div>


      <Card title="Timeline" hint={view === "Phases" ? `${rows.length} of ${d.rows.length} rows${state || stage ? " (focused)" : ""}. Click a tile above to focus it.` : "Every task and milestone with its dependencies."}
        right={(
          <div className="inline-flex max-w-full overflow-x-auto rounded-lg bg-surface-2 p-0.5 print:hidden" role="tablist" aria-label="Timeline view">
            {(["Gantt", "Table", "Calendar", "Phases"] as const).map((v) => <button key={v} role="tab" aria-selected={view === v} onClick={() => pickView(v)} className={`whitespace-nowrap rounded-ctl px-3 py-1 text-sm transition-colors duration-150 ${view === v ? "bg-surface font-medium text-primary shadow-sm" : "text-fg-muted hover:text-fg"}`}>{v === "Phases" ? "Phase status" : v}</button>)}
          </div>
        )}>
        {view !== "Phases" ? <PlanTab key={view} projectId={projectId} products={products} initialView={view} onChanged={onChanged} hideViews /> : rows.length === 0 ? <p className="rounded-ctl border border-dashed border-line-strong p-4 text-sm text-fg-muted">Nothing matches that focus. <button className="text-primary underline" onClick={() => { setState(null); setStage(null); }}>Clear it</button>.</p> : <PhaseTimeline rows={rows} asOf={d.as_of} onRow={onRow} />}
      </Card>


      <SectionTitle n={1} title="Task insights" hint="What is yours, what needs attention and what is due this week" />
      <DragBoard id={`${projectId}:insights`} cols="lg:columns-2 xl:columns-3">
          <Card key="mywork" title="My work" hint="Tasks you own, are responsible for, are assigned to or are told about">
            <div className="mb-2 inline-flex rounded-lg bg-surface-2 p-0.5 text-xs" role="tablist" aria-label="My work filter">
              {([["overdue", "Overdue"], ["week", "Due this week"], ["open", "All open"]] as const).map(([key, label]) => (
                <button key={key} role="tab" aria-selected={mineTab === key} onClick={() => setMineTab(key)} className={`rounded-ctl px-2.5 py-1 transition-colors ${mineTab === key ? "bg-surface font-medium text-primary shadow-sm" : "text-fg-muted hover:text-fg"}`}>{label} <span className={key === "overdue" && counts.overdue ? "font-semibold text-danger" : "text-fg-subtle"}>{counts[key]}</span></button>
              ))}
            </div>
            {mine === null ? <p className="text-sm text-fg-muted">Loading…</p> : shown.length === 0 ? <p className="rounded-ctl border border-dashed border-line-strong p-3 text-sm text-fg-muted">{open.length === 0 ? "Nothing is assigned to you on this project yet." : mineTab === "overdue" ? "Nothing of yours is overdue." : "Nothing of yours is due this week."}</p> : (
              <ul className="max-h-72 divide-y divide-line overflow-y-auto text-sm">
                {shown.slice(0, 30).map((w) => (
                  <li key={w.id}><button type="button" onClick={() => onItem(w.id)} className="flex w-full items-start justify-between gap-2 py-1.5 text-left hover:bg-info-soft">
                    <span className="min-w-0"><span className="block truncate font-medium text-fg">{w.kind === "milestone" ? "◆ " : ""}{w.title}</span><span className="block truncate text-xs text-fg-muted">{w.phase_name ?? "No phase"}{w.status_raw ? ` · ${w.status_raw}` : ""}</span></span>
                    <span className={`shrink-0 whitespace-nowrap text-xs ${w.is_overdue ? "font-medium text-danger" : "text-fg-muted"}`}>{w.is_overdue ? `${w.days_late}d late` : fmt(w.effective_finish)}</span>
                  </button></li>
                ))}
              </ul>
            )}
          </Card>
        <WidgetCard key="attention" projectId={projectId} type="needs_attention" title="Needs attention" hint="Overdue or waiting, with the action and owner" asOf={d.as_of} tick={tick} onDrill={onDrill} />
        <WidgetCard key="week" projectId={projectId} type="week_plan" title="Due this week" hint="Planned and carried-over work, by workstream" asOf={d.as_of} tick={tick} onDrill={onDrill} />
      </DragBoard>


      <SectionTitle n={2} title="Team and escalation" hint="Who holds delayed work. Delays go up the hierarchy chart" />
      <DragBoard id={`${projectId}:team`} cols="lg:columns-2">
          <Card key="escalations" title="Escalations" hint="Delayed tasks moved up the hierarchy. Click one to open it">
            {esc === null ? <p className="text-sm text-fg-muted">Loading…</p> : esc.length === 0 ? <p className="rounded-ctl border border-dashed border-line-strong p-3 text-sm text-fg-muted">No task is escalated. A delayed task moves up a level each day at 18:00 once its grace days have passed.</p> : (
              <ul className="max-h-60 divide-y divide-line overflow-y-auto text-sm">
                {esc.map((e) => <li key={e.id}><button type="button" onClick={() => onItem(e.id)} className="flex w-full items-start justify-between gap-2 py-1.5 text-left hover:bg-info-soft"><span className="min-w-0"><span className="block truncate font-medium text-fg">{e.title}</span><span className="block truncate text-xs text-fg-muted">With {e.owner ?? "nobody"} ({e.level ?? "?"}){e.since ? ` since ${fmt(e.since)}` : ""}</span></span><span className="shrink-0 rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning">step {e.step}</span></button></li>)}
              </ul>
            )}
          </Card>
          {ins && (
              <Card key="risk" title="Risk radar" hint="What needs attention first"><RadarList items={ins.radar} limit={5} empty="No risks found for this project." /></Card>
          )}
          {ins && (
              <Card key="delay" title="Delay-days by who holds the item" hint="Days past each due date (plus grace days), added up">
                <Bars unit=" d" rows={ins.delay.by_party.map((p) => ({ label: `${p.label} (${p.count})`, value: p.days, color: PARTY_COLOR[p.party], onPick: () => onDrill("overdue") }))} />
              </Card>
          )}
      </DragBoard>


      <SectionTitle n={3} title="Milestones and sign-offs" hint="Where the project is, sign-off dates, approvals and coverage" />
      {/* where the project is: click a stage to focus the page on it */}
      {can("projects:read") && <StagePanel projectId={projectId} onChanged={() => { onChanged(); reload(); }} picked={stage} onPick={setStage} />}

      <DragBoard id={`${projectId}:signoff`} cols="lg:columns-2">
        <WidgetCard key="gates" projectId={projectId} type="gate_tracker" title="Sign-off dates" hint="Planned and actual dates, and approvals so far" asOf={d.as_of} tick={tick} onDrill={onDrill} />
        <WidgetCard key="coverage" projectId={projectId} type="coverage" config={{ view: "locations", chart_type: "bar" }} title="Department and location coverage" hint="Completed against planned activities" asOf={d.as_of} tick={tick} onDrill={onDrill} />
      </DragBoard>


      {ins && (
        <Card title="Delay rule" hint="How late counts as late">
          <div className="flex flex-wrap items-end gap-2 print:hidden">
            <label className="text-xs text-fg-muted" htmlFor="grace">Delay rule: an item is late this many days after its due date<Input id="grace" type="number" min={0} max={60} className="mt-0.5 w-24" disabled={!canEdit} value={grace} onChange={(e) => setGrace(e.target.value)} /></label>
            {canEdit && <Button disabled={grace === String(d.grace_days) || grace === ""} onClick={() => void saveGrace()}>Save</Button>}
            {graceMsg && <span className="text-xs text-fg-muted">{graceMsg}</span>}
          </div>
        </Card>
      )}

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
