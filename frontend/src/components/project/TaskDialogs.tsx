"use client";
/* eslint-disable @next/next/no-img-element -- a preview of a private, authenticated file; next/image cannot optimise it */

import { ArrowLeft, Download, FileText, Paperclip, Plus, Trash2, UploadCloud } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { API_BASE, api, apiUpload, qs } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt, type WorkItem } from "@/lib/plan";
import { Assignees } from "./WorkItemDrawer";
import { DraftRow, GridHead, tableMin, TaskRow, flatten, useOptions, type Dnd, type GridCtx } from "./PlanGrid";

type Task = { id: string; title: string; phaseId?: string | null };

/* ------------------------------------------------------------------------------------------------ assign */
export function AssignDialog({ projectId, task, canWrite, onClose, onChanged }: { projectId: string; task: Task; canWrite: boolean; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title="Assign task" description={task.title} className="max-w-xl">
        {err && <p role="alert" className="mb-2 rounded-ctl border border-danger bg-danger-soft px-3 py-1.5 text-small text-danger">{err}</p>}
        <Assignees d={{ id: task.id }} projectId={projectId} canWrite={canWrite} onChanged={onChanged} setError={setErr} />
        <div className="mt-3 flex justify-end"><Button onClick={onClose}>Done</Button></div>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------------------------ attachments with a preview */
type Att = { id: string; filename: string; content_type: string | null; size_bytes: number; note: string | null; uploaded_by_email: string | null; created_at: string };
const kind = (f: string) => { const e = f.split(".").pop()?.toLowerCase() ?? ""; return ["png", "jpg", "jpeg", "gif"].includes(e) ? "image" : e === "pdf" ? "pdf" : ["txt", "csv"].includes(e) ? "text" : "none"; };
const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function AttachmentsDialog({ projectId, task, canWrite, onClose, onChanged }: { projectId: string; task: Task; canWrite: boolean; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const toast = useToast();
  const [items, setItems] = useState<Att[] | null>(null);
  const [sel, setSel] = useState<Att | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const base = `${API_BASE}/api/v1/projects/${projectId}/attachments`;
  const load = useCallback(async () => {
    const r = await api<Att[]>(`/projects/${projectId}/attachments${qs({ entity_type: "work_item", entity_id: task.id })}`).catch(() => []);
    setItems(r); setSel((s) => r.find((x) => x.id === s?.id) ?? r[0] ?? null);
  }, [projectId, task.id]);
  useEffect(() => { void load(); }, [load]);

  async function upload(files: FileList | File[]) {
    setBusy(true);
    try {
      for (const f of Array.from(files)) await apiUpload(`/projects/${projectId}/attachments`, f, { entity_type: "work_item", entity_id: task.id });
      toast.success("Attached."); await load(); await onChanged();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not attach the file"); } finally { setBusy(false); }
  }
  async function remove(a: Att) {
    try { await api(`/projects/${projectId}/attachments/${a.id}`, { method: "DELETE" }); toast.success("Removed."); await load(); await onChanged(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not remove it"); }
  }
  const k = sel ? kind(sel.filename) : "none";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title="Attachments" description={task.title} className="max-h-[92vh] max-w-5xl overflow-y-auto">
        <div className="grid gap-4 md:grid-cols-[18rem_minmax(0,1fr)]">
          <div className="space-y-3">
            {canWrite && (
              <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); }}
                className={cn("rounded-card border-2 border-dashed p-4 text-center transition-colors", over ? "border-brand bg-brand-soft" : "border-line")}>
                <UploadCloud className="mx-auto size-6 text-fg-subtle" aria-hidden="true" />
                <p className="mt-1 text-small text-fg-muted">Drop files here or</p>
                <Button className="mt-2" variant="secondary" size="sm" loading={busy} onClick={() => input.current?.click()}>Choose files</Button>
                <input ref={input} type="file" multiple hidden aria-label="Choose files to attach" onChange={(e) => { if (e.target.files?.length) void upload(e.target.files); e.target.value = ""; }} />
              </div>
            )}
            {items === null ? <p className="text-small text-fg-muted">Loading…</p> : items.length === 0 ? <p className="rounded-ctl border border-dashed border-line p-3 text-small text-fg-muted">No files attached yet.</p> : (
              <ul className="space-y-1" aria-label="Attached files">
                {items.map((a) => (
                  <li key={a.id}><button type="button" onClick={() => setSel(a)} aria-current={sel?.id === a.id} className={cn("flex w-full items-center gap-2 rounded-ctl border px-2 py-1.5 text-left transition-colors", sel?.id === a.id ? "border-brand bg-brand-soft" : "border-transparent hover:bg-surface-2")}>
                    <FileText className="size-4 shrink-0 text-fg-subtle" aria-hidden="true" /><span className="min-w-0 flex-1"><span className="block truncate text-small font-medium">{a.filename}</span><span className="block truncate text-caption text-fg-muted">{size(a.size_bytes)} · {fmt(a.created_at.slice(0, 10))}</span></span>
                  </button></li>
                ))}
              </ul>
            )}
          </div>
          <div className="min-h-64 min-w-0 rounded-card border border-line bg-surface-2/40">
            {!sel ? <div className="grid h-64 place-items-center text-small text-fg-muted"><span className="flex flex-col items-center gap-1"><Paperclip className="size-6" aria-hidden="true" />Choose a file to preview it</span></div> : (
              <div className="flex h-full flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2"><span className="min-w-0 truncate text-small font-medium">{sel.filename}</span>
                  <span className="flex gap-1"><a href={`${base}/${sel.id}/download`} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-small text-brand-fg hover:bg-brand-soft"><Download className="size-4" aria-hidden="true" />Download</a>
                    {canWrite && <button type="button" onClick={() => void remove(sel)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-small text-danger hover:bg-danger-soft"><Trash2 className="size-4" aria-hidden="true" />Remove</button>}</span></div>
                <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-2">
                  {k === "image" ? <img key={sel.id} src={`${base}/${sel.id}/preview`} alt={sel.filename} className="max-h-[60vh] max-w-full rounded-md object-contain" />
                    : k === "pdf" || k === "text" ? <iframe key={sel.id} title={`Preview of ${sel.filename}`} src={`${base}/${sel.id}/preview`} className="h-[60vh] w-full rounded-md border border-line bg-white" />
                    : <p className="text-center text-small text-fg-muted">There is no preview for this type of file.<br />Use Download to open it.</p>}
                </div>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------------------------ revise dates (the project manager) */
export function ReviseDialog({ task, onClose, onApply }: { task: WorkItem; onClose: () => void; onApply: (start: string | null, finish: string | null, reason: string) => Promise<string[]> }) {
  const [s, setS] = useState(task.effective_start ?? "");
  const [f, setF] = useState(task.effective_finish ?? "");
  const [why, setWhy] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); setErr(null);
    try { await onApply(s !== (task.effective_start ?? "") ? s || null : null, f !== (task.effective_finish ?? "") ? f || null : null, why.trim()); onClose(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not change the dates"); setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent title="Revise the dates" description={task.title} className="max-w-md">
        <p className="mb-3 text-small text-fg-muted">Baseline {fmt(task.planned_start)} → {fmt(task.planned_finish)} is kept. This adds a revision with your reason.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-small font-medium">New start<Input className="mt-1" type="date" value={s} onChange={(e) => setS(e.target.value)} /></label>
          <label className="text-small font-medium">New finish<Input className="mt-1" type="date" value={f} min={s || undefined} onChange={(e) => setF(e.target.value)} /></label>
        </div>
        <label className="mt-3 block text-small font-medium">Why are the dates changing? *<Input className="mt-1" value={why} placeholder="For example customer asked for more time" onChange={(e) => setWhy(e.target.value)} /></label>
        {err && <p role="alert" className="mt-2 text-small text-danger">{err}</p>}
        <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button loading={busy} disabled={why.trim().length < 3 || (s === (task.effective_start ?? "") && f === (task.effective_finish ?? ""))} onClick={() => void go()}>Revise dates</Button></div>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------------------------ revise a milestone (its name) */
export function MilestoneDialog({ name, onClose, onSave }: { name: string; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const [v, setV] = useState(name);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); setErr(null);
    try { await onSave(v.trim()); onClose(); } catch (e) { setErr(e instanceof Error ? e.message : "Could not save"); setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent title="Revise milestone" description={name} className="max-w-md">
        <label className="block text-small font-medium">Milestone name<Input autoFocus className="mt-1" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && v.trim() && v.trim() !== name) void go(); }} /></label>
        {err && <p role="alert" className="mt-2 text-small text-danger">{err}</p>}
        <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!v.trim() || v.trim() === name} onClick={() => void go()}>Save</Button></div>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------------------------ sub-tasks: a pop-up of the lines under a task */
export function SubTasksDialog({ ctx, opt, rootId, rootTitle, rootPhaseId, startAdding, onClose, onReload, onSelfChanged }: {
  ctx: GridCtx; opt: ReturnType<typeof useOptions>; rootId: string; rootTitle: string; rootPhaseId?: string | null; startAdding?: boolean; onClose: () => void; onReload: () => Promise<void> | void; onSelfChanged: () => void;
}) {
  const toast = useToast();
  const [stack, setStack] = useState<Task[]>([{ id: rootId, title: rootTitle, phaseId: rootPhaseId }]);
  const here = stack[stack.length - 1];
  const [rows, setRows] = useState<WorkItem[] | null>(null);
  const [adding, setAdding] = useState<{ after: string | null } | null>(startAdding ? { after: null } : null);
  const [flash, setFlash] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());

  const load = useCallback(async () => {
    const r = await api<{ items: WorkItem[] }>(`/projects/${ctx.projectId}/work-items${qs({ parent_id: here.id, size: 200 })}`).catch(() => ({ items: [] as WorkItem[] }));
    const items = [...r.items].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    setRows(items);
    if (items.length === 0) setAdding((a) => a ?? { after: null }); // nothing here yet: ready to write the first one
    // how many sub-tasks each of these has, for the branch badge
    const c = new Map<string, number>();
    await Promise.all(items.map((w) => api<{ total: number }>(`/projects/${ctx.projectId}/work-items${qs({ parent_id: w.id, size: 1 })}`).then((x) => { c.set(w.id, x.total); }).catch(() => {})));
    setCounts(c);
  }, [ctx.projectId, here.id]);
  useEffect(() => { void load(); }, [load]);

  // the dialog's rows act on the same server calls; after each one it refreshes its own list and the table behind it
  const mine: GridCtx = useMemo(() => ({
    ...ctx,
    patch: async (id, body) => { const w = await ctx.patch(id, body); if (w) setRows((rs) => rs && rs.map((x) => (x.id === id ? { ...x, ...w } : x))); return w; },
    create: async (body) => { const w = await ctx.create(body); await load(); if (w) setFlash(w.id); onSelfChanged(); return w; },
    copy: async (id) => { await ctx.copy(id); await load(); onSelfChanged(); },
    addSubTask: (id) => setStack((s) => [...s, { id, title: rows?.find((x) => x.id === id)?.title ?? "Sub-task", phaseId: rows?.find((x) => x.id === id)?.phase_id ?? here.phaseId }]),
    openSubTasks: (id) => setStack((s) => [...s, { id, title: rows?.find((x) => x.id === id)?.title ?? "Sub-task", phaseId: rows?.find((x) => x.id === id)?.phase_id ?? here.phaseId }]),
  }), [ctx, load, rows, here.phaseId, onSelfChanged]);

  const dnd: Dnd = useMemo(() => ({
    start: (id) => setDragId(id), over: (id) => setOverId(id), end: () => { setDragId(null); setOverId(null); },
    drop: (target) => {
      setOverId(null);
      const from = dragId; setDragId(null);
      if (!from || from === target || !rows) return;
      const ids = rows.map((x) => x.id); const a = ids.indexOf(from); const b = ids.indexOf(target);
      if (a < 0 || b < 0) return;
      ids.splice(b, 0, ids.splice(a, 1)[0]);
      setRows(ids.map((id) => rows.find((x) => x.id === id)!)); // the line moves at once; the server catches up
      api(`/projects/${ctx.projectId}/work-items/reorder`, { method: "POST", body: { ids } }).then(() => onSelfChanged()).catch((e) => { toast.error(e instanceof Error ? e.message : "Could not reorder"); void load(); });
    },
  }), [dragId, rows, ctx.projectId, load, toast, onSelfChanged]);

  const flat = useMemo(() => flatten(rows ?? [], counts, new Set<string>()), [rows, counts]);
  const lastId = rows?.[rows.length - 1]?.id ?? null;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) { onClose(); void onReload(); } }}>
      <DialogContent title="Sub-tasks" description={stack.map((t) => t.title).join("  ›  ")} className="max-h-[92vh] w-[min(96vw,84rem)] max-w-none overflow-hidden p-0">
        <div className="flex max-h-[88vh] flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
            {stack.length > 1 && <Button variant="secondary" size="sm" onClick={() => { setStack((s) => s.slice(0, -1)); setAdding(null); }}><ArrowLeft className="size-4" aria-hidden="true" />Back</Button>}
            <h3 className="min-w-0 flex-1 truncate text-h4 font-semibold">{here.title}</h3>
            <span className="text-small text-fg-muted">{rows ? `${rows.length} sub-task${rows.length === 1 ? "" : "s"}` : ""}{ctx.canWrite ? " · drag the handle to reorder" : ""}</span>
            {ctx.canWrite && <Button size="sm" onClick={() => setAdding({ after: lastId })}><Plus className="size-4" aria-hidden="true" />Add sub-task</Button>}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full table-fixed border-collapse text-sm" style={{ minWidth: tableMin(ctx.cols) }}>
              <GridHead cols={ctx.cols} />
              <tbody>
                {rows === null && <tr><td colSpan={13} className="px-5 py-8 text-center text-small text-fg-muted">Loading…</td></tr>}
                {rows && rows.length === 0 && !adding && <tr><td colSpan={13} className="px-5 py-10 text-center text-small text-fg-muted">No sub-tasks yet.{ctx.canWrite ? " Click Add sub-task to write the first one." : ""}</td></tr>}
                {flat.map((f) => (
                  <RowWithDraft key={f.w.id} f={f} mine={mine} opt={opt} dnd={ctx.canWrite && rows && rows.length > 1 ? dnd : undefined} isOver={overId === f.w.id && dragId !== f.w.id} flash={flash === f.w.id} menu={menu} setMenu={setMenu}
                    draftAfter={adding?.after === f.w.id} onCancel={() => setAdding(null)} parentId={here.id} phaseId={f.w.phase_id} onSaved={(w) => { setAdding({ after: w.id }); setFlash(w.id); }} />
                ))}
                {adding && adding.after === null && <DraftRow ctx={mine} opt={opt} phaseId={here.phaseId ?? null} parentId={here.id} place={{ depth: 0, guides: [], last: true }} onSaved={(w) => { setAdding({ after: w.id }); setFlash(w.id); }} onCancel={() => setAdding(null)} keepAdding />}
              </tbody>
            </table>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A task line and, when the user is adding right below it, the new line. */
function RowWithDraft({ f, mine, opt, dnd, isOver, flash, menu, setMenu, draftAfter, onCancel, parentId, phaseId, onSaved }: {
  f: ReturnType<typeof flatten>[number]; mine: GridCtx; opt: ReturnType<typeof useOptions>; dnd?: Dnd; isOver: boolean; flash: boolean; menu: string | null; setMenu: (id: string | null) => void;
  draftAfter: boolean; onCancel: () => void; parentId: string; phaseId: string | null; onSaved: (w: WorkItem) => void;
}) {
  return (
    <>
      <TaskRow w={f.w} place={{ depth: 0, guides: [], last: true }} subCount={f.subCount} ctx={mine} opt={opt} dnd={dnd} isOver={isOver} flash={flash} menuOpen={menu === f.w.id} setMenu={setMenu} />
      {draftAfter && <DraftRow ctx={mine} opt={opt} phaseId={phaseId} parentId={parentId} afterId={f.w.id} place={{ depth: 0, guides: [], last: true }} onSaved={onSaved} onCancel={onCancel} keepAdding />}
    </>
  );
}
