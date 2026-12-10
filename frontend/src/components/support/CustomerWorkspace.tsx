"use client";

import { FileSpreadsheet, GanttChart, Network, Pencil, Plus, Search, Table as TableIcon, Trash2, Upload, Users, X } from "lucide-react";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Combobox, Input, Select, Switch } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";
import {
  ENGAGEMENT, ISSUE_TYPE, opts, REPORT_PRIORITY, SIDE_LABEL, SOURCE_LABEL, SUPPORT_TYPE,
  type ColumnsConfig, type DeptRow, type Engagement, type Person, type Role, type SupportTask, type SupportType, type Workspace,
} from "@/lib/support";
import CompleteDialog from "./CompleteDialog";
import { AllocationImportDialog, IssueImportDialog } from "./ImportDialogs";
import SupportDashboard, { type DashFilter } from "./SupportDashboard";
import SupportGantt from "./SupportGantt";
import { ColumnsDialog, ColumnsIcon, SupportGrid, useSupportColumns } from "./SupportGrid";
import SupportTaskDialog from "./SupportTaskDialog";

const NONE = "__none";
type Choice = { id: string; name: string };
type People = { id: string; name: string; designation?: string | null; account_type?: string }[];

/** One customer's support work: its dashboard and support tasks (table or Gantt). The Hierarchy button opens the hierarchy screen:
 *  who holds each role, the departments the customer uses and the allocation, the same way a project opens its hierarchy. */
