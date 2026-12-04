"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { Discussion, LifecycleBar } from "@/components/manage/Workspace";
import ApprovalsPanel from "./ApprovalsPanel";
import CloseTaskDialog from "./CloseTaskDialog";
import { useToast } from "@/components/Toast";
import { useDirtyGuard, useUnsaved } from "@/components/Unsaved";
import { Badge, Button, DateJourney, ErrorBox, Input, Label, Select } from "@/components/ui";
import { api, qs, type Page, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmt, md, today, type Revision, type Status, type TaskEffort, type WorkItem, type WorkItemDetail } from "@/lib/plan";
import { BodyPortal } from "@/components/ui/portal";

type Flex = { definition_id: string; label: string; field_type: string; options: string[] | null; is_required: boolean; value: string | null };

export type Prefill = { phase_id?: string | null; parent_id?: string | null; kind?: "task" | "milestone" };

export default function WorkItemDrawer({ projectId, itemId, phases, products, prefill, onClose, onChanged, onOpen }: {
  onOpen?: (id: string) => void;
  prefill?: Prefill; projectId: string; itemId: string | null; phases: Row[]; products: Row[]; onClose: () => void; onChanged: () => Promise<void> | void;
}) {
  const { can } = useAuth();
  const canWrite = can("projects:write");
  const [d, setD] = useState<WorkItemDetail | null>(null);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!itemId) return;
    try { setError(null); setD(await api<WorkItemDetail>(`/projects/${projectId}/work-items/${itemId}?as_of=${today()}`)); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed to load"); }
  }, [projectId, itemId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<Page<Status>>(`/status-configs?q=work_item&size=50`).then((p) => setStatuses(p.items.filter((s) => s.entity_type === "work_item"))).catch(() => {}); }, []);

  const after = async () => { await load(); await onChanged(); };
  const unsaved = useUnsaved();
  const requestClose = () => { if (!unsaved.confirmLeave("Discard your unsaved changes?")) return; onClose(); };
  const openOther = (id: string) => { if (!unsaved.confirmLeave("Discard your unsaved changes?")) return; onOpen?.(id); };
  useEffect(() => { // Escape closes the pop-up wherever focus is
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") requestClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  // rendered at the page root: an animated ancestor (transform) would otherwise turn `fixed` into "inside the page" and push the pop-up far down a long plan
  return createPortal(
    <BodyPortal><div role="dialog" aria-modal="true" aria-label={itemId ? d?.title ?? "Task" : "New task"} className="fixed inset-0 z-40 bg-surface" onClick={requestClose} onKeyDown={(e) => { if (e.key === "Escape") requestClose(); }}>
      <aside className="h-full w-full overflow-y-auto bg-surface" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" className="shrink-0 rounded-ctl border border-line-strong px-3 py-1.5 text-sm text-fg hover:bg-surface-2" onClick={requestClose}>← Back to plan</button>
            {d?.parent_id && onOpen && <button type="button" className="shrink-0 rounded-ctl px-2 py-1.5 text-sm text-primary underline" onClick={() => openOther(d.parent_id!)}>↑ Parent task</button>}
            <h2 className="truncate text-lg font-semibold text-primary">{itemId ? d?.title ?? "Loading…" : prefill?.parent_id ? "New sub-task" : prefill?.kind === "milestone" ? "New milestone" : "New task"}{d?.kind === "milestone" ? <span className="ml-2 text-sm font-normal text-fg-muted">milestone</span> : null}</h2>
          </div>
          <button className="rounded-ctl px-2 py-1 text-fg-muted hover:bg-surface-2 hover:text-fg" onClick={requestClose} aria-label="Close">✕</button>
        </div>
        <div className="mx-auto max-w-5xl px-5 py-5 sm:px-8">
        <ErrorBox message={error} />
        {!itemId ? (
          <CreateForm prefill={prefill} projectId={projectId} phases={phases} products={products} statuses={statuses} onDone={async () => { await onChanged(); onClose(); }} setError={setError} />
        ) : d && (
          <>
            <EditForm d={d} projectId={projectId} phases={phases} products={products} statuses={statuses} canWrite={canWrite} onSaved={after} setError={setError} />
            <SubTasks d={d} projectId={projectId} canWrite={canWrite} onChanged={onChanged} onOpen={onOpen ? openOther : undefined} setError={setError} />
            <Assignees d={d} projectId={projectId} canWrite={canWrite} onChanged={onChanged} setError={setError} />
            {d.kind !== "milestone" && <Effort d={d} projectId={projectId} canWrite={canWrite} onChanged={after} setError={setError} />}
            <Revisions d={d} projectId={projectId} canWrite={canWrite} onChanged={after} setError={setError} />
            <Dependencies d={d} projectId={projectId} canWrite={canWrite} onChanged={after} setError={setError} />
            <LinkedRecords d={d} projectId={projectId} />
            <FlexFields entity="work_item" id={d.id} canWrite={canWrite} setError={setError} />
            <ApprovalsPanel projectId={projectId} taskId={d.id} />
            <Discussion projectId={projectId} type="work_item" id={d.id} />
            <LifecycleBar projectId={projectId} type="work_item" id={d.id} state="active" onDone={after} onGone={async () => { await onChanged(); onClose(); }} setError={setError} />
          </>
        )}
        </div>
      </aside>
    </div></BodyPortal>,
    document.body,
  );
}

type TeamMember = { id: string; full_name: string; designation: string | null; level?: string | null; assignable: boolean };
const PARTIES = ["WFX", "Customer", "Partner"];
function useTeam(projectId: string) {
  const [team, setTeam] = useState<TeamMember[]>([]);
  useEffect(() => { api<{ items: TeamMember[] }>(`/projects/${projectId}/team`).then((r) => setTeam(r.items)).catch(() => {}); }, [projectId]);
  return team;
}

function PeopleFields({ v, set, team, disabled, current }: { v: { responsible_party: string; responsible_user_id: string; notification_user_id: string }; set: (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void; team: TeamMember[]; disabled?: boolean; current?: { responsible_user_id: string | null } }) {
  return (
    <>
      <Label text="Owner (WFX / Customer / Partner)"><Select disabled={disabled} value={v.responsible_party} onChange={set("responsible_party")}><option value="">—</option>{v.responsible_party && !PARTIES.includes(v.responsible_party) && <option value={v.responsible_party}>{v.responsible_party}</option>}{PARTIES.map((x) => <option key={x} value={x}>{x}</option>)}</Select></Label>
      <Label text="Responsible (person)"><Select disabled={disabled} value={v.responsible_user_id} onChange={set("responsible_user_id")}><option value="">—</option>{team.filter((m) => m.assignable || m.id === current?.responsible_user_id).map((m) => <option key={m.id} value={m.id}>{m.full_name}{m.level ? ` (${m.level})` : ""}</option>)}</Select></Label>
      <Label text="Notification user"><Select disabled={disabled} value={v.notification_user_id} onChange={set("notification_user_id")}><option value="">—</option>{team.map((m) => <option key={m.id} value={m.id}>{m.full_name}{m.level ? ` (${m.level})` : ""}</option>)}</Select></Label>
    </>
  );
}

function useMilestones(projectId: string, exceptId?: string) {
  const [list, setList] = useState<{ id: string; title: string }[]>([]);
  useEffect(() => { api<{ items: WorkItem[] }>(`/projects/${projectId}/work-items${qs({ kind: "milestone", size: 500 })}`).then((r) => setList(r.items.filter((i) => i.id !== exceptId).map((i) => ({ id: i.id, title: i.title })))).catch(() => {}); }, [projectId, exceptId]);
  return list;
}

function CreateForm({ prefill, projectId, phases, products, statuses, onDone, setError }: { prefill?: Prefill; projectId: string; phases: Row[]; products: Row[]; statuses: Status[]; onDone: () => Promise<void>; setError: (m: string | null) => void }) {
  const [v, setV] = useState({ title: "", kind: prefill?.kind ?? "task", phase_id: prefill?.phase_id ?? "", parent_id: prefill?.parent_id ?? "", product_id: "", responsible_party: "", responsible_user_id: "", notification_user_id: "", planned_start: "", planned_finish: "", delivery_mode: "", status: "not_started" });
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const toast = useToast();
  const milestones = useMilestones(projectId);
  const team = useTeam(projectId);
  useDirtyGuard(!!v.title.trim());
  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    const body = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === "" ? null : x]));
    try {
      const r = await api<{ date_adjustments?: { from: string; to: string; because: string }[] }>(`/projects/${projectId}/work-items`, { method: "POST", body });
      const moved = r.date_adjustments ?? [];
      toast.ok(moved.length ? `Task created. ${moved.map((a) => `${fmt(a.from)} moved to ${fmt(a.to)} (${a.because})`).join("; ")}` : "Task created");
      await onDone();
    }
    catch (err) { setError(err instanceof Error ? err.message : "Create failed"); }
  }
  return (
    <form onSubmit={save} className="space-y-3">
      <Label text="Title *"><Input required value={v.title} onChange={set("title")} /></Label>
      <div className="grid grid-cols-2 gap-3">
        <Label text="Type"><Select value={v.kind} onChange={set("kind")}><option value="task">Task</option><option value="milestone">Milestone</option></Select></Label>
        <Label text="Phase"><Select value={v.phase_id} onChange={set("phase_id")}><option value="">—</option>{phases.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.name)}</option>)}</Select></Label>
        {v.kind === "task" && <Label text="Under milestone"><Select value={v.parent_id} onChange={set("parent_id")}><option value="">— none —</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.title.slice(0, 70)}</option>)}</Select></Label>}
        <Label text="Product"><Select value={v.product_id} onChange={set("product_id")}><option value="">All products</option>{products.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.code)}</option>)}</Select></Label>
        <Label text="Status"><Select value={v.status} onChange={set("status")}>{statuses.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}</Select></Label>
        <PeopleFields v={v} set={set} team={team} />
        <Label text="Planned start (baseline)"><Input type="date" value={v.planned_start} onChange={set("planned_start")} /></Label>
        <Label text="Planned finish (baseline)"><Input type="date" value={v.planned_finish} onChange={set("planned_finish")} /></Label>
        <Label text="Onsite / Online"><Select value={v.delivery_mode} onChange={set("delivery_mode")}><option value="">—</option><option value="onsite">Onsite</option><option value="online">Online</option></Select></Label>
      </div>
      <p className="text-xs text-fg-muted">Planned dates become the baseline. Later changes are made as date revisions, so the original plan is never lost.</p>
      <Button type="submit">Create</Button>
    </form>
  );
}

