"use client";

import { ArrowDown, ArrowUp, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/overlays";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

export type ViewCol = { key: string; label: string; type: string; options?: string[]; visible: boolean; required: boolean };
export type View = { id: string; kind: "plan" | "detail"; name: string; description: string | null; columns: ViewCol[]; is_default: boolean; project_count: number | null; owner_name?: string | null; personal?: boolean };
type Draft = { id: string | null; kind: "plan" | "detail"; name: string; description: string; is_default: boolean; columns: ViewCol[] };
type Listing = { items: View[]; plan_columns: string[]; can_plan: boolean; can_detail: boolean };

const TYPES = [["text", "Text"], ["longtext", "Long text"], ["date", "Date"], ["number", "Number"], ["select", "Choice list"], ["person", "Person"]] as const;
const DETAIL_START: ViewCol[] = [
  { key: "item", label: "Item", type: "text", visible: true, required: true }, { key: "owner", label: "Owner", type: "person", visible: true, required: false },
  { key: "planned", label: "Planned date", type: "date", visible: true, required: false }, { key: "actual", label: "Actual date", type: "date", visible: true, required: false },
  { key: "status", label: "Status", type: "select", options: ["Open", "In progress", "Done", "Blocked"], visible: true, required: false }, { key: "remarks", label: "Remarks", type: "longtext", visible: true, required: false },
];

/** Masters → Views. Saved column sets: the plan's task view (set up by Admin, PMO and Project Managers) and a task's detailed view (anyone who works on tasks). Each column is shown or not, and mandatory or not. */
export default function ViewsPage() {
  const toast = useToast();
  const [data, setData] = useState<Listing | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"plan" | "detail">("plan");
  const [edit, setEdit] = useState<Draft | null>(null);
  const [del, setDel] = useState<View | null>(null);
  const load = useCallback(async () => { try { setErr(null); setData(await api<Listing>("/views")); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the views"); } }, []);
  useEffect(() => { void load(); }, [load]);
  const can = tab === "plan" ? data?.can_plan : data?.can_detail;
  const shown = (data?.items ?? []).filter((v) => v.kind === tab);
  const blank = (): Draft => ({ id: null, kind: tab, name: "", description: "", is_default: shown.length === 0, columns: tab === "plan" ? (data?.plan_columns ?? []).map((k) => ({ key: k, label: k, type: "text", visible: true, required: false })) : DETAIL_START.map((c) => ({ ...c })) });
  const fromView = (v: View): Draft => ({ id: v.id, kind: v.kind, name: v.name, description: v.description ?? "", is_default: v.is_default, columns: v.kind === "plan" ? [...v.columns, ...(data?.plan_columns ?? []).filter((k) => !v.columns.some((c) => c.key === k)).map((k) => ({ key: k, label: k, type: "text", visible: false, required: false }))] : v.columns.map((c) => ({ ...c })) });

  if (err) return <ErrorState description={err} onRetry={() => void load()} />;
  return (
    <PageContainer title="Views" description="Saved sets of columns. The plan view sets the columns of a project's task list; a detailed view sets the columns of a task's detail grid. For every column, choose whether it shows and whether it must be filled in."
      breadcrumbs={[{ label: "Masters", href: "/masters" }, { label: "Views" }]}
      actions={can ? <Button onClick={() => setEdit(blank())}><Plus className="size-4" aria-hidden="true" />Add {tab === "plan" ? "plan" : "detail"} view</Button> : undefined}>
      <div role="tablist" aria-label="View type" className="mb-4 inline-flex gap-1 rounded-ctl border border-line bg-surface-2 p-1">
        {([["plan", "Plan (task view)"], ["detail", "Detailed view"]] as const).map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("rounded-md px-3.5 py-1.5 text-small font-medium transition-colors", tab === k ? "bg-brand text-brand-on shadow-soft" : "text-fg-muted hover:text-fg")}>{label} <span className="ml-1 text-caption opacity-80">{(data?.items ?? []).filter((v) => v.kind === k).length}</span></button>)}
      </div>
      {tab === "plan" && data && !data.can_plan && <p role="status" className="mb-4 rounded-ctl border border-line bg-surface-2 px-3 py-2 text-small text-fg-muted">The plan view is set up by Admin, PMO and Project Managers. You can see it here; you configure the detailed view.</p>}
      {!data ? <Skeleton className="h-40 w-full" /> : shown.length === 0 ? (
        <EmptyState title={`No ${tab === "plan" ? "plan" : "detailed"} views yet`} description={can ? "Create one and choose its columns." : "Nothing has been set up yet."} actionLabel={can ? "New view" : undefined} onAction={() => setEdit(blank())} />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((v) => (
            <li key={v.id} className="rounded-card border-[1.5px] border-card-edge bg-elevated p-5 shadow-raised">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><h2 className="truncate text-h4 font-semibold">{v.name}</h2>{v.description && <p className="line-clamp-2 text-small text-fg-muted">{v.description}</p>}</div>
                <span className="flex shrink-0 gap-1">{v.is_default && <Badge tone="brand"><Star className="mr-1 inline size-3" aria-hidden="true" />Default</Badge>}{v.owner_name && <Badge>{v.owner_name}</Badge>}</span>
              </div>
              <p className="mt-2 text-caption text-fg-muted">{v.columns.filter((c) => c.visible).length} of {v.columns.length} columns shown · {v.columns.filter((c) => c.required).length} required{v.project_count ? ` · used by ${v.project_count} project${v.project_count === 1 ? "" : "s"}` : ""}</p>
              <p className="mt-1 line-clamp-2 text-caption text-fg-subtle">{v.columns.filter((c) => c.visible).map((c) => c.label + (c.required ? " *" : "")).join(" · ")}</p>
              {can && <div className="mt-3 flex gap-1 border-t border-line pt-3"><Button variant="secondary" size="sm" onClick={() => setEdit(fromView(v))}><Pencil className="size-4" aria-hidden="true" />Edit</Button><Button variant="ghost" size="sm" className="text-danger" aria-label={`Delete ${v.name}`} onClick={() => setDel(v)}><Trash2 className="size-4" aria-hidden="true" />Delete</Button></div>}
            </li>
          ))}
        </ul>
      )}
      {edit && <ViewDialog draft={edit} onClose={() => setEdit(null)} onSaved={async (n) => { setEdit(null); toast.success(`${n} saved.`); await load(); }} />}
      {del && <ConfirmDialog open onOpenChange={(o) => { if (!o) setDel(null); }} destructive title={`Delete “${del.name}”?`} confirmLabel="Delete view" description={del.project_count ? `${del.project_count} project(s) use it and will fall back to the default plan view.` : "Tasks already set up with this view keep their columns."} onConfirm={async () => { await api(`/views/${del.id}`, { method: "DELETE" }); toast.success("View deleted."); await load(); }} />}
    </PageContainer>
  );
}

/** The column editor. Used here and from a task's detail pop-up ("Save as a view"). */
export function ViewDialog({ draft, onClose, onSaved }: { draft: Draft; onClose: () => void; onSaved: (name: string, v: View) => void | Promise<void> }) {
  const [d, setD] = useState<Draft>(draft);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const plan = d.kind === "plan";
  const upd = (i: number, p: Partial<ViewCol>) => setD((x) => ({ ...x, columns: x.columns.map((c, j) => (j === i ? { ...c, ...p, ...(p.visible === false ? { required: false } : {}) } : c)) }));
  const move = (i: number, by: number) => setD((x) => { const n = [...x.columns]; const j = i + by; if (j < 0 || j >= n.length) return x; [n[i], n[j]] = [n[j], n[i]]; return { ...x, columns: n }; });
  const valid = d.name.trim().length >= 2 && d.columns.some((c) => c.visible) && d.columns.every((c) => c.label.trim());
  async function save() {
    setBusy(true); setErr(null);
    const body = { kind: d.kind, name: d.name.trim(), description: d.description.trim() || null, is_default: d.is_default, columns: d.columns.map((c) => ({ ...c, label: c.label.trim(), options: c.type === "select" ? (c.options ?? []).map((o) => o.trim()).filter(Boolean) : undefined })) };
    try { const v = d.id ? await api<View>(`/views/${d.id}`, { method: "PUT", body }) : await api<View>("/views", { method: "POST", body }); await onSaved(body.name, v); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not save the view"); setBusy(false); }
  }
  const field = "h-8 rounded-md border border-line bg-surface px-2 text-small outline-none focus:border-brand";
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent title={`${d.id ? "Edit" : "New"} ${plan ? "plan" : "detailed"} view`} description={plan ? "Choose which task columns show, and which must be filled in when a task is added." : "Choose the columns of the detail grid, which show, and which must be filled in when a task line is added."} className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-small font-medium">View name *<Input className="mt-1" autoFocus value={d.name} placeholder={plan ? "For example Delivery plan" : "For example Sign-off sheet"} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
            <label className="text-small font-medium">Description<Input className="mt-1" value={d.description} placeholder="Optional" onChange={(e) => setD({ ...d, description: e.target.value })} /></label>
          </div>
          <label className="flex items-center gap-2 text-small"><input type="checkbox" checked={d.is_default} onChange={(e) => setD({ ...d, is_default: e.target.checked })} className="size-4 accent-[var(--brand)]" />{plan ? "Use this plan view for every project that has not picked another" : "Start new task grids from this view"}</label>
          <div className="overflow-hidden rounded-card border border-line">
            <div className="grid grid-cols-[1fr_4.5rem_5.5rem_4.5rem] items-center gap-2 border-b border-line bg-surface-2 px-3 py-2 text-caption font-semibold uppercase tracking-wide text-fg-muted"><span>Column</span><span className="text-center">Show</span><span className="text-center">Mandatory</span><span /></div>
            <ul className="divide-y divide-line">
              {d.columns.map((c, i) => (
                <li key={`${c.key}-${i}`} className="grid grid-cols-[1fr_4.5rem_5.5rem_4.5rem] items-center gap-2 px-3 py-1.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {plan ? <span className={cn("text-small font-medium", !c.visible && "text-fg-subtle")}>{c.label}</span> : <>
                      <input aria-label="Column name" value={c.label} onChange={(e) => upd(i, { label: e.target.value })} className={cn(field, "w-44")} />
                      <select aria-label="Column type" value={c.type} onChange={(e) => upd(i, { type: e.target.value })} className={field}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                      {c.type === "select" && <input aria-label="Choices, separated by commas" placeholder="Choices, separated by commas" value={(c.options ?? []).join(", ")} onChange={(e) => upd(i, { options: e.target.value.split(",").map((x) => x.trimStart()) })} className={cn(field, "w-56")} />}
                    </>}
                  </div>
                  <span className="text-center"><input type="checkbox" aria-label={`Show ${c.label}`} checked={c.visible} onChange={(e) => upd(i, { visible: e.target.checked })} className="size-4 accent-[var(--brand)]" /></span>
                  <span className="text-center"><input type="checkbox" aria-label={`${c.label} is mandatory`} checked={c.required} disabled={!c.visible} onChange={(e) => upd(i, { required: e.target.checked })} className="size-4 accent-[var(--brand)] disabled:opacity-40" /></span>
                  <span className="flex justify-end">
                    <button type="button" aria-label={`Move ${c.label} up`} disabled={i === 0} onClick={() => move(i, -1)} className="rounded p-1 text-fg-muted hover:bg-surface-2 disabled:opacity-30"><ArrowUp className="size-4" /></button>
                    <button type="button" aria-label={`Move ${c.label} down`} disabled={i === d.columns.length - 1} onClick={() => move(i, 1)} className="rounded p-1 text-fg-muted hover:bg-surface-2 disabled:opacity-30"><ArrowDown className="size-4" /></button>
                    {!plan && <button type="button" aria-label={`Remove ${c.label}`} disabled={d.columns.length === 1} onClick={() => setD({ ...d, columns: d.columns.filter((_, j) => j !== i) })} className="rounded p-1 text-danger hover:bg-danger-soft disabled:opacity-30"><Trash2 className="size-4" /></button>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          {!plan && <Button type="button" variant="secondary" size="sm" onClick={() => setD({ ...d, columns: [...d.columns, { key: `c${Date.now().toString(36)}`, label: "New column", type: "text", visible: true, required: false }] })}><Plus className="size-4" aria-hidden="true" />Add column</Button>}
          {err && <p role="alert" className="rounded-ctl border border-danger bg-danger-soft px-3 py-1.5 text-small text-danger">{err}</p>}
          <div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!valid} onClick={() => void save()}>{d.id ? "Save view" : "Create view"}</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
