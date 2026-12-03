"use client";

import { AlertTriangle, CircleDot, Gavel, Lightbulb, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Kind = "risk" | "issue" | "decision" | "assumption";
type Item = { id: string; kind: Kind; title: string; description: string | null; status: string; impact: string | null; likelihood: string | null; score: number; owner_user_id: string | null; owner_name: string | null; due_date: string | null; overdue: boolean; response: string | null; work_item_id: string | null; task_title: string | null };
type Res = { items: Item[]; open_counts: Record<Kind, number>; statuses: Record<Kind, string[]> };
type Member = { id: string; full_name: string };
type Task = { id: string; title: string };

const KINDS: { key: Kind; label: string; plural: string; icon: typeof AlertTriangle; response: string; tone: string }[] = [
  { key: "risk", label: "Risk", plural: "Risks", icon: AlertTriangle, response: "Mitigation", tone: "bg-warning-soft text-warning" },
  { key: "issue", label: "Issue", plural: "Issues", icon: CircleDot, response: "Resolution", tone: "bg-danger-soft text-danger" },
  { key: "decision", label: "Decision", plural: "Decisions", icon: Gavel, response: "What was decided", tone: "bg-lavender-soft text-primary" },
  { key: "assumption", label: "Assumption", plural: "Assumptions", icon: Lightbulb, response: "How it will be checked", tone: "bg-info-soft text-info" },
];
const pretty = (s: string) => s.replace("_", " ").replace(/^\w/, (c) => c.toUpperCase());
const heat = (n: number) => (n >= 6 ? { t: "High", c: "bg-danger-soft text-danger" } : n >= 3 ? { t: "Medium", c: "bg-warning-soft text-warning" } : { t: "Low", c: "bg-success-soft text-success" });
const field = "h-10 w-full rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-body text-fg outline-none focus:border-brand";
type Draft = { id?: string; kind: Kind; title: string; description: string; status: string; impact: string; likelihood: string; owner_user_id: string; due_date: string; response: string; work_item_id: string };

/** Risks, issues, decisions and assumptions that people write down and own. Each has an owner, a due date and what is being done about it. */
export default function RegisterTab({ projectId, onChanged }: { projectId: string; onChanged?: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const canWrite = can("projects:write");
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind | "all">("all");
  const [closed, setClosed] = useState(false);
  const [team, setTeam] = useState<Member[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const load = useCallback(async () => { try { setErr(null); setRes(await api<Res>(`/projects/${projectId}/register`)); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the register"); } }, [projectId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api<{ items: Member[] }>(`/projects/${projectId}/team`).then((r) => setTeam(r.items)).catch(() => {});
    api<{ items: Task[] }>(`/projects/${projectId}/work-items?size=500`).then((r) => setTasks(r.items)).catch(() => {});
  }, [projectId]);

  const OPEN = useMemo(() => new Set(["open", "mitigating", "in_progress", "proposed"]), []);
  const shown = useMemo(() => (res?.items ?? []).filter((i) => (kind === "all" || i.kind === kind) && (closed || OPEN.has(i.status))), [res, kind, closed, OPEN]);

  const blank = (k: Kind): Draft => ({ kind: k, title: "", description: "", status: res?.statuses[k][0] ?? "open", impact: "", likelihood: "", owner_user_id: "", due_date: "", response: "", work_item_id: "" });
  const open = (i: Item): Draft => ({ id: i.id, kind: i.kind, title: i.title, description: i.description ?? "", status: i.status, impact: i.impact ?? "", likelihood: i.likelihood ?? "", owner_user_id: i.owner_user_id ?? "", due_date: i.due_date ?? "", response: i.response ?? "", work_item_id: i.work_item_id ?? "" });

  async function save() {
    if (!edit) return;
    setBusy(true); setFormErr(null);
    const body: Record<string, unknown> = { title: edit.title.trim(), description: edit.description || null, status: edit.status, impact: edit.impact || null, likelihood: edit.likelihood || null, owner_user_id: edit.owner_user_id || null, due_date: edit.due_date || null, response: edit.response || null, work_item_id: edit.work_item_id || null };
    try {
      if (edit.id) await api(`/projects/${projectId}/register/${edit.id}`, { method: "PATCH", body });
      else await api(`/projects/${projectId}/register`, { method: "POST", body: { ...body, kind: edit.kind } });
      setEdit(null); toast.success(edit.id ? "Saved." : `${KINDS.find((k) => k.key === edit.kind)?.label} added.`); await load(); onChanged?.();
    } catch (e) { setFormErr(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  async function remove() {
    if (!edit?.id || !window.confirm("Delete this entry? This cannot be undone.")) return;
    try { await api(`/projects/${projectId}/register/${edit.id}`, { method: "DELETE" }); setEdit(null); toast.success("Deleted."); await load(); onChanged?.(); } catch (e) { setFormErr(e instanceof Error ? e.message : "Could not delete"); }
  }
  async function setStatus(i: Item, s: string) {
    try { await api(`/projects/${projectId}/register/${i.id}`, { method: "PATCH", body: { status: s } }); await load(); onChanged?.(); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not change the status"); }
  }

  if (err) return <ErrorState description={err} onRetry={() => void load()} />;
  if (!res) return <div className="space-y-3" role="status" aria-label="Loading the register"><Skeleton className="h-20" /><Skeleton className="h-48" /></div>;
  const meta = (k: Kind) => KINDS.find((x) => x.key === k)!;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label="Open entries by type">
        {KINDS.map((k) => (
          <button key={k.key} type="button" aria-pressed={kind === k.key} onClick={() => setKind(kind === k.key ? "all" : k.key)} className={cn("wfx-tile px-4 py-3.5 text-left", kind === k.key && "ring-2 ring-brand")}>
            <span className="text-3xl font-normal leading-none tabular">{res.open_counts[k.key]}</span>
            <span className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">Open {k.plural.toLowerCase()}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-small text-fg-muted"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />Show closed and resolved</label>
        <span className="text-small text-fg-muted" aria-live="polite">{shown.length} shown</span>
        {canWrite && (
          <span className="ml-auto flex flex-wrap gap-2">
            {KINDS.map((k) => <Button key={k.key} variant="secondary" size="sm" onClick={() => { setFormErr(null); setEdit(blank(k.key)); }}><Plus className="size-4" aria-hidden="true" />{k.label}</Button>)}
          </span>
        )}
      </div>

      {shown.length === 0 ? (
        <EmptyState title={res.items.length === 0 ? "Nothing is written down yet" : "Nothing matches"} description={res.items.length === 0 ? "Log what could go wrong (risks), what has gone wrong (issues), what was decided and what you are assuming. Give each an owner and a date so it is followed up." : "Show closed entries or clear the type filter."} actionLabel={canWrite && res.items.length === 0 ? "Add a risk" : undefined} onAction={() => setEdit(blank("risk"))} />
      ) : (
        <ul className="space-y-3">
          {shown.map((i, n) => {
            const m = meta(i.kind), Icon = m.icon, h = heat(i.score), done = !OPEN.has(i.status);
            return (
              <li key={i.id} className="wfx-row rounded-card border-[1.5px] border-card-edge bg-surface p-4 shadow-card" style={{ animationDelay: `${Math.min(n, 8) * 30}ms` }}>
                <div className="flex flex-wrap items-start gap-3">
                  <span className={cn("grid size-10 shrink-0 place-items-center rounded-2xl", m.tone)}><Icon className="size-5" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => { setFormErr(null); setEdit(open(i)); }} className={cn("block max-w-full truncate text-left text-body font-semibold hover:underline focus-visible:outline-none focus-visible:shadow-glow", done && "text-fg-muted line-through")}>{i.title}</button>
                    {i.description && <p className="mt-0.5 line-clamp-2 text-small text-fg-muted">{i.description}</p>}
                    {i.response && <p className="mt-1 line-clamp-2 text-small"><span className="font-medium text-fg-muted">{m.response}: </span>{i.response}</p>}
                    <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-fg-muted">
                      <Badge tone="neutral">{m.label}</Badge>
                      {i.impact && (i.kind === "risk" || i.kind === "issue") && <span className={cn("rounded-full px-2 py-0.5 font-medium", h.c)}>{h.t}{i.kind === "risk" ? ` · ${i.score}/9` : ""}</span>}
                      <span>{i.owner_name ? `Owner: ${i.owner_name}` : "No owner"}</span>
                      {i.due_date && <span className={cn(i.overdue && "font-semibold text-danger")}>{i.overdue ? "Overdue · " : "Due "}{fmt(i.due_date)}</span>}
                      {i.task_title && <span className="truncate">Task: {i.task_title}</span>}
                    </p>
                  </div>
                  {canWrite ? (
                    <select aria-label={`Status of ${i.title}`} value={i.status} onChange={(e) => void setStatus(i, e.target.value)} className="h-9 rounded-full border-0 bg-surface-2 px-3 text-small font-medium text-fg outline-none hover:bg-brand/10">
                      {res.statuses[i.kind].map((s) => <option key={s} value={s}>{pretty(s)}</option>)}
                    </select>
                  ) : <Badge tone="brand">{pretty(i.status)}</Badge>}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {edit && (
        <Dialog open onOpenChange={(o) => { if (!o && !busy) setEdit(null); }}>
          <DialogContent title={`${edit.id ? "Edit" : "Add"} ${meta(edit.kind).label.toLowerCase()}`} description="Say what it is, who owns it and when it must be dealt with." className="max-h-[92vh] max-w-2xl overflow-y-auto">
            <div className="space-y-3">
              <label className="block text-small font-medium">Title *<Input autoFocus value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} className="mt-1" maxLength={300} /></label>
              <label className="block text-small font-medium">Details<Textarea value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} className="mt-1" maxLength={4000} /></label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-small font-medium">Status<select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })} className={`${field} mt-1`}>{res.statuses[edit.kind].map((s) => <option key={s} value={s}>{pretty(s)}</option>)}</select></label>
                <label className="block text-small font-medium">Owner<select value={edit.owner_user_id} onChange={(e) => setEdit({ ...edit, owner_user_id: e.target.value })} className={`${field} mt-1`}><option value="">Nobody yet</option>{team.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}</select></label>
                {(edit.kind === "risk" || edit.kind === "issue") && <label className="block text-small font-medium">Impact<select value={edit.impact} onChange={(e) => setEdit({ ...edit, impact: e.target.value })} className={`${field} mt-1`}><option value="">Not rated</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>}
                {edit.kind === "risk" && <label className="block text-small font-medium">Likelihood<select value={edit.likelihood} onChange={(e) => setEdit({ ...edit, likelihood: e.target.value })} className={`${field} mt-1`}><option value="">Not rated</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>}
                <label className="block text-small font-medium">Due<input type="date" value={edit.due_date} onChange={(e) => setEdit({ ...edit, due_date: e.target.value })} className={`${field} mt-1`} /></label>
                <label className="block text-small font-medium">Linked task<select value={edit.work_item_id} onChange={(e) => setEdit({ ...edit, work_item_id: e.target.value })} className={`${field} mt-1`}><option value="">None</option>{tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
              </div>
              <label className="block text-small font-medium">{meta(edit.kind).response}<Textarea value={edit.response} onChange={(e) => setEdit({ ...edit, response: e.target.value })} className="mt-1" maxLength={4000} /></label>
              {formErr && <p role="alert" className="rounded-ctl border border-danger bg-danger-soft px-3 py-1.5 text-small text-danger">{formErr}</p>}
              <div className="flex items-center justify-between gap-2">
                {edit.id ? <Button variant="ghost" className="text-danger" onClick={() => void remove()}><Trash2 className="size-4" aria-hidden="true" />Delete</Button> : <span />}
                <span className="flex gap-2"><Button variant="ghost" disabled={busy} onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} disabled={edit.title.trim().length < 2} onClick={() => void save()}>{edit.id ? "Save" : "Add"}</Button></span>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
