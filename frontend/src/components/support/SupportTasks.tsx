"use client";

import { Hand, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Select, Switch } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";
import { hours, opts, PRIORITY, STATUS, type SupportTask, type TaskStatus } from "@/lib/support";
import CompleteDialog from "./CompleteDialog";
import SupportTaskDialog from "./SupportTaskDialog";

type Res = { as_of: string; items: SupportTask[]; queue: SupportTask[]; counts: { open: number; overdue: number; queue: number } };

/** My tasks > Support tasks: what is given to me across customers, grouped by customer and department, plus the queues I hold. */
export default function SupportTasks() {
  const { me } = useAuth();
  const toast = useToast();
  const staff = me?.account_type !== "customer";
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState(false);
  const [done, setDone] = useState(false);
  const [edit, setEdit] = useState<SupportTask | "new" | null>(null);
  const [completing, setCompleting] = useState<SupportTask | null>(null);
  const load = useCallback(() => {
    setErr(false);
    api<Res>(`/support/my-tasks${done ? "?include_done=true" : ""}`).then(setRes).catch(() => setErr(true));
  }, [done]);
  useEffect(() => { load(); }, [load]);

  async function patch(t: SupportTask, body: Record<string, unknown>, msg: string) {
    try { await api(`/support/tasks/${t.id}`, { method: "PATCH", body }); toast.success(msg); load(); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not update the task"); }
  }

  const groups = useMemo(() => {
    const m = new Map<string, { customer: SupportTask["customer"]; depts: Map<string, SupportTask[]> }>();
    for (const t of res?.items ?? []) {
      const g = m.get(t.customer.id) ?? { customer: t.customer, depts: new Map() };
      const k = t.department?.name ?? "Whole customer";
      g.depts.set(k, [...(g.depts.get(k) ?? []), t]);
      m.set(t.customer.id, g);
    }
    return [...m.values()].sort((a, b) => a.customer.name.localeCompare(b.customer.name));
  }, [res]);

  if (err) return <ErrorState onRetry={load} />;
  if (!res) return <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-64" /></div>;

  const row = (t: SupportTask, queue = false) => (
    <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
      {!queue && <input type="checkbox" aria-label={`${t.status === "done" ? "Reopen" : "Complete"} ${t.external_ref ?? t.ref}`} checked={t.status === "done"} disabled={!t.can_edit || t.status === "cancelled"}
        onChange={() => (t.status === "done" ? void patch(t, { status: "open" }, `${t.ref} reopened.`) : setCompleting(t))} className="size-4 cursor-pointer accent-[var(--brand)]" />}
      <button type="button" onClick={() => staff && setEdit(t)} className={cn("min-w-0 flex-1 text-left", staff && "hover:underline")} disabled={!staff}>
        <span className="mr-2 font-mono text-caption text-fg-muted">{t.external_ref ?? t.ref}</span>
        <span className={cn("text-body font-medium", t.status === "done" && "text-fg-muted line-through")}>{t.title}</span>
        <span className="mt-0.5 block text-caption text-fg-muted">{[t.role?.function, t.external_ref && `Ref ${t.external_ref}`, t.effort_estimate_h != null && `Estimate ${hours(t.effort_estimate_h)}`, t.effort_logged_h != null && `Logged ${hours(t.effort_logged_h)}`].filter(Boolean).join(" · ")}</span>
      </button>
      <Badge tone={PRIORITY[t.priority].tone}>{PRIORITY[t.priority].label}</Badge>
      <span className={cn("w-28 text-small tabular", t.overdue ? "font-semibold text-danger" : "text-fg-muted")}>{t.due_date ? (t.overdue ? `${t.days_late} d late` : fmt(t.due_date)) : "No date"}</span>
      {queue ? <Button size="sm" variant="secondary" onClick={() => void patch(t, { assignee_id: me?.id }, `${t.ref} is yours now.`)}><Hand className="size-4" aria-hidden="true" />Take it</Button>
        : <Select aria-label={`Status of ${t.ref}`} className="h-9 w-48" value={t.status} disabled={!t.can_edit} onValueChange={(v) => void patch(t, { status: v }, `${t.ref}: ${STATUS[v as TaskStatus].label}.`)} options={opts(STATUS).filter((o) => (staff || o.value !== "cancelled") && (o.value !== "done" || t.status === "done"))} />}
    </li>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid grid-cols-3 gap-3">
          {([["Open", res.counts.open, "text-fg"], ["Overdue", res.counts.overdue, "text-danger"], ...(staff ? [["In my queues", res.counts.queue, "text-info"] as const] : [])] as const).map(([l, n, c]) => (
            <div key={l} className="rounded-card border border-line bg-surface px-4 py-2.5"><div className="text-caption text-fg-muted">{l}</div><div className={cn("text-2xl tabular", c)}>{n}</div></div>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-4">
          <Switch label="Show done" checked={done} onCheckedChange={setDone} />
          {staff && <Button onClick={() => setEdit("new")}><Plus className="size-4" aria-hidden="true" />New support task</Button>}
        </div>
      </div>

      {groups.length === 0 && !res.queue.length && <EmptyState title="No support tasks for you" description={staff ? "Support tasks given to you, or waiting in a queue you hold, show here." : "Tasks your support team gives you show here."} />}

      {groups.map((g) => (
        <section key={g.customer.id} className="overflow-hidden rounded-card border border-line bg-surface">
          <header className="flex items-center gap-3 border-b border-line px-5 py-3">
            <Badge tone="brand">{g.customer.code}</Badge>
            {staff ? <a href={`/customers/${g.customer.id}`} className="text-body font-semibold hover:underline">{g.customer.name}</a> : <span className="text-body font-semibold">{g.customer.name}</span>}
            <span className="ml-auto text-small tabular text-fg-muted">{[...g.depts.values()].reduce((a, l) => a + l.length, 0)}</span>
          </header>
          {[...g.depts.entries()].map(([d, list]) => (
            <div key={d}>
              <div className="bg-surface-2 px-5 py-1.5 text-caption font-semibold uppercase tracking-wide text-fg-muted">{d}</div>
              <ul className="divide-y divide-line">{list.map((t) => row(t))}</ul>
            </div>
          ))}
        </section>
      ))}

      {staff && res.queue.length > 0 && (
        <section className="overflow-hidden rounded-card border border-info-line bg-surface">
          <header className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
            <Badge tone="info">Waiting in my queues</Badge>
            <span className="text-small text-fg-muted">Nobody has picked these up yet, and you hold their role for that customer.</span>
            <span className="ml-auto text-small tabular">{res.queue.length}</span>
          </header>
          <ul className="divide-y divide-line">{res.queue.map((t) => row({ ...t, title: `${t.customer.name}${t.department ? ` · ${t.department.name}` : ""}: ${t.title}` }, true))}</ul>
        </section>
      )}

      {completing && <CompleteDialog task={completing} onCancel={() => setCompleting(null)} onDone={(t) => { setCompleting(null); toast.success(`${t.external_ref ?? t.ref} completed.`); load(); }} />}
      {edit && <SupportTaskDialog task={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}