export default function CustomerWorkspace({ id }: { id: string }) {
  const [w, setW] = useState<Workspace | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [people, setPeople] = useState<People>([]);
  const [editDepts, setEditDepts] = useState(false);
  const [slot, setSlot] = useState<{ role: Role; dept: DeptRow | null } | null>(null);
  const [teamFor, setTeamFor] = useState<{ id: string; name: string } | null>(null);
  const [hier, setHierState] = useState(false);
  const [newTask, setNewTask] = useState(false);
  const [importing, setImporting] = useState<"issues" | "allocation" | null>(null);
  const [tick, setTick] = useState(0);
  const [dtick, setDtick] = useState(0);
  const [dash, setDash] = useState<DashFilter | null>(null);
  const load = useCallback(() => {
    setErr(null);
    api<Workspace>(`/support/customers/${id}`).then(setW).catch((e) => setErr(e instanceof Error ? e.message : "Could not load the customer"));
  }, [id]);
  useEffect(() => { load(); api<{ items: People }>("/my/adhoc/people").then((r) => setPeople(r.items)).catch(() => {}); }, [load]);
  useEffect(() => { if (new URLSearchParams(window.location.search).get("view") === "hierarchy") setHierState(true); }, []);
  const setHier = (h: boolean) => {
    setHierState(h);
    try { const u = new URL(window.location.href); if (h) u.searchParams.set("view", "hierarchy"); else u.searchParams.delete("view"); window.history.replaceState(window.history.state, "", u); } catch { /* optional */ }
  };
  const refresh = () => { setTick((t) => t + 1); load(); };

  if (err) return <PageContainer title="Customer" breadcrumbs={[{ label: "Customer Hub", href: "/customers" }, { label: "Details" }]}><ErrorState description={err} onRetry={load} /></PageContainer>;
  if (!w) return <PageContainer title="Customer" breadcrumbs={[{ label: "Customer Hub", href: "/customers" }, { label: "Details" }]}><Skeleton className="h-96" /></PageContainer>;
  const c = w.customer;
  const active = w.roles.filter((r) => r.is_active);
  const sides = (["support", "implementation", "management"] as const).map((s) => [s, active.filter((r) => r.side === s)] as const).filter(([, l]) => l.length);
  const tags = [c.engagement && ENGAGEMENT[c.engagement].label, c.support_type && `${SUPPORT_TYPE[c.support_type]} support`, c.report_priority && `Report priority ${REPORT_PRIORITY[c.report_priority]}`].filter(Boolean).join(" · ");
  const staff = people.filter((p) => p.account_type !== "customer");

  return (
    <PageContainer title={c.name} description={`${c.code}${tags ? ` · ${tags}` : ""} · ${w.open_tasks} open support task${w.open_tasks === 1 ? "" : "s"}`}
      breadcrumbs={[{ label: "Customer Hub", href: "/customers" }, ...(hier ? [{ label: c.name, href: `/customers/${c.id}` }, { label: "Hierarchy" }] : [{ label: c.name }])]}
      actions={<>
        {w.can_edit && <Button variant="ghost" onClick={() => setImporting("allocation")}><FileSpreadsheet className="size-4" aria-hidden="true" />Import allocation</Button>}
        <Button variant="secondary" onClick={() => setImporting("issues")}><Upload className="size-4" aria-hidden="true" />Import issues</Button>
        <Button variant={hier ? "primary" : "secondary"} onClick={() => setHier(!hier)} aria-pressed={hier}><Network className="size-4" aria-hidden="true" />Hierarchy</Button>
        <Button onClick={() => setNewTask(true)}><Plus className="size-4" aria-hidden="true" />Add task</Button>
      </>}>
      {!c.engagement && w.can_edit && <p className="mb-4 rounded-ctl bg-warning-soft px-4 py-2 text-small text-warning">This customer is not tagged as Implementation or Support yet. Set it, with its support type and report priority, in <Link href={`/masters?customer=${c.id}`} className="font-semibold underline">Masters › Customers</Link>.</p>}

      {hier ? (
        <>
          <button type="button" onClick={() => setHier(false)} className="mb-4 inline-flex h-10 items-center gap-1.5 rounded-btn border-[1.5px] border-line-strong bg-surface px-4 text-small font-medium text-fg transition-colors hover:bg-surface-2">← Back to support tasks</button>
          <Hierarchy w={w} onSetup={() => document.getElementById("allocation")?.scrollIntoView({ behavior: "smooth" })} />

          {/* departments */}
          <section className="mb-6 overflow-hidden rounded-card border border-line bg-surface">
            <header className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
              <h2 className="text-body font-semibold">Departments</h2><span className="text-small text-fg-muted">What the customer uses, and whether each is in implementation or support</span>
              {w.can_edit && <Button size="sm" variant="secondary" className="ml-auto" onClick={() => setEditDepts(true)}><Pencil className="size-4" aria-hidden="true" />Edit departments</Button>}
            </header>
            {w.departments.length === 0 ? <EmptyState className="py-8" title="No departments yet" description="Add the departments this customer uses, such as Base, ERP, PLM, PPC or Finance." actionLabel={w.can_edit ? "Add departments" : undefined} onAction={() => setEditDepts(true)} /> : (
              <div className="overflow-x-auto"><table className="w-full text-small">
                <thead className="border-b border-line bg-surface-2 text-left text-caption uppercase tracking-wide text-fg-muted"><tr><th className="px-4 py-2">Department</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Support type</th><th className="px-4 py-2">Report priority</th><th className="px-4 py-2">Team</th><th className="px-4 py-2">Projects</th><th className="px-4 py-2 text-right">Open tasks</th></tr></thead>
                <tbody className="divide-y divide-line">{w.departments.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-2.5 font-medium">{d.department.name}</td>
                    <td className="px-4 py-2.5"><Badge tone={ENGAGEMENT[d.engagement].tone}>{ENGAGEMENT[d.engagement].label}</Badge></td>
                    <td className="px-4 py-2.5">{d.support_type ? SUPPORT_TYPE[d.support_type] : "–"}</td>
                    <td className="px-4 py-2.5">{d.report_priority ? REPORT_PRIORITY[d.report_priority] : "–"}</td>
                    <td className="px-4 py-2.5">{d.team ? <span className="inline-flex items-center gap-2">{d.team.name}{w.can_edit && <button type="button" className="text-caption text-primary hover:underline" onClick={() => setTeamFor({ id: d.team!.id, name: d.team!.name ?? "Team" })}>team defaults</button>}</span> : <span className="text-fg-subtle">People named directly</span>}</td>
                    <td className="px-4 py-2.5">{d.projects.length ? d.projects.map((p) => <Link key={p.id} href={`/projects/${p.id}`} className="mr-2 text-primary hover:underline">{p.code}</Link>) : d.engagement === "implementation" ? <span className="text-fg-subtle">None linked</span> : "–"}</td>
                    <td className="px-4 py-2.5 text-right tabular">{d.open_tasks || "–"}{d.overdue_tasks > 0 && <span className="ml-1 text-danger">({d.overdue_tasks} late)</span>}</td>
                  </tr>))}</tbody>
              </table></div>
            )}
          </section>

          {/* allocation grid */}
          {w.departments.length > 0 && (
            <section id="allocation" className="mb-6 scroll-mt-4 overflow-hidden rounded-card border border-line bg-surface">
              <header className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
                <h2 className="text-body font-semibold">Allocation</h2>
                <span className="text-small text-fg-muted">Who holds each role. Click a cell to change it. A person named for a department wins over one named for the whole customer, who wins over the team&rsquo;s default.</span>
                <span className="ml-auto flex flex-wrap gap-3 text-caption text-fg-muted"><Legend k="dedicated" /><Legend k="customer" /><Legend k="team" /></span>
              </header>
              <div className="overflow-x-auto"><table className="w-full text-small">
                <thead className="border-b border-line bg-surface-2 text-left text-caption text-fg-muted"><tr><th className="sticky left-0 z-[1] bg-surface-2 px-4 py-2">Role</th><th className="px-3 py-2">Whole customer</th>{w.departments.map((d) => <th key={d.id} className="px-3 py-2">{d.department.name}</th>)}</tr></thead>
                <tbody>{sides.map(([side, list]) => (
                  <Fragment key={side}>
                    <tr className="bg-surface-2/60"><td colSpan={w.departments.length + 2} className="px-4 py-1.5 text-caption font-semibold uppercase tracking-wide text-fg-muted">{SIDE_LABEL[side]}</td></tr>
                    {list.map((r) => (
                      <tr key={r.id} className="border-t border-line">
                        <td className="sticky left-0 z-[1] bg-surface px-4 py-2"><div className="font-medium">{r.name}</div><div className="text-caption text-fg-muted">{r.function} · level {r.level}</div></td>
                        <SlotCell person={w.customer_slots[r.id] ?? null} source={w.customer_slots[r.id] ? "customer" : null} canEdit={w.can_edit} onClick={() => setSlot({ role: r, dept: null })} />
                        {w.departments.map((d) => { const s = d.slots[r.id]; return <SlotCell key={d.id} person={s?.user ?? null} source={s?.source ?? null} canEdit={w.can_edit} onClick={() => setSlot({ role: r, dept: d })} />; })}
                      </tr>
                    ))}
                  </Fragment>
                ))}</tbody>
              </table></div>
            </section>
          )}

          {w.projects.length > 0 && (
            <section className="mb-6 overflow-hidden rounded-card border border-line bg-surface">
              <header className="border-b border-line px-5 py-3"><h2 className="text-body font-semibold">Implementation projects</h2></header>
              <ul className="divide-y divide-line">{w.projects.map((p) => <li key={p.id} className="flex items-center gap-3 px-5 py-2.5"><Badge tone="brand">{p.code}</Badge><Link href={`/projects/${p.id}`} className="font-medium text-primary hover:underline">{p.name}</Link><span className="ml-auto text-small text-fg-muted">{p.status}</span></li>)}</ul>
            </section>
          )}
        </>
      ) : (
        <>
          <SupportDashboard customerId={c.id} tick={tick + dtick} onPick={(f) => { setDash(f); document.getElementById("support-tasks")?.scrollIntoView({ behavior: "smooth" }); }} />
          <div id="support-tasks" className="scroll-mt-4" />
          <TasksPanel w={w} staff={staff} tick={tick} dash={dash} onDash={setDash} onTouched={() => setDtick((n) => n + 1)} onChange={load} />
        </>
      )}

      {newTask && <SupportTaskDialog task={null} customer={{ id: c.id, name: c.name }} departments={w.departments.map((d) => d.department)} onClose={() => setNewTask(false)} onSaved={() => { setNewTask(false); setHier(false); refresh(); }} />}
      {importing === "issues" && <IssueImportDialog customer={{ id: c.id, name: c.name }} departments={w.departments.map((d) => d.department)} roles={active} onClose={() => setImporting(null)} onDone={() => { setImporting(null); setHier(false); refresh(); }} />}
      {importing === "allocation" && <AllocationImportDialog customer={{ id: c.id, name: c.name }} onClose={() => setImporting(null)} onDone={() => { setImporting(null); refresh(); }} />}

      {editDepts && <DeptsDialog w={w} onClose={() => setEditDepts(false)} onSaved={(nw) => { setW(nw); setEditDepts(false); }} />}
      {slot && <SlotDialog w={w} role={slot.role} dept={slot.dept} people={people} onClose={() => setSlot(null)} onSaved={(nw) => { setW(nw); setSlot(null); }} />}
      {teamFor && <TeamDefaultsDialog team={teamFor} roles={active} people={people} onClose={() => setTeamFor(null)} onSaved={() => { setTeamFor(null); load(); }} />}
    </PageContainer>
  );
}

