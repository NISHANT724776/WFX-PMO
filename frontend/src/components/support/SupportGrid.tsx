"use client";

import { ArrowDown, ArrowUp, Columns3, GripVertical, Paperclip, Plus, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";
import {
  hours, ISSUE_TYPE, PENDING_WITH, PRIORITY, RAISED_BY, REPORT_PRIORITY, STATUS, TEAM,
  type ColumnsConfig, type ExtraCol, type Role, type SupportTask,
} from "@/lib/support";

export type StaffOpt = { id: string; name: string };
type Kind = "text" | "longtext" | "date" | "number" | "select" | "person" | "readonly";
type Col = { key: string; label: string; width: number; kind: Kind; options?: { value: string; label: string }[]; get: (t: SupportTask) => string | number | null; show?: (t: SupportTask) => React.ReactNode; patch?: (v: string) => Record<string, unknown> };

const o = (m: Record<string, string | { label: string }>) => Object.entries(m).map(([value, l]) => ({ value, label: typeof l === "string" ? l : l.label }));
const num = (v: string) => (v.trim() === "" ? null : Number(v));
const PREF_ORDER = "support.columns";
const PREF_HIDDEN = "support.hidden";

/** All the columns a support task can show: the allocation sheet's columns first, then the plan's. */
function buildColumns(roles: Role[], depts: { id: string; name: string }[], staff: StaffOpt[], extra: ExtraCol[]): Col[] {
  const people = staff.map((p) => ({ value: p.id, label: p.name }));
  const roleCols: Col[] = [];
  for (const r of roles) {
    roleCols.push({
      key: `role:${r.code}`, label: r.name, width: 150, kind: "person", options: people,
      get: (t) => t.people[r.id]?.user?.id ?? null,
      show: (t) => { const s = t.people[r.id]; return s?.user ? <span className={cn(s.source === "task" && "font-semibold")} title={s.source === "task" ? "Named on this task" : "From the customer's allocation"}>{s.user.name}</span> : null; },
      patch: (v) => ({ people: { [r.id]: v || null } }),
    });
    if (r.code === "bi_consultant") roleCols.push(reportPriority());
  }
  if (!roleCols.some((c) => c.key === "report_priority")) roleCols.push(reportPriority());
  function reportPriority(): Col {
    return { key: "report_priority", label: "Report Priority", width: 120, kind: "select", options: o(REPORT_PRIORITY), get: (t) => t.report_priority, show: (t) => (t.report_priority ? REPORT_PRIORITY[t.report_priority] : null), patch: (v) => ({ report_priority: v || null }) };
  }
  const date = (key: string, label: string, field: keyof SupportTask): Col => ({ key, label, width: 118, kind: "date", get: (t) => (t[field] as string | null) ?? null, show: (t) => (t[field] ? fmt(t[field] as string) : null), patch: (v) => ({ [field]: v || null }) });
  return [
    { key: "issue_id", label: "Issue ID", width: 110, kind: "text", get: (t) => t.external_ref, show: (t) => <span className="font-mono text-caption">{t.external_ref ?? <span className="text-fg-subtle">{t.ref}</span>}</span>, patch: (v) => ({ external_ref: v || null }) },
    { key: "title", label: "Issue Description", width: 280, kind: "longtext", get: (t) => t.title, patch: (v) => ({ title: v }) },
    { key: "remarks", label: "Remarks", width: 220, kind: "longtext", get: (t) => t.remarks, patch: (v) => ({ remarks: v || null }) },
    ...roleCols,
    { key: "department", label: "Department", width: 130, kind: "select", options: depts.map((d) => ({ value: d.id, label: d.name })), get: (t) => t.department?.id ?? null, show: (t) => t.department?.name ?? <span className="text-fg-subtle">Whole customer</span>, patch: (v) => ({ department_id: v || null }) },
    { key: "issue_type", label: "Issue Type", width: 150, kind: "select", options: o(ISSUE_TYPE), get: (t) => t.issue_type, show: (t) => (t.issue_type ? ISSUE_TYPE[t.issue_type] : null), patch: (v) => ({ issue_type: v || null }) },
    { key: "raised_by", label: "Raised By", width: 100, kind: "select", options: o(RAISED_BY), get: (t) => t.raised_by, show: (t) => (t.raised_by ? RAISED_BY[t.raised_by] : null), patch: (v) => ({ raised_by: v || null }) },
    { key: "pending_with", label: "Pending With", width: 130, kind: "select", options: o(PENDING_WITH), get: (t) => t.pending_with, show: (t) => (t.pending_with ? PENDING_WITH[t.pending_with] : null), patch: (v) => ({ pending_with: v || null }) },
    { key: "assigned_team", label: "Assigned Team", width: 125, kind: "select", options: o(TEAM), get: (t) => t.assigned_team, show: (t) => (t.assigned_team ? TEAM[t.assigned_team] : null), patch: (v) => ({ assigned_team: v || null }) },
    { key: "assignee", label: "Assigned To", width: 150, kind: "person", options: people, get: (t) => t.assignee?.id ?? null, show: (t) => t.assignee?.name ?? <span className="italic text-fg-subtle">Queue</span>, patch: (v) => ({ assignee_id: v || null }) },
    { key: "status", label: "Status", width: 150, kind: "select", options: o(STATUS).filter((x) => x.value !== "done"), get: (t) => t.status, show: (t) => <span className={cn("rounded-chip px-2 py-0.5 text-caption font-medium", t.status === "done" ? "bg-success-soft text-success" : t.status === "in_progress" ? "bg-info-soft text-info" : t.status === "waiting_customer" ? "bg-warning-soft text-warning" : t.status === "cancelled" ? "bg-danger-soft text-danger" : "bg-surface-3 text-fg-muted")}>{STATUS[t.status].label}</span>, patch: (v) => ({ status: v }) },
    { key: "priority", label: "Priority", width: 100, kind: "select", options: o(PRIORITY), get: (t) => t.priority, show: (t) => PRIORITY[t.priority].label, patch: (v) => ({ priority: v || "medium" }) },
    date("planned_start", "Planned Start", "planned_start"),
    { ...date("planned_finish", "Planned Finish", "due_date"), show: (t) => (t.due_date ? <span className={cn(t.overdue && !t.revised_finish && "font-semibold text-danger")}>{fmt(t.due_date)}</span> : null) },
    { ...date("revised_finish", "Revised Finish", "revised_finish"), show: (t) => (t.revised_finish ? <span className={cn(t.overdue && "font-semibold text-danger")}>{fmt(t.revised_finish)}</span> : null) },
    date("actual_start", "Actual Start", "actual_start"),
    { key: "actual_finish", label: "Actual Finish", width: 118, kind: "readonly", get: (t) => t.done_on, show: (t) => (t.done_on ? <span className="text-success">{fmt(t.done_on)}</span> : null) },
    { key: "est", label: "Estimate (h)", width: 100, kind: "number", get: (t) => t.effort_estimate_h, show: (t) => (t.effort_estimate_h != null ? hours(t.effort_estimate_h) : null), patch: (v) => ({ effort_estimate_h: num(v) }) },
    { key: "logged", label: "Logged (h)", width: 100, kind: "number", get: (t) => t.effort_logged_h, show: (t) => (t.effort_logged_h != null ? hours(t.effort_logged_h) : null), patch: (v) => ({ effort_logged_h: num(v) }) },
    { key: "attachments", label: "Attachments", width: 110, kind: "readonly", get: (t) => t.files, show: (t) => (t.files ? <span className="inline-flex items-center gap-1"><Paperclip className="size-3.5" aria-hidden="true" />{t.files}</span> : null) },
    { key: "ref", label: "Task No.", width: 120, kind: "readonly", get: (t) => t.ref, show: (t) => <span className="font-mono text-caption text-fg-muted">{t.ref}</span> },
    ...extra.map((c): Col => ({
      key: `x:${c.key}`, label: c.label, width: c.type === "text" ? 160 : 120, kind: c.type === "select" ? "select" : c.type,
      options: c.options?.map((x) => ({ value: x, label: x })), get: (t) => (t.extra[c.key] as string | number | undefined) ?? null,
      show: (t) => { const v = t.extra[c.key]; return v == null || v === "" ? null : c.type === "date" ? fmt(String(v)) : String(v); },
      patch: (v) => ({ extra: { [c.key]: c.type === "number" ? num(v) : v || null } }),
    })),
  ];
}

export function useSupportColumns(roles: Role[], depts: { id: string; name: string }[], staff: StaffOpt[], cfg: ColumnsConfig) {
  const all = useMemo(() => buildColumns(roles, depts, staff, cfg.columns), [roles, depts, staff, cfg.columns]);
  const [order, setOrder] = useState<string[] | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    api<{ value: string[] | null }>(`/prefs/${PREF_ORDER}`).then((r) => setOrder(r.value)).catch(() => setOrder(null));
    api<{ value: string[] | null }>(`/prefs/${PREF_HIDDEN}`).then((r) => setHidden(r.value ?? [])).catch(() => {});
  }, []);
  const labelled = useMemo(() => all.map((c) => ({ ...c, label: cfg.layout.labels[c.key] || c.label })), [all, cfg.layout.labels]);
  const ordered = useMemo(() => {
    if (!order) return labelled;
    const pos = new Map(order.map((k, i) => [k, i]));
    return [...labelled].sort((a, b) => (pos.get(a.key) ?? 1000 + labelled.indexOf(a)) - (pos.get(b.key) ?? 1000 + labelled.indexOf(b)));
  }, [labelled, order]);
  const unused = useMemo(() => new Set(cfg.layout.hidden), [cfg.layout.hidden]);
  const shown = ordered.filter((c) => !unused.has(c.key) && !hidden.includes(c.key));
  const saveOrder = (keys: string[]) => { setOrder(keys); void api(`/prefs/${PREF_ORDER}`, { method: "PUT", body: { value: keys } }).catch(() => {}); };
  const saveHidden = (keys: string[]) => { setHidden(keys); void api(`/prefs/${PREF_HIDDEN}`, { method: "PUT", body: { value: keys } }).catch(() => {}); };
  const reset = () => { saveOrder([]); setOrder(null); saveHidden([]); };
  return { all: ordered, shown, hidden, unused, saveOrder, saveHidden, reset, custom: !!order?.length || hidden.length > 0 };
}