function EditForm({ d, projectId, phases, products, statuses, canWrite, onSaved, setError }: { d: WorkItemDetail; projectId: string; phases: Row[]; products: Row[]; statuses: Status[]; canWrite: boolean; onSaved: () => Promise<void>; setError: (m: string | null) => void }) {
  const milestones = useMilestones(projectId, d.id);
  const team = useTeam(projectId);
  const initial = () => ({ title: d.title, parent_id: d.parent_id ?? "", phase_id: d.phase_id ?? "", product_id: d.product_id ?? "", responsible_party: d.responsible_party ?? "", responsible_user_id: d.responsible_user_id ?? "", notification_user_id: d.notification_user_id ?? "", delivery_mode: d.delivery_mode ?? "", actual_start: d.actual_start ?? "", actual_finish: d.actual_finish ?? "", percent_complete: d.percent_complete == null ? "" : String(d.percent_complete), status: statuses.find((s) => s.label === d.status_raw)?.code ?? "", remarks: d.remarks ?? "", location_label: d.location_label ?? "" });
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial()), [d, statuses]); // eslint-disable-line react-hooks/exhaustive-deps
  const todayIso = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
  const doneCode = statuses.find((x) => x.category === "done")?.code;
  const openCode = statuses.find((x) => x.category === "not_started")?.code ?? statuses.find((x) => x.category === "in_progress")?.code;
  // Done and the actual finish go together: choosing Done fills today's date; typing a finish date marks it Done; clearing it takes it off Done.
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((s) => {
    const val = e.target.value, next = { ...s, [k]: val };
    if (k === "status") { const cat = statuses.find((x) => x.code === val)?.category; if (cat === "done") { if (!s.actual_finish) next.actual_finish = todayIso(); if (!s.actual_start) next.actual_start = s.actual_start || todayIso(); } else if (val && s.status && statuses.find((x) => x.code === s.status)?.category === "done") next.actual_finish = ""; }
    if (k === "actual_finish") { if (val && doneCode && statuses.find((x) => x.code === s.status)?.category !== "done") { next.status = doneCode; if (!s.actual_start) next.actual_start = val; } else if (!val && s.status === doneCode && openCode) next.status = openCode; }
    return next;
  });
  const toast = useToast();
  useDirtyGuard(canWrite && JSON.stringify(v) !== JSON.stringify(initial()));
  const [closing, setClosing] = useState<Record<string, unknown> | null>(null); // saving a task as done waits for the remarks and files of the Close pop-up
  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    const body: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) body[k] = x === "" ? null : x;
    if (!body.status) delete body.status;
    if (body.percent_complete !== null) body.percent_complete = Number(body.percent_complete);
    if (d.kind !== "milestone" && !d.is_closed && typeof body.status === "string" && statuses.some((s) => s.category === "done" && s.code === body.status)) { setClosing(body); return; }
    try { await api(`/projects/${projectId}/work-items/${d.id}`, { method: "PATCH", body }); toast.ok("Changes saved"); await onSaved(); }
    catch (err) { setError(err instanceof Error ? err.message : "Save failed"); }
  }
  async function closeWith(remarks: string) {
    if (!closing) return;
    const old = String(closing.remarks ?? "").trim();
    await api(`/projects/${projectId}/work-items/${d.id}`, { method: "PATCH", body: { ...closing, remarks: old ? `${old}\n${remarks}` : remarks } }); // a failure stays in the pop-up
    setClosing(null); toast.ok("Task closed"); await onSaved();
  }
  const dis = !canWrite;
  return (
    <form onSubmit={save} className="mb-6 space-y-3">
      <div className="flex flex-wrap gap-2 text-xs">
        {d.is_overdue && <Badge tone="red">{d.days_late} days late</Badge>}{d.is_start_delayed && <Badge tone="amber">start delayed</Badge>}{d.kind === "milestone" && <Badge tone="slate">milestone</Badge>}
        <span className="text-fg-muted">Baseline {fmt(d.planned_start)} → {fmt(d.planned_finish)}{d.revised_start || d.revised_finish ? ` · current ${fmt(d.effective_start)} → ${fmt(d.effective_finish)} (${d.slippage_days > 0 ? "+" : ""}${d.slippage_days} d vs baseline)` : ""}</span>
      </div>
      <Label text="Title"><Input disabled={dis} value={v.title} onChange={set("title")} /></Label>
      <div className="grid grid-cols-2 gap-3">
        <Label text="Status"><Select disabled={dis} value={v.status} onChange={set("status")}><option value="">{d.status_raw ?? "—"}</option>{statuses.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}</Select></Label>
        <Label text="Phase"><Select disabled={dis} value={v.phase_id} onChange={set("phase_id")}><option value="">—</option>{phases.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.name)}</option>)}</Select></Label>
        {d.kind === "task" && <Label text="Under milestone"><Select disabled={dis} value={v.parent_id} onChange={set("parent_id")}><option value="">— none —</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.title.slice(0, 70)}</option>)}</Select></Label>}
        <Label text="Product"><Select disabled={dis} value={v.product_id} onChange={set("product_id")}><option value="">All products</option>{products.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.code)}</option>)}</Select></Label>
        <Label text="Onsite / Online"><Select disabled={dis} value={v.delivery_mode} onChange={set("delivery_mode")}><option value="">—</option><option value="onsite">Onsite</option><option value="online">Online</option></Select></Label>
        <PeopleFields v={v} set={set} team={team} disabled={dis} current={{ responsible_user_id: d.responsible_user_id ?? null }} />
        <Label text="Location"><Input disabled={dis} value={v.location_label} onChange={set("location_label")} /></Label>
        <span />
        <Label text="Actual start"><Input disabled={dis} type="date" value={v.actual_start} onChange={set("actual_start")} /></Label>
        <Label text="Actual finish"><Input disabled={dis} type="date" value={v.actual_finish} onChange={set("actual_finish")} /></Label>
        <Label text="% complete (reported on this task)"><Input disabled={dis} type="number" min={0} max={100} value={v.percent_complete} onChange={set("percent_complete")} /></Label>
      </div>
      {d.percent_mismatch && <p className="text-xs text-warning">The reported % and the status disagree ({d.percent_complete}% reported, status {d.status_raw}). The status decides what the dashboards count; change one of them so they agree.</p>}
      {v.status === "done" && !v.actual_finish && <p className="text-xs text-warning">Marked done without an actual finish date. Enter the date the work really finished; it is not assumed.</p>}
      <Label text="Remarks"><textarea disabled={dis} className="w-full rounded-ctl border border-line-strong px-2.5 py-1.5 text-sm" rows={2} value={v.remarks} onChange={set("remarks")} /></Label>
      {d.dependencies_text && <p className="text-xs text-fg-muted">Dependencies in source file: {d.dependencies_text}</p>}
      {canWrite && <div className="flex gap-2"><Button type="submit">Save</Button></div>}
      {closing && <CloseTaskDialog projectId={projectId} task={{ id: d.id, title: String(closing.title ?? d.title) }} onCancel={() => setClosing(null)} onConfirm={closeWith} />}
    </form>
  );
}

