"use client";

import { AlertTriangle, CalendarClock, CheckCircle2, FileText, Flag, ShieldAlert, UserCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Badge, Card } from "@/components/ui/display";
import { ProgressBar, ProgressRing } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import PhaseLegend from "@/components/ui/PhaseLegend";
import { PHASE_STATE, phaseState } from "@/lib/phase-state";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Row = { id: string; title: string; phase: string | null; finish: string | null; days_late: number; slip: number; who: string | null; kind?: "finish" | "start" };
/** Which tab holds the late items of each source. */
const LATE_TAB: Record<string, string> = { plan_task: "Plan", tracker_event: "Dashboard", approval_gate: "Dashboard", pending_item: "Pending", gap_specification: "Delivery", delivery_item: "Delivery", uat_scenario: "UAT", uat_defect: "UAT", integration_item: "Reports & integrations", report_item: "Reports & integrations" };

type Sum = {
  as_of: string; health: "green" | "amber" | "red"; health_reasons: string[]; progress: number; go_live: string | null;
  late_by_source?: { key: string; label: string; count: number }[]; late_items?: number; open_items?: number;
  counts: { total: number; done: number; in_progress: number; not_started: number; blocked: number; late: number; due_soon: number };
  late: Row[]; due_soon: Row[]; milestones: { id: string; name: string; total: number; done: number; late: number; finish: string | null; pct: number }[];
  blocked_by_late: { id: string; title: string; waiting_on: string; waiting_on_id: string; days_late: number }[];
  people: { user_id: string; name: string; open: number; late: number }[];
  register: Record<string, number>; approvals_waiting: number; attachments: { count: number; bytes: number }; uat: { scenarios: number; defects: number };
};
const HEALTH = {
  green: { label: "On track", box: "bg-surface border-l-[6px] border-l-success", text: "text-success", tone: "success" as const },
  amber: { label: "At risk", box: "bg-surface border-l-[6px] border-l-warning", text: "text-warning", tone: "warning" as const },
  red: { label: "Off track", box: "bg-surface border-l-[6px] border-l-danger", text: "text-danger", tone: "danger" as const },
};
const size = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n > 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`);

function Tile({ icon: I, label, value, hint, tone, onClick }: { icon: typeof Flag; label: string; value: number | string; hint?: string; tone: string; onClick?: () => void }) {
  const inner = (<><span className={cn("grid size-9 place-items-center rounded-full", tone)}><I className="size-[18px]" aria-hidden /></span>
    <div className="min-w-0"><div className="text-h2 font-semibold tabular leading-none text-fg">{value}</div><div className="mt-1 text-small text-fg-muted">{label}</div>{hint && <div className="text-xs text-fg-subtle">{hint}</div>}</div></>);
  const cls = "wfx-tile flex items-start gap-3 rounded-card border-[1.5px] border-card-edge bg-surface px-4 py-4 text-left shadow-card";
  return onClick ? <button type="button" onClick={onClick} className={cn(cls, "transition-transform hover:-translate-y-0.5")}>{inner}</button> : <div className={cls}>{inner}</div>;
}

type Check = { key: string; ok: boolean; label: string; detail: string; fix: "edit" | "assign" | "plan" | "customer" | "access" | "setup" | "hierarchy"; count?: number };

/** Is the project set up so that people are actually reached? Shows only what is missing, with the fix one click away. */
function SetupHealth({ projectId, onTab, onHierarchy }: { projectId: string; onTab: (t: string) => void; onHierarchy?: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const [h, setH] = useState<{ checks: Check[]; done: number; total: number } | null>(null);
  const [assign, setAssign] = useState(false);
  const [team, setTeam] = useState<{ id: string; full_name: string }[]>([]);
  const [who, setWho] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api<NonNullable<typeof h>>(`/projects/${projectId}/setup-health`).then(setH).catch(() => setH(null)); }, [projectId]);
  useEffect(() => { load(); }, [load]);
  if (!h || h.done === h.total || !can("projects:write")) return null;
  async function openAssign() {
    setAssign(true);
    try { setTeam((await api<{ items: { id: string; full_name: string }[] }>(`/projects/${projectId}/team`)).items); } catch { setTeam([]); }
  }
  async function giveAccess() {
    setBusy(true);
    try { const r = await api<{ granted: string[] }>(`/projects/${projectId}/sync-access`, { method: "POST" }); toast.success(r.granted.length ? `${r.granted.join(", ")} can now open the project.` : "Everyone already has access."); load(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not give access"); } finally { setBusy(false); }
  }
  async function doAssign() {
    setBusy(true);
    try { const r = await api<{ assigned: number }>(`/projects/${projectId}/bulk-assign`, { method: "POST", body: { user_id: who } }); toast.success(`${r.assigned} task${r.assigned === 1 ? "" : "s"} assigned. They were told once.`); setAssign(false); load(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not assign"); } finally { setBusy(false); }
  }
  const fix = (c: Check) => c.fix === "access" ? <Button size="sm" disabled={busy} onClick={() => void giveAccess()}>Give them access</Button> : c.fix === "assign" ? <Button size="sm" onClick={() => void openAssign()}>Assign all to one person</Button>
    : c.fix === "hierarchy" ? (onHierarchy ? <button type="button" className="text-small font-medium text-primary hover:underline" onClick={onHierarchy}>Set the customer hierarchy</button> : <Link className="text-small font-medium text-primary hover:underline" href={`/projects/${projectId}?tab=Hierarchy`}>Set the customer hierarchy</Link>)
    : c.fix === "setup" ? <Link className="text-small font-medium text-primary hover:underline" href="/masters/drafts">Review the drafts</Link>
    : c.fix === "edit" ? <Link className="text-small font-medium text-primary hover:underline" href={`/projects/${projectId}/edit`}>Edit project</Link>
    : c.fix === "plan" ? <button type="button" className="text-small font-medium text-primary hover:underline" onClick={() => onTab("Plan")}>Open the plan</button>
    : <Link className="text-small font-medium text-primary hover:underline" href="/masters">Open customers</Link>;
  return (
    <section aria-label="Project setup" className="rounded-card border-[1.5px] border-l-[6px] border-card-edge border-l-warning bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-h3 font-semibold text-primary">Finish setting this project up</h3><span className="text-small text-fg-muted">{h.done} of {h.total} done</span></div>
      <p className="text-small text-fg-muted">Until these are done, some people will not hear about their work.</p>
      <ul className="mt-2 divide-y divide-primary/10">
        {h.checks.filter((c) => !c.ok).map((c) => (
          <li key={c.key} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5"><div className="min-w-0 flex-1"><div className="text-body font-medium">{c.label}</div><div className="text-small text-fg-muted">{c.detail}</div></div>{fix(c)}</li>
        ))}
      </ul>
      <Dialog open={assign} onOpenChange={setAssign}>
        <DialogContent title="Assign all unassigned tasks" description="They become this person's responsibility. They get one notice, not one per task.">
          <select aria-label="Who gets the tasks" value={who} onChange={(e) => setWho(e.target.value)} className="h-10 w-full rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-body">
            <option value="">Choose a person…</option>{team.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
          </select>
          <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={() => setAssign(false)}>Cancel</Button><Button disabled={!who || busy} onClick={() => void doAssign()}>{busy ? "Assigning…" : "Assign"}</Button></div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** The first thing a project member sees: is it healthy, what is late, what is next, who is stuck, what needs a decision. */
export default function ProjectSummary({ projectId, onTab, onHierarchy }: { projectId: string; onTab: (t: string) => void; onHierarchy?: () => void }) {
  const [s, setS] = useState<Sum | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [attn, setAttn] = useState<"late" | "soon" | "wait">("late");
  const load = useCallback(async () => { try { setErr(null); setS(await api<Sum>(`/projects/${projectId}/summary`)); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the summary"); } }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  if (err) return <ErrorState description={err} onRetry={load} />;
  if (!s) return <div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-40 lg:col-span-3" /><Skeleton className="h-64" /><Skeleton className="h-64" /><Skeleton className="h-64" /></div>;
  const h = HEALTH[s.health];
  const c = s.counts;
  const link = (id: string) => `/projects/${projectId}?tab=Plan&task=${id}`;
  const open = Object.values(s.register).reduce((a, b) => a + b, 0);
  if (!c.total) return <EmptyState title="No tasks yet" description="Add milestones and tasks on the Plan tab, or import your tracker. The summary fills in by itself." actionLabel="Go to Plan" onAction={() => onTab("Plan")} />;

  return (
    <div className="space-y-5">
      <SetupHealth projectId={projectId} onTab={onTab} onHierarchy={onHierarchy} />
      <section aria-label="Project health" className={cn("flex flex-wrap items-center gap-5 rounded-card border-[1.5px] border-card-edge p-5 shadow-card sm:p-6", h.box)}>
        <ProgressRing value={s.progress} size={88} tone={h.tone}><span className="text-h3 font-semibold tabular">{s.progress}%</span></ProgressRing>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h2 className={cn("text-h2 font-semibold", h.text)}>{h.label}</h2><Badge tone="neutral">as of {fmt(s.as_of)}</Badge>{s.go_live && <Badge tone="brand">Go-live {fmt(s.go_live)}</Badge>}</div>
          <p className="mt-1 text-body text-fg">{s.health_reasons.map((r) => r.replace(/\.$/, "")).join(" · ").replace(/^./, (c) => c.toUpperCase())}.</p>
          {!!s.late_by_source?.length && (
            <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-small"><span className="text-fg-muted">Late across the project:</span>
              {s.late_by_source.map((x) => <button key={x.key} type="button" onClick={() => onTab(LATE_TAB[x.key] ?? "Dashboard")} className="rounded-full border border-danger/30 bg-danger-soft px-2 py-0.5 text-xs font-medium text-danger hover:border-danger">{x.label} {x.count}</button>)}
            </p>
          )}
          <p className="text-small text-fg-muted">{c.done} of {c.total} tasks done{c.in_progress ? `, ${c.in_progress} in progress` : ""}{c.not_started ? `, ${c.not_started} not started` : ""}.</p>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile icon={AlertTriangle} label="Overdue" value={c.late} tone="bg-danger-soft text-danger" hint={c.late ? "needs action" : "all good"} onClick={() => onTab("Dashboard")} />
        <Tile icon={CalendarClock} label="Due in 14 days" value={c.due_soon} tone="bg-warning-soft text-warning" onClick={() => onTab("Plan")} />
        <Tile icon={ShieldAlert} label="Open risks & issues" value={open} tone="bg-lavender-soft text-primary" onClick={() => onTab("Register")} />
        <Tile icon={UserCheck} label="Waiting approval" value={s.approvals_waiting} tone="bg-peach-soft text-primary" />
        <Tile icon={FileText} label="Files" value={s.attachments.count} hint={size(s.attachments.bytes)} tone="bg-blue-soft text-primary" onClick={() => onTab("Files")} />
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="p-5 lg:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-h3 font-semibold"><AlertTriangle className="size-4" aria-hidden />Work that needs attention</h3>
            <div className="inline-flex rounded-lg bg-surface-2 p-0.5" role="tablist" aria-label="Work that needs attention">
              {([["late", "Overdue", c.late], ["soon", "Due in 14 days", c.due_soon], ["wait", "Blocked", s.blocked_by_late.length]] as const).map(([k, label, n]) => (
                <button key={k} type="button" role="tab" aria-selected={attn === k} onClick={() => setAttn(k)} className={cn("rounded-ctl px-3 py-1 text-small transition-colors", attn === k ? "bg-surface font-medium text-primary shadow-sm" : "text-fg-muted hover:text-fg")}>{label} <span className="tabular-nums">{n}</span></button>
              ))}
            </div>
          </div>
          <div className="mt-2 max-h-96 overflow-y-auto">
            {attn === "late" ? (
              <>
                {s.late.length === 0 ? <p className="mt-3 flex items-center gap-2 text-small text-fg-muted"><CheckCircle2 className="size-4 text-health-green" aria-hidden />Nothing is overdue.</p> : (
            <ul className="mt-2 divide-y divide-line">{s.late.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2.5">
                <Link href={link(r.id)} className="min-w-0 flex-1 truncate text-body font-medium text-fg hover:underline">{r.title}</Link>
                <span className="text-small text-fg-muted">{r.who ?? "Unassigned"}</span>
                <Badge tone="danger">{r.kind === "start" ? `starts ${r.days_late} d overdue` : `${r.days_late} d overdue`}</Badge>
              </li>
            ))}</ul>
          )}
              </>
            ) : attn === "soon" ? (
              <>
                {s.due_soon.length === 0 ? <p className="mt-3 text-small text-fg-muted">Nothing is due in the next 14 days.</p> : (
            <ul className="mt-2 divide-y divide-line">{s.due_soon.map((r) => (
              <li key={r.id} className="py-2.5"><Link href={link(r.id)} className="block truncate text-body font-medium text-fg hover:underline">{r.title}</Link><div className="text-small text-fg-muted">{fmt(r.finish)} · {r.who ?? "Unassigned"}</div></li>
            ))}</ul>
          )}
              </>
            ) : (
              <>
                {s.blocked_by_late.length === 0 ? <p className="mt-3 text-small text-fg-muted">Nothing is blocked by an overdue predecessor.</p> : (
            <ul className="mt-3 space-y-2.5">{s.blocked_by_late.map((b) => (
              <li key={b.id + b.waiting_on_id} className="text-small"><Link className="font-medium text-primary hover:underline" href={link(b.id)}>{b.title}</Link><div className="text-fg-muted">waits on <Link className="hover:underline" href={link(b.waiting_on_id)}>{b.waiting_on}</Link> ({b.days_late} d late)</div></li>
            ))}</ul>
          )}
              </>
            )}
          </div>
          <div className="mt-2 flex justify-end"><button type="button" onClick={() => onTab("Plan")} className="text-small font-medium text-primary hover:underline">Open the plan</button></div>
        </Card>

        <Card className="p-5 lg:col-span-2">
          <h3 className="flex items-center gap-2 text-h3 font-semibold"><UserCheck className="size-4" aria-hidden />Who has the work</h3>
          {s.people.length === 0 ? <p className="mt-3 text-small text-fg-muted">No tasks have a responsible person yet. Assign people on the Plan tab.</p> : (
            <ul className="mt-3 space-y-3">{s.people.map((p) => {
              const top = Math.max(...s.people.map((x) => x.open), 1);
              return (
                <li key={p.user_id}>
                  <div className="flex items-baseline justify-between gap-2 text-small"><span className="truncate font-medium text-fg">{p.name}</span><span className="shrink-0 text-fg-muted">{p.open} open{p.late ? <span className="font-medium text-danger"> · {p.late} late</span> : ""}</span></div>
                  <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${p.name}: ${p.open} open, ${p.late} late`}>
                    <span className="h-full bg-danger" style={{ width: `${(p.late / top) * 100}%` }} /><span className="h-full bg-brand" style={{ width: `${((p.open - p.late) / top) * 100}%` }} />
                  </div>
                </li>
              );
            })}</ul>
          )}
        </Card>

        <Card className="p-5 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-h3 font-semibold"><Flag className="size-4" aria-hidden />Milestones</h3><PhaseLegend /></div>
          <ul className="mt-3 grid gap-x-8 gap-y-3 md:grid-cols-2">
            {s.milestones.map((m) => {
              const st = phaseState(m.total, m.done, { late: m.late });
              return (
              <li key={m.id} className={`rounded-ctl border-l-[5px] bg-surface-2/40 py-1.5 pl-3 pr-2 ${PHASE_STATE[st].edge}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="flex items-center gap-2 text-body font-medium text-fg">{m.name}<span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${PHASE_STATE[st].chip}`}>{PHASE_STATE[st].label}</span></span>
                  <span className="text-small text-fg-muted">{m.done}/{m.total} done{m.finish ? ` · ends ${fmt(m.finish)}` : ""}{m.late ? <span className="ml-2 font-medium text-danger">{m.late} overdue</span> : null}</span></div>
                <ProgressBar value={m.pct} tone={m.late ? "danger" : m.pct === 100 ? "success" : "brand"} />
              </li>
              );
            })}
          </ul>
        </Card>
      </div>
    </div>
  );
}
