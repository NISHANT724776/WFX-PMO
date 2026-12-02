"use client";

import { Check, Download, Paperclip, Plus, Trash2, UploadCloud, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, MultiCombobox, Textarea } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { api, apiUpload, downloadFile } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Who = { id: string; name: string };
export type Adhoc = {
  id: string; title: string; assignees: Who[]; responsible: Who[]; notification: Who[]; planned_date: string | null; revised_date: string | null; actual_date: string | null;
  remarks: string | null; status: "open" | "done"; is_late: boolean; created_by: Who | null; files: number; can_edit: boolean; mine: boolean;
};
type FileRow = { id: string; filename: string; size_bytes: number };
type Form = { title: string; assignee_ids: string[]; responsible_ids: string[]; notification_ids: string[]; planned_date: string; revised_date: string; actual_date: string; remarks: string };
const blank: Form = { title: "", assignee_ids: [], responsible_ids: [], notification_ids: [], planned_date: "", revised_date: "", actual_date: "", remarks: "" };
const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Files of an ad-hoc task: add (choose or drop), open or download, remove. With `pending`, new files are only collected (the task is not saved yet). */
function Files({ taskId, canEdit, pending, setPending }: { taskId: string | null; canEdit: boolean; pending: File[]; setPending: (f: File[]) => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<FileRow[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const load = useCallback(() => { if (taskId) api<{ items: FileRow[] }>(`/my/adhoc/${taskId}/files`).then((r) => setRows(r.items)).catch(() => {}); }, [taskId]);
  useEffect(() => { load(); }, [load]);
  async function add(list: File[]) {
    if (!taskId) { setPending([...pending, ...list].slice(0, 20)); return; }
    for (const f of list) { try { await apiUpload(`/my/adhoc/${taskId}/files`, f); } catch (e) { toast.error(e instanceof Error ? e.message : `Could not add ${f.name}`); } }
    load();
  }
  return (
    <div>
      <div className="text-small font-medium">Attachments</div>
      {canEdit && (
        <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) void add(Array.from(e.dataTransfer.files)); }} className="mt-1 flex items-center gap-2 rounded-ctl border-2 border-dashed border-line p-2.5 text-small text-fg-muted">
          <UploadCloud className="size-5 text-fg-subtle" aria-hidden="true" />Drop files here or<Button type="button" size="sm" variant="secondary" onClick={() => input.current?.click()}>Choose files</Button>
          <input ref={input} type="file" multiple hidden aria-label="Choose files" onChange={(e) => { const picked = Array.from(e.target.files ?? []); e.target.value = ""; if (picked.length) void add(picked); }} />
        </div>
      )}
      <ul className="mt-2 space-y-1">
        {rows.map((f) => (
          <li key={f.id} className="flex items-center gap-2 rounded-ctl border border-line px-2.5 py-1.5 text-small"><Paperclip className="size-4 shrink-0 text-fg-subtle" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{f.filename}</span><span className="text-caption text-fg-muted">{size(f.size_bytes)}</span>
            <button type="button" onClick={() => void downloadFile(`/my/adhoc/${taskId}/files/${f.id}`, f.filename)} aria-label={`Download ${f.filename}`} className="rounded p-1 text-fg-muted hover:bg-surface-2"><Download className="size-4" /></button>
            {canEdit && <button type="button" onClick={() => void api(`/my/adhoc/${taskId}/files/${f.id}`, { method: "DELETE" }).then(load)} aria-label={`Remove ${f.filename}`} className="rounded p-1 text-fg-muted hover:text-danger"><X className="size-4" /></button>}</li>
        ))}
        {pending.map((f, i) => (
          <li key={`p${i}`} className="flex items-center gap-2 rounded-ctl border border-dashed border-line px-2.5 py-1.5 text-small"><Paperclip className="size-4 shrink-0 text-fg-subtle" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="text-caption text-fg-muted">{size(f.size)} · added on save</span>
            <button type="button" onClick={() => setPending(pending.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="rounded p-1 text-fg-muted hover:text-danger"><X className="size-4" /></button></li>
        ))}
        {!rows.length && !pending.length && !canEdit && <li className="text-small text-fg-muted">No files.</li>}
      </ul>
    </div>
  );
}

/** Make or change an ad-hoc task: name, assigned, responsible and notification people (anyone, no team), planned, revised and actual dates, remarks and files. */
function TaskDialog({ task, people, onClose, onSaved }: { task: Adhoc | null; people: { id: string; name: string; designation?: string | null }[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<Form>(task ? { title: task.title, assignee_ids: task.assignees.map((x) => x.id), responsible_ids: task.responsible.map((x) => x.id), notification_ids: task.notification.map((x) => x.id), planned_date: task.planned_date ?? "", revised_date: task.revised_date ?? "", actual_date: task.actual_date ?? "", remarks: task.remarks ?? "" } : blank);
  const [pending, setPending] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const can = !task || task.can_edit;
  const opts = people.map((p) => ({ value: p.id, label: p.designation ? `${p.name} · ${p.designation}` : p.name }));
  async function save() {
    if (!f.title.trim()) { setErr("Write a task name"); return; }
    if (!f.assignee_ids.length) { setErr("Assign it to at least one person"); return; }
    setBusy(true); setErr(null);
    const body = { ...f, title: f.title.trim(), planned_date: f.planned_date || null, revised_date: f.revised_date || null, actual_date: f.actual_date || null, remarks: f.remarks.trim() || null };
    try {
      const t = task ? await api<Adhoc>(`/my/adhoc/${task.id}`, { method: "PATCH", body }) : await api<Adhoc>("/my/adhoc", { method: "POST", body });
      for (const file of pending) await apiUpload(`/my/adhoc/${t.id}/files`, file);
      toast.success(task ? "Task saved." : "Task added. The people on it were told."); onSaved();
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save"); setBusy(false); }
  }
  const date = (k: "planned_date" | "revised_date" | "actual_date", label: string, hint?: string) => (
    <label className="block text-small font-medium">{label}<Input type="date" disabled={!can} className="mt-1" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />{hint && <span className="mt-0.5 block text-caption font-normal text-fg-muted">{hint}</span>}</label>
  );
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent title={task ? "Individual task" : "Add task"} description={task ? `Made by ${task.created_by?.name ?? "someone"}. Outside any project.` : "A task outside any project. Give it to anyone; no team needed."} className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-4">
          <label className="block text-small font-medium">Task name <span className="text-danger">*</span><Input autoFocus={!task} disabled={!can} className="mt-1" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="What needs doing?" /></label>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="text-small font-medium">Assigned to <span className="text-danger">*</span><div className="mt-1"><MultiCombobox values={f.assignee_ids} onValuesChange={(v) => setF({ ...f, assignee_ids: v })} options={opts} placeholder="Choose people" searchPlaceholder="Search people" disabled={!can} /></div></div>
            <div className="text-small font-medium">Responsible<div className="mt-1"><MultiCombobox values={f.responsible_ids} onValuesChange={(v) => setF({ ...f, responsible_ids: v })} options={opts} placeholder="Choose people" searchPlaceholder="Search people" disabled={!can} /></div></div>
            <div className="text-small font-medium">Notification users<div className="mt-1"><MultiCombobox values={f.notification_ids} onValuesChange={(v) => setF({ ...f, notification_ids: v })} options={opts} placeholder="Choose people" searchPlaceholder="Search people" disabled={!can} /></div></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {date("planned_date", "Planned date")}
            {date("revised_date", "Revised date", "If the plan moved")}
            {date("actual_date", "Actual date", "When it was done; setting it closes the task")}
          </div>
          <label className="block text-small font-medium">Remarks<Textarea disabled={!can} rows={3} className="mt-1" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></label>
          <Files taskId={task?.id ?? null} canEdit={can} pending={pending} setPending={setPending} />
          {err && <p role="alert" className="text-small text-danger">{err}</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" disabled={busy} onClick={onClose}>{can ? "Cancel" : "Close"}</Button>{can && <Button type="submit" loading={busy}>{task ? "Save" : "Add task"}</Button>}</div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The Add task form on its own, for the header's Quick add: loads the people itself and tells My tasks to refresh. */
export function IndividualTaskDialog({ onClose }: { onClose: () => void }) {
  const [people, setPeople] = useState<{ id: string; name: string; designation?: string | null }[]>([]);
  useEffect(() => { api<{ items: { id: string; name: string; designation: string | null }[] }>("/my/adhoc/people").then((r) => setPeople(r.items)).catch(() => {}); }, []);
  return <TaskDialog task={null} people={people} onClose={onClose} onSaved={() => { window.dispatchEvent(new Event("wfx:individual-tasks")); onClose(); }} />;
}

/** Closing an ad-hoc task asks for closing remarks and lets files be added, as for project tasks. */
function CloseDialog({ task, onClose, onDone }: { task: Adhoc; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [remarks, setRemarks] = useState("");
  const [pending, setPending] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  async function close() {
    setBusy(true);
    try {
      for (const file of pending) await apiUpload(`/my/adhoc/${task.id}/files`, file);
      await api(`/my/adhoc/${task.id}`, { method: "PATCH", body: { status: "done", closing_remarks: remarks.trim() || null } });
      toast.success("Task closed. The people on it were told."); onDone();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not close it"); setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent title="Close this task" description={task.title} className="max-w-xl">
        <div className="space-y-4">
          <label className="block text-small font-medium">Remarks <span className="text-danger">*</span><Textarea autoFocus rows={4} className="mt-1" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="What was done?" /></label>
          <Files taskId={null} canEdit pending={pending} setPending={setPending} />
          <div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button loading={busy} disabled={remarks.trim().length < 3} onClick={() => void close()}>Close the task</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** My tasks → Ad-hoc tasks: the list, the Add task button, and ticking one done. */
export default function AdhocTasks({ adding, setAdding }: { adding: boolean; setAdding: (v: boolean) => void }) {
  const toast = useToast();
  const [items, setItems] = useState<Adhoc[] | null>(null);
  const [done, setDone] = useState(false);
  const [people, setPeople] = useState<{ id: string; name: string; designation?: string | null }[]>([]);
  const [open, setOpen] = useState<Adhoc | null>(null);
  const [closing, setClosing] = useState<Adhoc | null>(null);
  const load = useCallback(() => { api<{ items: Adhoc[] }>(`/my/adhoc${done ? "?include_done=true" : ""}`).then((r) => setItems(r.items)).catch(() => setItems([])); }, [done]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { window.addEventListener("wfx:individual-tasks", load); return () => window.removeEventListener("wfx:individual-tasks", load); }, [load]);
  useEffect(() => { api<{ items: { id: string; name: string; designation: string | null }[] }>("/my/adhoc/people").then((r) => setPeople(r.items)).catch(() => {}); }, []);
  const reopen = (t: Adhoc) => api(`/my/adhoc/${t.id}`, { method: "PATCH", body: { status: "open" } }).then(() => { toast.success("Reopened."); load(); }).catch((e) => toast.error(e instanceof Error ? e.message : "Could not reopen"));
  const names = (w: Who[]) => w.map((x) => x.name).join(", ");

  return (
    <section aria-label="Individual tasks" className="rounded-card border-[1.5px] border-card-edge bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-body font-semibold text-primary">Individual tasks {items ? `(${items.filter((t) => t.status !== "done").length})` : ""}</h2><p className="text-small text-fg-muted">Your own tasks, outside any project. Give one to anyone; no team needed.</p></div>
        <div className="flex items-center gap-3"><label className="flex items-center gap-1.5 text-small text-fg-muted"><input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} className="size-4 accent-[var(--brand)]" />Show done</label>
          <Button size="sm" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden="true" />Add task</Button></div>
      </div>
      {!items ? <p className="mt-3 text-small text-fg-muted">Loading…</p> : items.length === 0 ? <p className="mt-3 rounded-ctl border border-dashed border-line p-4 text-center text-small text-fg-muted">No individual tasks yet. Press Add task to make one and give it to anyone.</p> : (
        <ul className="mt-3 divide-y divide-line">
          {items.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2.5">
              <button type="button" role="checkbox" aria-checked={t.status === "done"} disabled={!t.can_edit} onClick={() => (t.status === "done" ? void reopen(t) : setClosing(t))} aria-label={t.status === "done" ? `Reopen ${t.title}` : `Mark ${t.title} as done`}
                className={cn("grid size-5 shrink-0 place-items-center rounded-full border transition-colors disabled:opacity-40", t.status === "done" ? "border-success bg-success text-white" : "border-line-strong hover:border-brand")}>{t.status === "done" && <Check className="size-3.5" />}</button>
              <button type="button" onClick={() => setOpen(t)} className="min-w-0 flex-1 text-left">
                <span className={cn("block truncate text-small font-medium", t.status === "done" ? "text-fg-muted line-through" : "text-fg")}>{t.title}</span>
                <span className="block truncate text-caption text-fg-muted">To {names(t.assignees) || "nobody"}{t.responsible.length ? ` · responsible ${names(t.responsible)}` : ""}{t.created_by ? ` · by ${t.created_by.name}` : ""}{t.remarks ? ` · ${t.remarks.split("\n").slice(-1)[0]}` : ""}</span>
              </button>
              {t.files > 0 && <span className="inline-flex items-center gap-0.5 text-caption text-fg-muted"><Paperclip className="size-3.5" aria-hidden="true" />{t.files}</span>}
              <span className={cn("shrink-0 text-caption tabular", t.is_late ? "font-medium text-danger" : "text-fg-muted")}>{t.status === "done" ? `done ${fmt(t.actual_date)}` : t.revised_date ? `revised ${fmt(t.revised_date)}` : t.planned_date ? `planned ${fmt(t.planned_date)}` : "no date"}</span>
              {t.can_edit && t.created_by && <button type="button" onClick={() => { if (window.confirm(`Delete "${t.title}"?`)) void api(`/my/adhoc/${t.id}`, { method: "DELETE" }).then(load).catch((e) => toast.error(e instanceof Error ? e.message : "Could not delete")); }} aria-label={`Delete ${t.title}`} className="rounded p-1 text-fg-subtle hover:text-danger"><Trash2 className="size-4" /></button>}
            </li>
          ))}
        </ul>
      )}
      {(adding || open) && <TaskDialog task={open} people={people} onClose={() => { setAdding(false); setOpen(null); }} onSaved={() => { setAdding(false); setOpen(null); load(); }} />}
      {closing && <CloseDialog task={closing} onClose={() => setClosing(null)} onDone={() => { setClosing(null); load(); }} />}
    </section>
  );
}