function Revisions({ d, projectId, canWrite, onChanged, setError }: { d: WorkItemDetail; projectId: string; canWrite: boolean; onChanged: () => Promise<void>; setError: (m: string | null) => void }) {
  const { can } = useAuth();
  const [field, setField] = useState("planned_finish");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [approve, setApprove] = useState(false);
  async function propose(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    try { await api(`/projects/${projectId}/work-items/${d.id}/revisions`, { method: "POST", body: { field, new_date: date, reason, approve } }); setDate(""); setReason(""); await onChanged(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not save revision"); }
  }
  async function decide(r: Revision, ok: boolean) {
    try { await api(`/projects/${projectId}/revisions/${r.id}/decision`, { method: "POST", body: { approve: ok } }); await onChanged(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not record decision"); }
  }
  return (
    <section className="mb-6">
      <h3 className="mb-1 text-sm font-semibold text-primary">Date revisions</h3>
      <DateJourney original={d.planned_finish} current={d.revised_finish ?? d.planned_finish} actual={d.actual_finish} days={d.slippage_days} />
      <p className="mb-2 text-xs text-fg-muted">Baseline {fmt(d.planned_start)} → {fmt(d.planned_finish)} is never overwritten. Each change is a revision with a reason; only approved revisions move the dates.</p>
      {d.revisions.length === 0 ? <p className="mb-2 text-sm text-fg-muted">No revisions.</p> : (
        <ul className="mb-3 ml-1.5 space-y-3 border-l-2 border-line text-xs">
          {d.revisions.map((r) => (
            <li key={r.id} className="relative pl-4"><span className={`absolute -left-[7px] top-1 h-3 w-3 rounded-full border-2 border-white ${r.status === "approved" ? "bg-health-green" : r.status === "rejected" ? "bg-surface-3" : "bg-warning-soft"}`} />
              <div className="flex flex-wrap items-center gap-2"><Badge tone={r.status === "approved" ? "green" : r.status === "rejected" ? "slate" : "amber"}>{r.status}</Badge><b>{r.field.replace("planned_", "")}</b> {fmt(r.old_date)} → <b>{fmt(r.new_date)}</b>
                {r.status === "proposed" && can("plan:approve") && <><Button variant="ghost" onClick={() => decide(r, true)}>Approve</Button><Button variant="ghost" onClick={() => decide(r, false)}>Reject</Button></>}</div>
              <div className="text-fg-muted">“{r.reason}” — {r.requested_by_email} · {new Date(r.requested_at).toLocaleString()}{r.decided_by_email ? ` · ${r.status} by ${r.decided_by_email}` : ""}</div>
            </li>
          ))}
        </ul>
      )}
      {canWrite && (
        <form onSubmit={propose} className="grid grid-cols-2 gap-2 rounded-ctl border border-line bg-surface-2 p-3">
          <Label text="Change"><Select value={field} onChange={(e) => setField(e.target.value)}><option value="planned_finish">Finish date</option><option value="planned_start">Start date</option></Select></Label>
          <Label text="New date"><Input required type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Label>
          <div className="col-span-2"><Label text="Reason *"><Input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is the date moving?" /></Label></div>
          <div className="col-span-2 flex items-center gap-3">
            <Button type="submit">{approve ? "Revise and approve" : "Propose revision"}</Button>
            {can("plan:approve") && <label className="text-xs text-fg-muted"><input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} /> approve immediately</label>}
          </div>
        </form>
      )}
    </section>
  );
}

type TimeRow = { id: string; user_id: string; user_name: string | null; date: string; hours: number; note: string | null };
type TimeRes = { items: TimeRow[]; effort: TaskEffort; hours_per_day: number; can_log: boolean; window: { from: string; to: string } };

/** Effort of this task in man-days: the estimate, what is left, whether it counts, and the time people logged (with a quick Log time). */
function Effort({ d, projectId, canWrite, onChanged, setError }: { d: WorkItemDetail; projectId: string; canWrite: boolean; onChanged: () => Promise<void>; setError: (m: string | null) => void }) {
  const { me, can } = useAuth();
  const [t, setT] = useState<TimeRes | null>(null);
  const [date, setDate] = useState(today());
  const [hours, setHours] = useState("");
  const [note, setNote] = useState("");
  const [planned, setPlanned] = useState(d.effort_planned_md != null ? String(d.effort_planned_md) : "");
  const [left, setLeft] = useState(d.effort_remaining_md != null ? String(d.effort_remaining_md) : "");
  const load = useCallback(() => api<TimeRes>(`/projects/${projectId}/work-items/${d.id}/time`).then(setT).catch(() => setT(null)), [projectId, d.id]);
  useEffect(() => { void load(); }, [load, d.effort_planned_md, d.effort_remaining_md, d.status_category]);
  useEffect(() => { setPlanned(d.effort_planned_md != null ? String(d.effort_planned_md) : ""); setLeft(d.effort_remaining_md != null ? String(d.effort_remaining_md) : ""); }, [d.effort_planned_md, d.effort_remaining_md]);
  const e = t?.effort ?? d.effort;
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  async function saveEst() {
    setError(null);
    try { await api(`/projects/${projectId}/work-items/${d.id}`, { method: "PATCH", body: { effort_planned_md: num(planned), effort_remaining_md: num(left) } }); await onChanged(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not save the effort"); }
  }
  async function setCounts(v: boolean) {
    setError(null);
    try { await api(`/projects/${projectId}/work-items/${d.id}`, { method: "PATCH", body: { effort_counts: v ? 1 : 0 } }); await onChanged(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not change it"); }
  }
  async function log(ev: React.FormEvent) {
    ev.preventDefault(); setError(null);
    try { setT(await api<TimeRes>(`/projects/${projectId}/work-items/${d.id}/time`, { method: "POST", body: { date, hours: Number(hours), note: note.trim() || null } })); setHours(""); setNote(""); await onChanged(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not log the time"); }
  }
  async function remove(id: string) {
    setError(null);
    try { await api(`/projects/${projectId}/time/${id}`, { method: "DELETE" }); await load(); await onChanged(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not remove it"); }
  }
  const counts = e?.counts ?? true;
  const stat = (label: string, v: string, hint?: string, tone?: string) => <div className="rounded-ctl bg-surface-2 px-2 py-1.5" title={hint}><div className="text-[11px] text-fg-muted">{label}</div><div className={`text-sm font-semibold tabular-nums ${tone ?? ""}`}>{v}</div></div>;
  return (
    <section className="mb-6">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-primary">Effort (man-days)</h3>
        <label className="flex items-center gap-1.5 text-xs text-fg-muted"><input type="checkbox" disabled={!canWrite} checked={counts} onChange={(ev) => void setCounts(ev.target.checked)} />Counts for effort</label>
      </div>
      {!counts ? <p className="text-xs text-fg-muted">Left out of the project&rsquo;s effort (for example, work done by the customer). Tick &ldquo;Counts for effort&rdquo; to include it.</p> : <>
        {e && <div className="mb-2 grid grid-cols-4 gap-1.5">
          {stat("Planned", md(e.planned_md), "The estimate for this task")}
          {stat("Spent", md(e.actual_md), `Logged time ÷ ${t?.hours_per_day ?? 8} hours`)}
          {stat("Left", md(e.remaining_md), "The owner's estimate, or planned minus spent")}
          {stat("Forecast", md(e.forecast_md), "Spent + left", e.has_estimate && e.forecast_md > e.planned_md * 1.15 ? "text-danger" : e.has_estimate && e.forecast_md > e.planned_md * 1.05 ? "text-warning" : undefined)}
        </div>}
        {canWrite && <div className="mb-3 grid grid-cols-[1fr_1fr_auto] items-end gap-2">
          <Label text="Planned (md)"><Input type="number" min={0} step={0.5} value={planned} onChange={(ev) => setPlanned(ev.target.value)} placeholder="e.g. 3" /></Label>
          <Label text="Left (md)"><Input type="number" min={0} step={0.5} value={left} onChange={(ev) => setLeft(ev.target.value)} placeholder={e ? `${md(Math.max((e.planned_md || 0) - (e.actual_md || 0), 0))} by default` : ""} /></Label>
          <Button variant="ghost" onClick={() => void saveEst()} disabled={planned === (d.effort_planned_md != null ? String(d.effort_planned_md) : "") && left === (d.effort_remaining_md != null ? String(d.effort_remaining_md) : "")}>Save</Button>
        </div>}
        {t?.can_log && <form onSubmit={log} className="mb-3 grid grid-cols-[auto_5rem_1fr_auto] items-end gap-2 rounded-ctl border border-line bg-surface-2 p-2">
          <Label text="Day"><Input type="date" required min={t.window.from} max={t.window.to} value={date} onChange={(ev) => setDate(ev.target.value)} /></Label>
          <Label text="Hours"><Input type="number" required min={0.25} max={24} step={0.25} value={hours} onChange={(ev) => setHours(ev.target.value)} /></Label>
          <Label text="What was done (optional)"><Input maxLength={300} value={note} onChange={(ev) => setNote(ev.target.value)} /></Label>
          <Button type="submit" disabled={!(Number(hours) > 0)}>Log time</Button>
        </form>}
        {t && t.items.length > 0 ? (
          <ul className="max-h-48 divide-y divide-line overflow-auto text-xs">
            {t.items.map((r) => <li key={r.id} className="flex items-center gap-2 py-1"><span className="w-20 shrink-0 tabular-nums text-fg-muted">{fmt(r.date)}</span><span className="w-28 shrink-0 truncate">{r.user_name}</span><span className="w-12 shrink-0 text-right font-medium tabular-nums">{r.hours} h</span><span className="min-w-0 flex-1 truncate text-fg-muted">{r.note}</span>
              {(r.user_id === me?.id || can("plan:approve")) && <button type="button" onClick={() => void remove(r.id)} className="shrink-0 text-fg-subtle hover:text-danger" aria-label={`Remove ${r.hours} hours on ${r.date}`}>✕</button>}</li>)}
          </ul>
        ) : <p className="text-xs text-fg-muted">No time logged yet.{t?.can_log ? " Log it above, or week by week in My tasks → Timesheet." : ""}</p>}
      </>}
    </section>
  );
}

/** Records tied to this task from other tabs: delivery items, UAT cases, pending items, activities and the rest. They are linked from their own screens. */
function LinkedRecords({ d, projectId }: { d: WorkItemDetail; projectId: string }) {
  const list = d.linked_records ?? [];
  return (
    <section className="mb-6">
      <h3 className="mb-1 text-sm font-semibold text-primary">Linked records ({list.length})</h3>
      {list.length === 0 ? <p className="text-xs text-fg-muted">Nothing is linked to this task yet. Link a delivery item, UAT case or pending item to it from its own screen.</p> : (
        <ul className="divide-y divide-line text-xs">
          {list.map((r) => (
            <li key={`${r.type}-${r.id}`} className="flex items-center justify-between gap-2 py-1.5">
              <span className="min-w-0 truncate"><span className="mr-1 text-fg-subtle">{r.label} ›</span>{r.title}</span>
              <a className="shrink-0 text-primary underline" href={`/projects/${projectId}?tab=${encodeURIComponent(r.tab)}`}>{r.tab}</a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Dependencies({ d, projectId, canWrite, onChanged, setError }: { d: WorkItemDetail; projectId: string; canWrite: boolean; onChanged: () => Promise<void>; setError: (m: string | null) => void }) {
  const [options, setOptions] = useState<WorkItem[]>([]);
  const [q, setQ] = useState("");
  const [pick, setPick] = useState("");
  useEffect(() => { if (q.length >= 2) api<{ items: WorkItem[] }>(`/projects/${projectId}/work-items${qs({ q, size: 30 })}`).then((r) => setOptions(r.items.filter((i) => i.id !== d.id))).catch(() => {}); else setOptions([]); }, [q, projectId, d.id]);
  async function add() {
    try { setError(null); await api(`/projects/${projectId}/work-items/${d.id}/dependencies`, { method: "POST", body: { predecessor_id: pick } }); setPick(""); setQ(""); await onChanged(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not add dependency"); }
  }
  async function remove(id: string) {
    try { await api(`/projects/${projectId}/dependencies/${id}`, { method: "DELETE" }); await onChanged(); } catch (err) { setError(err instanceof Error ? err.message : "Could not remove"); }
  }
  return (
    <section className="mb-6">
      <h3 className="mb-1 text-sm font-semibold text-primary">Dependencies</h3>
      <div className="grid grid-cols-2 gap-4 text-xs">
        <div><div className="mb-1 font-medium text-fg-muted">Waits for</div>{d.predecessors.length === 0 && <div className="text-fg-muted">nothing</div>}{d.predecessors.map((p) => <div key={p.id} className="flex justify-between gap-1 py-0.5"><span>{p.title}</span>{canWrite && <button className="text-danger" onClick={() => remove(p.id)}>✕</button>}</div>)}</div>
        <div><div className="mb-1 font-medium text-fg-muted">Blocks</div>{d.successors.length === 0 && <div className="text-fg-muted">nothing</div>}{d.successors.map((p) => <div key={p.id} className="py-0.5">{p.title}</div>)}</div>
      </div>
      {canWrite && (
        <div className="mt-2 flex items-end gap-2">
          <Label text="Add a predecessor (type 2+ letters)"><Input value={q} onChange={(e) => setQ(e.target.value)} /></Label>
          <Select value={pick} onChange={(e) => setPick(e.target.value)} className="max-w-56"><option value="">Select…</option>{options.map((o) => <option key={o.id} value={o.id}>{o.title.slice(0, 60)}</option>)}</Select>
          <Button disabled={!pick} onClick={add}>Add</Button>
        </div>
      )}
    </section>
  );
}

export function FlexFields({ entity, id, canWrite, setError }: { entity: string; id: string; canWrite: boolean; setError: (m: string | null) => void }) {
  const [fields, setFields] = useState<Flex[] | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    api<Flex[]>(`/custom-field-values/${entity}/${id}`).then((f) => { setFields(f); setVals(Object.fromEntries(f.map((x) => [x.definition_id, x.value ?? ""]))); }).catch(() => setFields([]));
  }, [entity, id]);
  if (!fields || fields.length === 0) return null;
  async function save() {
    setError(null); setSaved(false);
    try { await api(`/custom-field-values/${entity}/${id}`, { method: "PUT", body: { values: Object.entries(vals).map(([definition_id, value]) => ({ definition_id, value })) } }); setSaved(true); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not save"); }
  }
  return (
    <section className="mb-6">
      <h3 className="mb-1 text-sm font-semibold text-primary">Custom fields</h3>
      <div className="grid grid-cols-2 gap-3">
        {fields.map((f) => (
          <Label key={f.definition_id} text={f.label + (f.is_required ? " *" : "")}>
            {f.field_type === "dropdown" ? (
              <Select disabled={!canWrite} value={vals[f.definition_id] ?? ""} onChange={(e) => setVals((s) => ({ ...s, [f.definition_id]: e.target.value }))}><option value="">—</option>{(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</Select>
            ) : (
              <Input disabled={!canWrite} type={f.field_type === "date" ? "date" : "text"} value={vals[f.definition_id] ?? ""} onChange={(e) => setVals((s) => ({ ...s, [f.definition_id]: e.target.value }))} />
            )}
          </Label>
        ))}
      </div>
      {canWrite && <div className="mt-2 flex items-center gap-3"><Button onClick={save}>Save custom fields</Button>{saved && <span className="text-xs text-success">Saved</span>}</div>}
    </section>
  );
}


type Person = { id: string; full_name: string; email: string; designation: string | null; account_type: string; level?: string | null; assignable?: boolean };
type AssignRow = { user_id: string; full_name: string; role: "owner" | "helper" };

/** The assign grid: one row per team member, one owner and any number of helpers. Every tick is saved at once. */
export function Assignees({ d, projectId, canWrite, onChanged, setError }: { d: { id: string }; projectId: string; canWrite: boolean; onChanged: () => Promise<void> | void; setError: (m: string | null) => void }) {
  const [team, setTeam] = useState<Person[] | null>(null);
  const [hasTeam, setHasTeam] = useState(true);
  const router = useRouter();
  const [rows, setRows] = useState<AssignRow[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => {
    api<{ team: Person[]; assignees: AssignRow[]; has_team?: boolean }>(`/projects/${projectId}/work-items/${d.id}/assignees`).then((r) => { setTeam(r.team); setRows(r.assignees); setHasTeam(r.has_team ?? true); }).catch((e) => { setTeam([]); setError(e instanceof Error ? e.message : "Could not load the team"); });
  }, [projectId, d.id, setError]);
  const owner = rows.find((r) => r.role === "owner")?.user_id ?? null;
  const helpers = rows.filter((r) => r.role === "helper").map((r) => r.user_id);

  async function save(nextOwner: string | null, nextHelpers: string[]) {
    setBusy(true); setError(null);
    try {
      const r = await api<{ team: Person[]; assignees: AssignRow[] }>(`/projects/${projectId}/work-items/${d.id}/assignees`, { method: "PUT", body: { owner_user_id: nextOwner, helper_user_ids: nextHelpers } });
      setRows(r.assignees); toast.ok("Assignment saved"); await onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save the assignment"); } finally { setBusy(false); }
  }
  const setOwner = (id: string | null) => save(id, helpers.filter((h) => h !== id));
  const toggleHelper = (id: string) => save(owner, helpers.includes(id) ? helpers.filter((h) => h !== id) : [...helpers, id]);

  const onTask = new Set(rows.map((r) => r.user_id));
  const list = (team ?? []).filter((p) => p.assignable || onTask.has(p.id)).filter((p) => !q || `${p.full_name} ${p.designation ?? ""} ${p.level ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="mb-6" aria-labelledby="assign-h">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h3 id="assign-h" className="text-sm font-semibold text-primary">Assign</h3>
        {team && team.length > 6 && <Input aria-label="Find a person" className="max-w-48" placeholder="Find a person" value={q} onChange={(e) => setQ(e.target.value)} />}
      </div>
      <p className="mb-2 text-xs text-fg-muted">One owner is accountable for the task; helpers work on it. You can assign people on the project hierarchy who are below you (see the Hierarchy tab).</p>
      {team === null ? <p className="text-sm text-fg-muted">Loading the team…</p> : !hasTeam && list.length === 0 ? (
        <div className="rounded-ctl border border-warning/30 bg-warning-soft p-3 text-sm text-warning">
          <p className="font-medium">This project has no hierarchy team, so there is nobody to assign yet.</p>
          <p className="mt-0.5">Choose the team that works on this project. Its people get access, and you can then hand tasks down its levels.</p>
          <button type="button" className="mt-2 rounded-ctl bg-primary px-3 py-1.5 text-sm font-medium text-white" onClick={() => router.push(`/projects/${projectId}?tab=Hierarchy`)}>Choose the team</button>
        </div>
      ) : team.length === 0 ? <p className="rounded-ctl border border-dashed border-line-strong p-3 text-sm text-fg-muted">This project has no people yet. Add them on the Hierarchy tab.</p> : list.length === 0 ? <p className="rounded-ctl border border-dashed border-line-strong p-3 text-sm text-fg-muted">You can assign people below you on the project hierarchy, and nobody is there yet. Place them on the Hierarchy tab.</p> : (
        <div className="max-h-64 overflow-y-auto rounded-lg border border-line">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-surface-2 text-xs uppercase text-fg-muted"><tr><th className="px-3 py-1.5 font-medium">Person</th><th className="px-3 py-1.5 text-center font-medium">Owner</th><th className="px-3 py-1.5 text-center font-medium">Helper</th></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id} className="border-t border-line">
                  <td className="px-3 py-1.5"><div className="font-medium">{p.full_name}</div><div className="text-xs text-fg-muted">{p.designation ?? p.account_type}{p.level ? ` · ${p.level}` : ""}</div></td>
                  <td className="px-3 py-1.5 text-center"><input type="radio" name={`owner-${d.id}`} aria-label={`${p.full_name} is the owner`} disabled={!canWrite || busy} checked={owner === p.id} onChange={() => void setOwner(p.id)} onClick={() => { if (owner === p.id && canWrite && !busy) void setOwner(null); }} className="size-4 accent-blue-900" /></td>
                  <td className="px-3 py-1.5 text-center"><input type="checkbox" aria-label={`${p.full_name} is a helper`} disabled={!canWrite || busy || owner === p.id} checked={helpers.includes(p.id)} onChange={() => void toggleHelper(p.id)} className="size-4 accent-blue-900" /></td>
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan={3} className="px-3 py-3 text-center text-fg-muted">Nobody matches.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}


type SubRow = { id: string; title: string; status_raw: string | null; effective_finish: string | null; is_overdue: boolean; is_closed: boolean; assignees?: { full_name: string; role: string }[]; responsible_user_name?: string | null };

/** The tasks under a milestone, or the sub-tasks under a task. Click one to open it; add more right here. */
function SubTasks({ d, projectId, canWrite, onChanged, onOpen, setError }: { d: WorkItemDetail; projectId: string; canWrite: boolean; onChanged: () => Promise<void> | void; onOpen?: (id: string) => void; setError: (m: string | null) => void }) {
  const [rows, setRows] = useState<SubRow[] | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const load = useCallback(() => api<{ items: SubRow[] }>(`/projects/${projectId}/work-items${qs({ parent_id: d.id, size: 200, as_of: today() })}`).then((r) => setRows(r.items)).catch(() => setRows([])), [projectId, d.id]);
  useEffect(() => { void load(); }, [load]);
  const noun = d.kind === "milestone" ? "task" : "sub-task";

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true); setError(null);
    try {
      await api(`/projects/${projectId}/work-items`, { method: "POST", body: { title: title.trim(), kind: "task", parent_id: d.id, phase_id: d.phase_id, product_id: d.product_id, status: "not_started" } });
      setTitle(""); toast.ok(`${noun[0].toUpperCase()}${noun.slice(1)} added`); await load(); await onChanged();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not add"); } finally { setBusy(false); }
  }

  return (
    <section className="mb-6" aria-labelledby="sub-h">
      <h3 id="sub-h" className="mb-1 text-sm font-semibold text-primary">{d.kind === "milestone" ? "Tasks under this milestone" : "Sub-tasks"} {rows ? <span className="font-normal text-fg-muted">({rows.length})</span> : null}</h3>
      {rows === null ? <p className="text-sm text-fg-muted">Loading…</p> : rows.length === 0 ? <p className="rounded-ctl border border-dashed border-line-strong p-3 text-sm text-fg-muted">No {noun}s yet.{canWrite ? " Add the first one below." : ""}</p> : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-2 text-xs uppercase text-fg-muted"><tr><th className="px-3 py-1.5 font-medium">{noun[0].toUpperCase() + noun.slice(1)}</th><th className="px-3 py-1.5 font-medium">Assigned</th><th className="px-3 py-1.5 font-medium">Due</th><th className="px-3 py-1.5 font-medium">Status</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-line hover:bg-info-soft">
                  <td className="px-3 py-1.5">{onOpen ? <button type="button" className="text-left font-medium text-primary hover:underline" onClick={() => onOpen(r.id)}>{r.title}</button> : r.title}</td>
                  <td className="px-3 py-1.5 text-fg-muted">{r.assignees?.find((a) => a.role === "owner")?.full_name ?? r.responsible_user_name ?? "—"}</td>
                  <td className={`whitespace-nowrap px-3 py-1.5 ${r.is_overdue ? "text-danger" : ""}`}>{fmt(r.effective_finish)}</td>
                  <td className="px-3 py-1.5">{r.status_raw ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canWrite && (
        <form onSubmit={add} className="mt-2 flex gap-2">
          <Input aria-label={`New ${noun} title`} value={title} placeholder={`Add a ${noun}…`} onChange={(e) => setTitle(e.target.value)} />
          <Button type="submit" disabled={busy || !title.trim()}>Add {noun}</Button>
        </form>
      )}
    </section>
  );
}