const EMPTY_COLS: ColumnsConfig = { columns: [], layout: { labels: {}, hidden: [] } };

/** The customer's support tasks: filters, and the tasks as a configurable table or a Gantt chart. `dash` is the filter picked by clicking a number on the dashboard above. */
function TasksPanel({ w, staff, tick, dash, onDash, onTouched, onChange }: {
  w: Workspace; staff: People; tick: number; dash: DashFilter | null; onDash: (f: DashFilter | null) => void; onTouched: () => void; onChange: () => void;
}) {
  const toast = useToast();
  const [items, setItems] = useState<SupportTask[] | null>(null);
  const [cfg, setCfg] = useState<ColumnsConfig>(EMPTY_COLS);
  const [view, setView] = useState<"table" | "gantt">("table");
  const [done, setDone] = useState(false);
  const [q, setQ] = useState("");
  const [dept, setDept] = useState(NONE);
  const [type, setType] = useState(NONE);
  const [edit, setEdit] = useState<SupportTask | null>(null);
  const [completing, setCompleting] = useState<SupportTask | null>(null);
  const [colsOpen, setColsOpen] = useState(false);
  const all = dash?.all || done;
  const load = useCallback(() => {
    api<{ items: SupportTask[] }>(`/support/tasks?customer_id=${w.customer.id}&open_only=${!all}`).then((r) => setItems(r.items)).catch(() => setItems([]));
  }, [w.customer.id, all]);
  useEffect(() => { load(); }, [load, tick]);
  useEffect(() => { api<ColumnsConfig>(`/support/customers/${w.customer.id}/columns`).then(setCfg).catch(() => {}); }, [w.customer.id]);
  useEffect(() => { try { if (localStorage.getItem("wfx.support.view") === "gantt") setView("gantt"); } catch { /* optional */ } }, []);
  const pickView = (v: "table" | "gantt") => { setView(v); try { localStorage.setItem("wfx.support.view", v); } catch { /* optional */ } };

  const roles = useMemo(() => w.roles.filter((r) => r.is_active), [w.roles]);
  const depts = useMemo(() => w.departments.map((d) => d.department), [w.departments]);
  const staffOpts = useMemo(() => staff.map((p) => ({ id: p.id, name: p.name })), [staff]);
  const colsApi = useSupportColumns(roles, depts, staffOpts, cfg);

  const shown = useMemo(() => (items ?? []).filter((t) => {
    if (dept !== NONE && t.department?.id !== dept) return false;
    if (type !== NONE && t.issue_type !== type) return false;
    if (q.trim() && !`${t.external_ref ?? ""} ${t.ref} ${t.title} ${t.remarks ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())) return false;
    if (dash) {
      if (dash.issue_types && (!t.issue_type || !dash.issue_types.includes(t.issue_type))) return false;
      if (dash.raised_by && (t.raised_by ?? "impl") !== dash.raised_by) return false;
      if (dash.pending_with && t.pending_with !== dash.pending_with) return false;
      if (dash.assigned_team && t.assigned_team !== dash.assigned_team) return false;
      if (dash.status && t.status !== dash.status) return false;
    }
    return true;
  }), [items, dept, type, q, dash]);

  const replace = (t: SupportTask) => setItems((l) => (l ?? []).map((x) => (x.id === t.id ? t : x)));
  async function patch(t: SupportTask, body: Record<string, unknown>) {
    try { replace(await api<SupportTask>(`/support/tasks/${t.id}`, { method: "PATCH", body })); onTouched(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not save"); }
  }
  async function reopen(t: SupportTask) {
    if (!window.confirm(`Reopen ${t.external_ref ?? t.ref}? Its actual finish date is cleared; the proof stays attached.`)) return;
    await patch(t, { status: "open" });
    if (!done) load();
    onChange();
  }
  const move = (from: string, to: string) => {
    const keys = colsApi.all.map((c) => c.key);
    const i = keys.indexOf(from), j = keys.indexOf(to);
    if (i < 0 || j < 0) return;
    keys.splice(j, 0, keys.splice(i, 1)[0]);
    colsApi.saveOrder(keys);
  };

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="View" className="inline-flex rounded-ctl border border-line bg-surface-2 p-1">
          {([["table", "Table", TableIcon], ["gantt", "Gantt", GanttChart]] as const).map(([k, l, I]) => <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => pickView(k)} className={cn("inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-small font-medium", view === k ? "bg-brand text-brand-on shadow-soft" : "text-fg-muted hover:text-fg")}><I className="size-4" aria-hidden="true" />{l}</button>)}
        </div>
        <div className="relative w-64"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" /><Input aria-label="Search tasks" placeholder="Issue ID, description, remarks" value={q} onChange={(e) => setQ(e.target.value)} className="h-9 pl-9" /></div>
        <Select aria-label="Department" className="h-9 w-56" value={dept} onValueChange={setDept} options={[{ value: NONE, label: "Every department" }, ...depts.map((d) => ({ value: d.id, label: d.name }))]} />
        <Select aria-label="Issue type" className="h-9 w-56" value={type} onValueChange={setType} options={[{ value: NONE, label: "Every issue type" }, ...opts(ISSUE_TYPE)]} />
        <Switch label="Show completed" checked={done} onCheckedChange={setDone} />
        {view === "table" && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setColsOpen(true)}><ColumnsIcon className="size-4" aria-hidden="true" />Columns{colsApi.custom ? " (yours)" : ""}</Button>}
      </div>
      {dash && (
        <div className="mb-3 inline-flex items-center gap-2 rounded-chip bg-brand-soft px-3 py-1 text-small text-brand-fg">
          From the dashboard: <b>{dash.label}</b>
          <button type="button" aria-label="Clear the dashboard filter" onClick={() => onDash(null)} className="rounded-full p-0.5 hover:bg-brand/20"><X className="size-3.5" /></button>
        </div>
      )}
      {!items ? <Skeleton className="h-72" /> : items.length === 0 ? <EmptyState title={done ? "No support tasks yet" : "No open support tasks"} description="Add a task, or import issues by their issue ID." /> : view === "table" ? (
        <>
          <SupportGrid tasks={shown} cols={colsApi.shown} onPatch={patch} onOpen={setEdit} onComplete={setCompleting} onReopen={(t) => void reopen(t)} onMove={move} />
          <p className="mt-2 text-caption text-fg-muted">{shown.length} of {items.length} task{items.length === 1 ? "" : "s"}. Click a cell to change it, double-click a row to open the task, drag a header to move its column. Tick a task to complete it with its proof.</p>
        </>
      ) : <SupportGantt tasks={shown} onPatch={patch} onOpen={setEdit} />}

      {edit && <SupportTaskDialog task={edit} customer={{ id: w.customer.id, name: w.customer.name }} departments={depts} onClose={() => setEdit(null)} onSaved={(t) => { setEdit(null); replace(t); onTouched(); onChange(); }} />}
      {completing && <CompleteDialog task={completing} onCancel={() => setCompleting(null)} onDone={(t) => { setCompleting(null); if (done) replace(t); else setItems((l) => (l ?? []).filter((x) => x.id !== t.id)); toast.success(`${t.external_ref ?? t.ref} completed on ${fmt(t.done_on ?? "")}.`); onTouched(); onChange(); }} />}
      {colsOpen && <ColumnsDialog all={colsApi.all} hidden={colsApi.hidden} cfg={cfg} canManage={w.can_edit} onHidden={colsApi.saveHidden} onOrder={colsApi.saveOrder} onReset={colsApi.reset}
        onSaveCfg={async (next) => { setCfg(await api<ColumnsConfig>(`/support/customers/${w.customer.id}/columns`, { method: "PUT", body: next })); load(); }} onClose={() => setColsOpen(false)} />}
    </>
  );
}

const TONE = { dedicated: "bg-brand-soft text-brand-fg", customer: "bg-info-soft text-info", team: "bg-surface-3 text-fg-muted" } as const;
function Legend({ k }: { k: keyof typeof TONE }) { return <span className="inline-flex items-center gap-1.5"><span className={cn("size-2.5 rounded-full", TONE[k])} />{SOURCE_LABEL[k]}</span>; }

function SlotCell({ person, source, canEdit, onClick }: { person: Person | null; source: keyof typeof TONE | null; canEdit: boolean; onClick: () => void }) {
  const body = person ? <span className={cn("inline-block max-w-44 truncate rounded-chip px-2 py-0.5 text-caption font-medium", TONE[source ?? "team"])} title={source ? SOURCE_LABEL[source] : undefined}>{person.name}</span> : <span className="text-fg-subtle">–</span>;
  return <td className="px-3 py-2">{canEdit ? <button type="button" onClick={onClick} className="rounded px-1 py-0.5 hover:bg-brand/[0.06] focus-visible:outline-none focus-visible:shadow-glow">{body}</button> : body}</td>;
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join("").toUpperCase();
const LEVEL_NAME: Record<number, string> = { 4: "Leadership", 3: "Account & success", 2: "Escalation & project management", 1: "Execution" };

/** The customer's support hierarchy as a chart, top (leadership) to bottom (execution), for one department or the whole customer.
 *  This is also the chain a late task climbs. */
function Hierarchy({ w, onSetup }: { w: Workspace; onSetup: () => void }) {
  const [sel, setSel] = useState<string>(w.departments[0]?.id ?? "whole");
  const d = w.departments.find((x) => x.id === sel) ?? null;
  const side = d?.engagement === "implementation" ? "implementation" : d ? "support" : null;
  const levels = useMemo(() => {
    const m = new Map<number, { role: Role; person: Person | null; source: keyof typeof TONE | null }[]>();
    for (const r of w.roles.filter((x) => x.is_active && (!side || x.side === side || x.side === "management"))) {
      const s = d ? d.slots[r.id] : null;
      const person = d ? s?.user ?? null : w.customer_slots[r.id] ?? null;
      m.set(r.level, [...(m.get(r.level) ?? []), { role: r, person, source: d ? s?.source ?? null : person ? "customer" : null }]);
    }
    return [...m.entries()].sort((a, b) => b[0] - a[0]);
  }, [w, d, side]);
  const filled = levels.reduce((a, [, l]) => a + l.filter((x) => x.person).length, 0);
  const chip = (on: boolean) => cn("rounded-chip border px-3 py-1 text-small font-medium transition-colors", on ? "border-brand bg-brand text-brand-on" : "border-line text-fg-muted hover:text-fg");

  return (
    <section className="mb-6 rounded-card border border-line bg-surface">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
        <h2 className="mr-2 text-body font-semibold">Hierarchy</h2>
        {w.departments.map((x) => (
          <button key={x.id} type="button" onClick={() => setSel(x.id)} aria-pressed={sel === x.id} className={chip(sel === x.id)}>
            {x.department.name}<span className="ml-1.5 opacity-75">· {ENGAGEMENT[x.engagement].label}</span>
          </button>
        ))}
        <button type="button" onClick={() => setSel("whole")} aria-pressed={sel === "whole"} className={chip(sel === "whole")}>Whole customer</button>
        <span className="ml-auto flex flex-wrap gap-3 text-caption text-fg-muted"><Legend k="dedicated" /><Legend k="customer" /><Legend k="team" /></span>
      </header>
      {d && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-line px-5 py-2 text-small text-fg-muted">
          {d.support_type && <span>Support type <b className="text-fg">{SUPPORT_TYPE[d.support_type]}</b></span>}
          {d.report_priority && <span>Report priority <b className="text-fg">{REPORT_PRIORITY[d.report_priority]}</b></span>}
          {d.team && <span>Team <b className="text-fg">{d.team.name}</b></span>}
          <span>{d.open_tasks} open task{d.open_tasks === 1 ? "" : "s"}{d.overdue_tasks ? `, ${d.overdue_tasks} late` : ""}</span>
        </div>
      )}
      {filled === 0 ? (
        <EmptyState className="py-10" title="Nobody allocated here yet" description="Name people for each role under Departments & allocation, or import the allocation sheet." actionLabel={w.can_edit ? "Set up the allocation" : undefined} onAction={onSetup} />
      ) : (
        <div className="overflow-x-auto px-5 py-6">
          <div className="mx-auto flex w-max min-w-full flex-col items-center">
            {levels.map(([lvl, list], i) => (
              <Fragment key={lvl}>
                {i > 0 && <div className="h-6 w-px bg-line-strong" aria-hidden="true" />}
                <div className="w-full">
                  <div className="mb-2 text-center text-caption font-semibold uppercase tracking-wide text-fg-muted">Level {lvl} · {LEVEL_NAME[lvl] ?? ""}</div>
                  <div className="flex flex-wrap justify-center gap-3">
                    {list.map(({ role, person, source }) => (
                      <div key={role.id} className={cn("w-52 rounded-ctl border p-3", person ? "border-line bg-surface-2" : "border-dashed border-line bg-surface")}>
                        <div className="flex items-center gap-2.5">
                          <span className={cn("grid size-9 shrink-0 place-items-center rounded-full text-caption font-bold", person ? TONE[source ?? "team"] : "bg-surface-3 text-fg-subtle")} aria-hidden="true">{person ? initials(person.name) : "?"}</span>
                          <div className="min-w-0">
                            <div className={cn("truncate text-small font-semibold", !person && "font-normal italic text-fg-subtle")} title={person?.name}>{person?.name ?? "Nobody"}</div>
                            <div className="truncate text-caption text-fg-muted" title={role.name}>{role.name}</div>
                          </div>
                        </div>
                        {person && source && <div className="mt-2 text-[11px] text-fg-muted">{SOURCE_LABEL[source]}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              </Fragment>
            ))}
          </div>
          <p className="mt-6 text-center text-caption text-fg-muted">A support task that runs late moves up this chain, one level at a time.</p>
        </div>
      )}
    </section>
  );
}

type DeptDraft = { department_id: string; engagement: Engagement; support_type: SupportType | typeof NONE; team_id: string };
function DeptsDialog({ w, onClose, onSaved }: { w: Workspace; onClose: () => void; onSaved: (w: Workspace) => void }) {
  const toast = useToast();
  const [all, setAll] = useState<Choice[]>([]);
  const [teams, setTeams] = useState<Choice[]>([]);
  const [rows, setRows] = useState<DeptDraft[]>(w.departments.map((d) => ({ department_id: d.department.id, engagement: d.engagement, support_type: d.support_type ?? NONE, team_id: d.team?.id ?? NONE })));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ items: { id: string; name: string; status: string }[] }>("/departments?size=200").then((r) => setAll(r.items.filter((d) => d.status !== "INACTIVE"))).catch(() => {});
    api<{ items: Choice[] }>("/support/teams").then((r) => setTeams(r.items)).catch(() => {});
  }, []);
  const used = new Set(rows.map((r) => r.department_id));
  const set = (i: number, p: Partial<DeptDraft>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  async function save() {
    if (rows.some((r) => !r.department_id)) { toast.error("Pick a department on every row, or remove the empty row."); return; }
    setBusy(true);
    try {
      onSaved(await api<Workspace>(`/support/customers/${w.customer.id}/departments`, { method: "PUT", body: { departments: rows.map((r) => ({ department_id: r.department_id, engagement: r.engagement, support_type: r.support_type === NONE ? null : r.support_type, team_id: r.team_id === NONE ? null : r.team_id })) } }));
      toast.success("Departments saved.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  const removed = w.departments.filter((d) => !used.has(d.department.id));
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title={`Departments of ${w.customer.name}`} description="The departments come from Masters > Departments. Add Base, ERP, PLM, PPC and the like there first if they are missing." className="max-w-3xl">
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1.2fr)_auto] items-center gap-2">
              <Select aria-label="Department" value={r.department_id || undefined} placeholder="Department" onValueChange={(v) => set(i, { department_id: v })} options={all.map((d) => ({ value: d.id, label: d.name, disabled: used.has(d.id) && d.id !== r.department_id }))} />
              <Select aria-label="Status" value={r.engagement} onValueChange={(v) => set(i, { engagement: v as Engagement })} options={opts(ENGAGEMENT)} />
              <Select aria-label="Support type" value={r.support_type} onValueChange={(v) => set(i, { support_type: v as SupportType })} options={[{ value: NONE, label: "No type" }, ...opts(SUPPORT_TYPE)]} />
              <Select aria-label="Team" value={r.team_id} onValueChange={(v) => set(i, { team_id: v })} options={[{ value: NONE, label: "No team" }, ...teams.map((t) => ({ value: t.id, label: t.name }))]} />
              <Button variant="ghost" size="icon-sm" aria-label="Remove department" onClick={() => setRows(rows.filter((_, k) => k !== i))}><Trash2 className="size-4" /></Button>
            </div>
          ))}
          <Button variant="secondary" size="sm" onClick={() => setRows([...rows, { department_id: "", engagement: "support", support_type: NONE, team_id: NONE }])}><Plus className="size-4" aria-hidden="true" />Add a department</Button>
          {removed.length > 0 && <p className="rounded-ctl bg-warning-soft px-3 py-2 text-small text-warning">Removing {removed.map((d) => d.department.name).join(", ")} also removes the people named for it. Its tasks stay, under the whole customer.</p>}
        </div>
        <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save departments</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function SlotDialog({ w, role, dept, people, onClose, onSaved }: { w: Workspace; role: Role; dept: DeptRow | null; people: People; onClose: () => void; onSaved: (w: Workspace) => void }) {
  const toast = useToast();
  const cur = dept ? (dept.slots[role.id]?.source === "dedicated" ? dept.slots[role.id]?.user : null) : w.customer_slots[role.id];
  const inherited = dept && dept.slots[role.id] && dept.slots[role.id].source !== "dedicated" ? dept.slots[role.id] : null;
  const [v, setV] = useState(cur?.id ?? NONE);
  const [busy, setBusy] = useState(false);
  const optsP = [{ value: NONE, label: dept ? "Nobody named here (inherit)" : "Nobody" }, ...people.filter((p) => p.account_type !== "customer").map((p) => ({ value: p.id, label: p.designation ? `${p.name} · ${p.designation}` : p.name }))];
  async function save() {
    setBusy(true);
    try {
      onSaved(await api<Workspace>(`/support/customers/${w.customer.id}/slots`, { method: "PUT", body: { slots: [{ role_id: role.id, department_id: dept?.department.id ?? null, user_id: v === NONE ? null : v }] } }));
      toast.success("Allocation saved.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title={`${role.name} · ${dept ? dept.department.name : "whole customer"}`} description={dept ? `The person named here works on ${w.customer.name}'s ${dept.department.name} only.` : `Applies to every department of ${w.customer.name} that has nobody named for this role.`} className="max-w-lg">
        <Combobox value={v} onValueChange={(x) => setV(x || NONE)} options={optsP} placeholder="Pick a person" searchPlaceholder="Search people" />
        {inherited?.user && <p className="mt-3 text-small text-fg-muted">Without a name here it is <b className="text-fg">{inherited.user.name}</b> ({SOURCE_LABEL[inherited.source].toLowerCase()}).</p>}
        <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function TeamDefaultsDialog({ team, roles, people, onClose, onSaved }: { team: { id: string; name: string }; roles: Role[]; people: People; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [vals, setVals] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ items: { id: string; slots: Record<string, Person | null> }[] }>("/support/teams").then((r) => {
      const t = r.items.find((x) => x.id === team.id);
      setVals(Object.fromEntries(roles.map((ro) => [ro.id, t?.slots[ro.id]?.id ?? NONE])));
    }).catch(() => setVals({}));
  }, [team.id, roles]);
  const optsP = [{ value: NONE, label: "Nobody" }, ...people.filter((p) => p.account_type !== "customer").map((p) => ({ value: p.id, label: p.name }))];
  async function save() {
    if (!vals) return;
    setBusy(true);
    try { await api(`/support/teams/${team.id}/slots`, { method: "PUT", body: { slots: roles.map((r) => ({ role_id: r.id, user_id: vals[r.id] === NONE ? null : vals[r.id] })) } }); toast.success("Team defaults saved. Every customer this team serves uses them where nobody is named."); onSaved(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title={`Defaults for ${team.name}`} description="Used for every customer department this team serves, unless someone is named there." className="max-w-xl">
        {!vals ? <Skeleton className="h-40" /> : (
          <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
            {roles.map((r) => <div key={r.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-center gap-3"><span className="text-small"><span className="font-medium">{r.name}</span><span className="block text-caption text-fg-muted">{r.function}</span></span><Combobox value={vals[r.id]} onValueChange={(x) => setVals({ ...vals, [r.id]: x || NONE })} options={optsP} placeholder="Nobody" searchPlaceholder="Search people" /></div>)}
          </div>
        )}
        <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}><Users className="size-4" aria-hidden="true" />Save defaults</Button></div>
      </DialogContent>
    </Dialog>
  );
}