/** The support task table: every column can be edited in place where the person may change the task; the tick completes it (with proof). */
export function SupportGrid({ tasks, cols, onPatch, onOpen, onComplete, onReopen, onMove }: {
  tasks: SupportTask[]; cols: Col[]; onPatch: (t: SupportTask, body: Record<string, unknown>) => Promise<void>; onOpen: (t: SupportTask) => void;
  onComplete: (t: SupportTask) => void; onReopen: (t: SupportTask) => void; onMove: (from: string, to: string) => void;
}) {
  const [drag, setDrag] = useState<string | null>(null);
  return (
    <div className="max-h-[70vh] overflow-auto rounded-card border border-line bg-surface">
      <table className="w-max min-w-full border-separate border-spacing-0 text-small">
        <thead className="sticky top-0 z-[2] bg-surface-2 text-left text-caption text-fg-muted">
          <tr>
            <th className="sticky left-0 z-[3] w-10 border-b border-line bg-surface-2 px-2 py-2 text-center" title="Completed">Done</th>
            {cols.map((c) => (
              <th key={c.key} draggable onDragStart={() => setDrag(c.key)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag && drag !== c.key) onMove(drag, c.key); setDrag(null); }}
                style={{ minWidth: c.width, width: c.width }} className={cn("cursor-grab border-b border-l border-line px-2.5 py-2 font-semibold uppercase tracking-wide", drag === c.key && "opacity-50")} title="Drag to move the column">
                <span className="inline-flex items-center gap-1"><GripVertical className="size-3 text-fg-subtle" aria-hidden="true" />{c.label}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id} className={cn("group", t.status === "done" && "bg-success-soft/30")}>
              <td className="sticky left-0 z-[1] border-b border-line bg-surface px-2 py-1.5 text-center group-hover:bg-surface-2">
                <input type="checkbox" aria-label={`${t.status === "done" ? "Reopen" : "Complete"} ${t.external_ref ?? t.ref}`} checked={t.status === "done"} disabled={!t.can_edit || t.status === "cancelled"}
                  onChange={() => (t.status === "done" ? onReopen(t) : onComplete(t))} className="size-4 cursor-pointer accent-[var(--brand)]" />
              </td>
              {cols.map((c) => <Cell key={c.key} t={t} c={c} onPatch={onPatch} onOpen={onOpen} />)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cell({ t, c, onPatch, onOpen }: { t: SupportTask; c: Col; onPatch: (t: SupportTask, body: Record<string, unknown>) => Promise<void>; onOpen: (t: SupportTask) => void }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState("");
  const ref = useRef<HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement>(null);
  const editable = t.can_edit && c.kind !== "readonly" && !!c.patch && !(c.key === "status" && t.status === "done");
  useEffect(() => { if (edit) ref.current?.focus(); }, [edit]);
  const start = () => { if (!editable) return; const cur = c.get(t); setV(cur == null ? "" : String(cur)); setEdit(true); };
  const commit = (val: string) => {
    setEdit(false);
    const cur = c.get(t);
    if ((cur == null ? "" : String(cur)) === val || !c.patch) return;
    if (c.key === "title" && !val.trim()) return;
    void onPatch(t, c.patch(val));
  };
  const base = "border-b border-l border-line px-2.5 py-1.5 align-top";
  if (edit) {
    const cls = "w-full rounded border border-brand bg-surface px-1.5 py-1 text-small outline-none";
    return (
      <td className={cn(base, "bg-brand-soft/40")}>
        {c.kind === "select" || c.kind === "person" ? (
          <select ref={ref} value={v} onChange={(e) => commit(e.target.value)} onBlur={() => setEdit(false)} className={cls}>
            <option value="">{c.kind === "person" ? (c.key === "assignee" ? "Nobody (queue)" : "From the allocation") : "—"}</option>
            {c.options?.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
          </select>
        ) : c.kind === "longtext" ? (
          <textarea ref={ref} value={v} rows={3} onChange={(e) => setV(e.target.value)} onBlur={() => commit(v)} onKeyDown={(e) => { if (e.key === "Escape") setEdit(false); if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commit(v); } }} className={cls} />
        ) : (
          <input ref={ref} type={c.kind === "date" ? "date" : c.kind === "number" ? "number" : "text"} min={c.kind === "number" ? 0 : undefined} step={c.kind === "number" ? 0.5 : undefined} value={v}
            onChange={(e) => { setV(e.target.value); }} onBlur={() => commit(v)} onKeyDown={(e) => { if (e.key === "Escape") setEdit(false); if (e.key === "Enter") commit(v); }} className={cls} />
        )}
      </td>
    );
  }
  const body = c.show ? c.show(t) : c.get(t);
  return (
    <td className={cn(base, editable && "cursor-text hover:bg-brand-soft/30")} onClick={start} onDoubleClick={() => onOpen(t)} title={editable ? "Click to change · double-click to open" : undefined}>
      <div className={cn(c.kind === "longtext" ? "line-clamp-3 whitespace-pre-wrap" : "truncate", c.key === "title" && "font-medium", t.status === "done" && c.key === "title" && "text-fg-muted line-through")} style={{ maxWidth: c.width + 120 }}>
        {body == null || body === "" ? <span className="text-fg-subtle">–</span> : body}
      </div>
    </td>
  );
}

/** Columns: everyone picks and orders the columns they see; customer managers also rename, add and delete columns for everyone on this customer. */
export function ColumnsDialog({ all, hidden, cfg, canManage, onHidden, onOrder, onReset, onSaveCfg, onClose }: {
  all: Col[]; hidden: string[]; cfg: ColumnsConfig; canManage: boolean; onHidden: (k: string[]) => void; onOrder: (k: string[]) => void; onReset: () => void;
  onSaveCfg: (c: ColumnsConfig) => Promise<void>; onClose: () => void;
}) {
  const toast = useToast();
  const [labels, setLabels] = useState<Record<string, string>>(cfg.layout.labels);
  const [off, setOff] = useState<string[]>(cfg.layout.hidden);
  const [extra, setExtra] = useState<ExtraCol[]>(cfg.columns);
  const [adding, setAdding] = useState<{ label: string; type: ExtraCol["type"]; options: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const keys = all.map((c) => c.key);
  const move = (i: number, d: -1 | 1) => { const n = [...keys]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; onOrder(n); };
  const dirty = JSON.stringify({ labels, off, extra }) !== JSON.stringify({ labels: cfg.layout.labels, off: cfg.layout.hidden, extra: cfg.columns });
  async function save() {
    setBusy(true);
    try { await onSaveCfg({ columns: extra, layout: { labels, hidden: off } }); toast.success("Columns saved for everyone on this customer."); onClose(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not save the columns"); } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(x) => { if (!x) onClose(); }}>
      <DialogContent title="Columns" className="max-w-3xl" description={canManage ? "Order and pick the columns you see. As a customer manager you can also rename, switch off, add and delete columns for everyone on this customer." : "Order and pick the columns you see. You can also drag the column headers."}>
        <div className="max-h-[55vh] overflow-auto">
          <table className="w-full text-small">
            <thead className="sticky top-0 bg-surface text-left text-caption text-fg-muted"><tr><th className="py-1.5">Order</th><th>Column</th>{canManage && <th>Name for this customer</th>}<th className="text-center">I see it</th>{canManage && <th className="text-center">Used</th>}{canManage && <th />}</tr></thead>
            <tbody className="divide-y divide-line">
              {all.map((c, i) => {
                const ex = c.key.startsWith("x:") ? extra.find((x) => `x:${x.key}` === c.key) : null;
                return (
                  <tr key={c.key}>
                    <td className="py-1.5 pr-2 whitespace-nowrap"><button type="button" aria-label="Move up" onClick={() => move(i, -1)} className="rounded p-1 hover:bg-surface-2" disabled={i === 0}><ArrowUp className="size-3.5" /></button><button type="button" aria-label="Move down" onClick={() => move(i, 1)} className="rounded p-1 hover:bg-surface-2" disabled={i === all.length - 1}><ArrowDown className="size-3.5" /></button></td>
                    <td className="pr-2">{ex ? ex.label : c.label}{ex && <span className="ml-1.5 text-caption text-fg-muted">({ex.type})</span>}</td>
                    {canManage && <td className="pr-2">{ex ? <Input className="h-8" value={ex.label} onChange={(e) => setExtra(extra.map((x) => (x.key === ex.key ? { ...x, label: e.target.value } : x)))} /> : <Input className="h-8" placeholder={c.label} value={labels[c.key] ?? ""} onChange={(e) => setLabels({ ...labels, [c.key]: e.target.value })} />}</td>}
                    <td className="text-center"><input type="checkbox" aria-label={`Show ${c.label}`} checked={!hidden.includes(c.key)} onChange={(e) => onHidden(e.target.checked ? hidden.filter((k) => k !== c.key) : [...hidden, c.key])} className="size-4 accent-[var(--brand)]" /></td>
                    {canManage && <td className="text-center">{ex ? null : <input type="checkbox" aria-label={`${c.label} used on this customer`} checked={!off.includes(c.key)} onChange={(e) => setOff(e.target.checked ? off.filter((k) => k !== c.key) : [...off, c.key])} className="size-4 accent-[var(--brand)]" />}</td>}
                    {canManage && <td className="text-right">{ex && <button type="button" onClick={() => { if (window.confirm(`Delete the column ${ex.label}? Its values stop showing on every task.`)) setExtra(extra.filter((x) => x.key !== ex.key)); }} className="rounded-md px-2 py-1 text-caption text-danger hover:bg-danger-soft">Delete</button>}</td>}
                  </tr>
                );
              })}
              {extra.filter((x) => !x.key).map((x, i) => <tr key={`new-${i}`}><td /><td className="py-1.5">{x.label} <span className="text-caption text-fg-muted">(new, {x.type})</span></td><td colSpan={4} /></tr>)}
            </tbody>
          </table>
        </div>
        {adding && (
          <div className="mt-3 grid gap-2 rounded-ctl border border-line bg-surface-2 p-3 sm:grid-cols-[1fr_auto_1fr_auto]">
            <Input autoFocus placeholder="Column name, e.g. Module" value={adding.label} onChange={(e) => setAdding({ ...adding, label: e.target.value })} />
            <select aria-label="Column type" value={adding.type} onChange={(e) => setAdding({ ...adding, type: e.target.value as ExtraCol["type"] })} className="h-10 rounded-ctl border border-line-strong bg-surface px-2 text-small">
              <option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="select">List to pick from</option>
            </select>
            <Input placeholder={adding.type === "select" ? "Choices, comma separated" : "—"} disabled={adding.type !== "select"} value={adding.options} onChange={(e) => setAdding({ ...adding, options: e.target.value })} />
            <Button size="sm" className="h-10" disabled={!adding.label.trim() || (adding.type === "select" && !adding.options.trim())} onClick={() => { setExtra([...extra, { key: "", label: adding.label.trim(), type: adding.type, ...(adding.type === "select" ? { options: adding.options.split(",").map((s) => s.trim()).filter(Boolean) } : {}) }]); setAdding(null); }}>Add</Button>
          </div>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {canManage && !adding && <Button variant="secondary" size="sm" onClick={() => setAdding({ label: "", type: "text", options: "" })}><Plus className="size-4" aria-hidden="true" />Add column</Button>}
          <Button variant="ghost" size="sm" onClick={onReset}><RotateCcw className="size-4" aria-hidden="true" />Reset my order and columns</Button>
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" onClick={onClose}>{dirty ? "Cancel" : "Close"}</Button>
            {canManage && <Button loading={busy} disabled={!dirty} onClick={() => void save()}>Save for everyone</Button>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export const ColumnsIcon = Columns3;
export type { Col };
