"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Empty, ErrorBox, Input, Label, Select, Loading } from "@/components/ui";
import { api, downloadFile, qs, type Page, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmt, today, type PlanLink, type Status, type WorkItem } from "@/lib/plan";
import { ConfirmDialog } from "@/components/manage/Workspace";
import { useQuickProduct } from "@/components/QuickAdd";
import { useToast } from "@/components/Toast";
import Calendar from "./Calendar";
import Gantt, { QuickAddBar, type AddRequest, type QuickCreate } from "./Gantt";
import WorkItemDrawer, { type Prefill } from "./WorkItemDrawer";
import CloseTaskDialog from "./CloseTaskDialog";
import { COLS, DraftRow, tableMin, GridHead, MilestoneDraft, MilestoneRow, TaskRow, flatten, summarise, useOptions, type Dnd, type ExtraCol, type GridCtx, type Loc, type Member, type MStat } from "./PlanGrid";
import { cn } from "@/lib/cn";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { DetailsDialog } from "./TaskDetails";
import Workload from "./Workload";
import { BulkBar } from "./BulkBar";
import { AssignDialog, AttachmentsDialog, MilestoneDialog, ReviseDialog } from "./TaskDialogs";
import { Button } from "@/components/ui/button";
import { ChevronsDownUp, ChevronsUpDown, Columns3, Download, Plus, Search, SlidersHorizontal, X } from "lucide-react";

type Res = { items: WorkItem[]; total: number; as_of: string; grace_days: number; can_revise?: boolean };
const VIEWS = ["Table", "Gantt", "Calendar", "Workload"] as const;

type Layout = { labels: Record<string, string>; hidden: string[] }; // built-in columns this project renames or does not use
const NO_REQ: string[] = [];
const TOOL = "inline-flex h-9 items-center gap-1.5 rounded-ctl border border-line bg-surface px-3 text-small font-medium text-fg transition-colors hover:bg-surface-2";
const NO_COUNTS = new Map<string, number>();
const NO_TASKS = new Set<string>();

export default function PlanTab({ projectId, products, onChanged, initialView = "Table", hideViews = false }: { projectId: string; products: Row[]; onChanged: () => void; initialView?: (typeof VIEWS)[number]; hideViews?: boolean }) {
  const { can } = useAuth();
  const [view, setView] = useState<(typeof VIEWS)[number]>(initialView);
  const [productId, setProductId] = useState("");
  const [onlyTagged, setOnlyTagged] = useState(false);
  const [status, setStatus] = useState("");
  const [late, setLate] = useState(false);
  const filtersLoaded = useRef(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [extraCols, setExtraCols] = useState<ExtraCol[]>([]);
  const [newCol, setNewCol] = useState<{ label: string; type: ExtraCol["type"]; options: string } | null>(null);
  const [layout, setLayout] = useState<Layout>({ labels: {}, hidden: [] });
  const [colsOpen, setColsOpen] = useState(false);
  useEffect(() => { api<{ columns: ExtraCol[]; layout?: Layout }>(`/projects/${projectId}/plan-columns`).then((r) => { setExtraCols(r.columns); if (r.layout) setLayout(r.layout); }).catch(() => {}); }, [projectId]);
  const [q, setQ] = useState("");
  const [asOf, setAsOf] = useState(today());
  const [res, setRes] = useState<Res | null>(null);
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phases, setPhases] = useState<Row[]>([]);
  const [links, setLinks] = useState<PlanLink[]>([]);
  const [prefill, setPrefill] = useState<Prefill | undefined>(undefined);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [locations, setLocations] = useState<Loc[]>([]);
  const [dlg, setDlg] = useState<null | { kind: "assign" | "attach" | "revise" | "subs" | "details"; id: string; add?: boolean }>(null);
  const [del, setDel] = useState<WorkItem | null>(null);
  const [openTasks, setOpenTasks] = useState<Set<string>>(new Set()); // tasks are folded until you open them
  const [openGroups, setOpenGroups] = useState<Set<string> | null>(null); // null: only the first milestone is open
  const [cols, setCols] = useState<string[]>([...COLS]);
  const [selected, setSelected] = useState<Set<string>>(new Set()); // tasks ticked for a change to all of them
  const [bulkDel, setBulkDel] = useState(false);
  const undoRef = useRef<{ label: string; run: () => Promise<unknown> }[]>([]); // what Ctrl+Z takes back, newest last
  const [hiddenCols, setHiddenCols] = useState<string[]>([]); // columns this person has switched off (kept per login)
  useEffect(() => {
    if (!filtersLoaded.current || hideViews) return;
    const t = setTimeout(() => { api("/prefs/plan.filters", { method: "PUT", body: { value: { productId, status, late, q, view } } }).catch(() => {}); }, 600);
    return () => clearTimeout(t);
  }, [productId, status, late, q, view, hideViews]);
  const offByView = useMemo(() => new Set(layout.hidden), [layout]);
  const required = NO_REQ;
  const shownCols = useMemo(() => cols.filter((c) => !hiddenCols.includes(c) && !offByView.has(c)), [cols, hiddenCols, offByView]);
  const [mAdd, setMAdd] = useState<null | { before: string | null; after: string | null }>(null);
  const [mDlg, setMDlg] = useState<null | { kind: "rename" | "delete"; id: string }>(null);
  const [dragPhase, setDragPhase] = useState<string | null>(null);
  const [overPhase, setOverPhase] = useState<string | null>(null);
  const dragRef = useRef<string | null>(null);
  const phaseDragRef = useRef<string | null>(null);
  const itemsRef = useRef<WorkItem[]>([]);
  const phasesRef = useRef<Row[]>([]);
  const [adding, setAdding] = useState<null | { phase: string | null; parent: string | null; after: string | null }>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [bump, setBump] = useState(0);
  const toast = useToast();
  const prodKey = products.map((x) => String(x.id)).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableProducts = useMemo(() => products, [prodKey]); // the page hands over a new list on every refresh; the rows should not redraw for that
  useEffect(() => {
    api<{ value: string[] | null }>("/prefs/plan.columns").then((r) => {
      if (Array.isArray(r.value)) { const known = r.value.filter((k) => (COLS as readonly string[]).includes(k)); setCols([...known, ...COLS.filter((k) => !known.includes(k))]); }
    }).catch(() => {});
  }, []);
  useEffect(() => {
    // the filters a person used last come back by themselves: kept per login in the backend, no "save view" step
    api<{ value: { productId?: string; status?: string; late?: boolean; q?: string; view?: string } | null }>("/prefs/plan.filters").then((r) => { const v = r.value; if (!v) return; if (v.productId) setProductId(v.productId); if (v.status) setStatus(v.status); if (v.late) setLate(true); if (v.q) setQ(v.q); if (!hideViews && v.view && (VIEWS as readonly string[]).includes(v.view)) setView(v.view as (typeof VIEWS)[number]); filtersLoaded.current = true; }).catch(() => { filtersLoaded.current = true; });
    api<{ value: string[] | null }>("/prefs/plan.hidden").then((r) => { if (Array.isArray(r.value)) setHiddenCols(r.value.filter((k) => (COLS as readonly string[]).includes(k))); }).catch(() => {});
  }, []);
  useQuickProduct(productId || undefined);
  useEffect(() => { api<Page<Status>>("/status-configs?q=work_item&size=50").then((p) => setStatuses(p.items.filter((x) => x.entity_type === "work_item"))).catch(() => {}); }, []);
  const [team, setTeam] = useState<Member[]>([]);
  useEffect(() => { const t = new URLSearchParams(window.location.search).get("task"); if (t) setOpen(t); }, []); // a notification link opens its task
  useEffect(() => { api<{ items: Member[] }>(`/projects/${projectId}/team`).then((r) => setTeam(r.items)).catch(() => {}); }, [projectId]);
  useEffect(() => { api<{ locations?: { id: string; name: string }[] }>(`/projects/${projectId}`).then((p) => setLocations((p.locations ?? []).map((l) => ({ id: String(l.id), name: String(l.name) })))).catch(() => {}); }, [projectId]);
  const [phaseDialog, setPhaseDialog] = useState<null | { id: string | null; name: string }>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [items, ph, ln] = await Promise.all([
        api<Res>(`/projects/${projectId}/work-items${qs({ size: 500, as_of: asOf, product_id: productId, include_unassigned: !onlyTagged, status_category: status, overdue: late ? true : undefined, q })}`),
        api<Row[]>(`/projects/${projectId}/phases`),
        api<PlanLink[]>(`/projects/${projectId}/dependencies${qs({ as_of: asOf })}`),
      ]);
      setRes(items); setPhases(ph); setLinks(ln);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load plan");
    }
  }, [projectId, asOf, productId, onlyTagged, status, late, q]);
  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => {
    const items = res?.items ?? [];
    const mk = (key: string, id: string | null, name: string, its: WorkItem[]) => ({ key, id, name, items: its, stat: summarise(its) });
    const out: { key: string; id: string | null; name: string; items: WorkItem[]; stat: MStat }[] = phases.map((p) => mk(String(p.id), String(p.id), String(p.name), items.filter((w) => w.phase_id === String(p.id))));
    const loose = items.filter((w) => !w.phase_id || !phases.some((p) => String(p.id) === w.phase_id));
    if (loose.length) out.push(mk("none", null, "(no phase)", loose));
    return out;
  }, [res, phases]);
  useEffect(() => { itemsRef.current = res?.items ?? []; phasesRef.current = phases; }, [res, phases]);
  const changed = async () => { await load(); onChanged(); };
  const softChanged = useCallback(() => setBump((n) => n + 1), []);
  useEffect(() => { if (!bump) return; const t = setTimeout(onChanged, 3000); return () => clearTimeout(t); }, [bump]); // eslint-disable-line react-hooks/exhaustive-deps -- the project header catches up without a reload of the plan
  const reloadItems = useCallback(async () => {
    const r = await api<Res>(`/projects/${projectId}/work-items${qs({ size: 500, as_of: asOf, product_id: productId, include_unassigned: !onlyTagged, status_category: status, overdue: late ? true : undefined, q })}`);
    setRes(r);
  }, [projectId, asOf, productId, onlyTagged, status, late, q]);

  function add(r: AddRequest) {
    if (r.type === "phase") { setPhaseDialog({ id: null, name: "" }); return; }
    setPrefill({ phase_id: r.phaseId ?? undefined, parent_id: r.parentId ?? undefined, kind: r.type === "milestone" ? "milestone" : "task" });
    setOpen("new");
  }
  async function reschedule(item: WorkItem, start: string | null, finish: string | null, reason: string): Promise<string[]> {
    const r = await api<{ successor_conflicts: { title: string; earliest: string }[] }>(`/projects/${projectId}/work-items/${item.id}/reschedule`,
      { method: "POST", body: { start, finish, reason, approve: can("plan:approve") } });
    await changed();
    return r.successor_conflicts.map((c) => `'${c.title}' now starts before its predecessor finishes (earliest ${fmt(c.earliest)})`);
  }
  async function link(pred: string, succ: string): Promise<string[]> {
    const r = await api<{ warnings: string[] }>(`/projects/${projectId}/work-items/${succ}/dependencies`, { method: "POST", body: { predecessor_id: pred, lag_days: 0 } });
    await changed();
    return r.warnings;
  }
  async function unlink(id: string) { await api(`/projects/${projectId}/dependencies/${id}`, { method: "DELETE" }); await changed(); }
  async function savePhase(name: string) {
    if (!phaseDialog) return;
    if (phaseDialog.id) await api(`/projects/${projectId}/phases/${phaseDialog.id}`, { method: "PATCH", body: { name } });
    else await api(`/projects/${projectId}/phases`, { method: "POST", body: { name } });
    setPhaseDialog(null);
    await changed();
  }

  const statusColors = useMemo(() => Object.fromEntries(statuses.filter((s) => s.color).map((s) => [s.label, String(s.color)])), [statuses]);
  async function quickCreate(b: QuickCreate) {
    await api(`/projects/${projectId}/work-items`, { method: "POST", body: { title: b.title, kind: b.kind, phase_id: b.phase_id, planned_start: b.planned_start, planned_finish: b.planned_finish, status: "not_started", ...(productId ? { product_id: productId } : {}) } });
    await changed();
  }
  const patch = async (id: string, body: Record<string, unknown>) => { await api(`/projects/${projectId}/work-items/${id}`, { method: "PATCH", body }); await changed(); };
  const patchRaw = useCallback(async (id: string, body: Record<string, unknown>): Promise<WorkItem | null> => {
    try {
      const w = await api<WorkItem>(`/projects/${projectId}/work-items/${id}`, { method: "PATCH", body });
      setRes((r) => (r ? { ...r, items: r.items.map((x) => (x.id === id ? { ...x, ...w } : x)) } : r));
      softChanged();
      return w;
    } catch (e) { toast.err(e instanceof Error ? e.message : "Could not save"); return null; }
  }, [projectId, softChanged, toast]);
  /** The values a change would overwrite, in the form the server takes them, so the change can be put back. */
  const inverseOf = useCallback((w: WorkItem, body: Record<string, unknown>) => {
    const inv: Record<string, unknown> = {};
    for (const k of Object.keys(body)) {
      if (k === "status") inv.status = statuses.find((s) => s.label === w.status_raw)?.code;
      else if (k === "responsible_user_ids") inv[k] = (w.responsible_users ?? []).map((u) => u.id);
      else if (k === "notification_user_ids") inv[k] = (w.notification_users ?? []).map((u) => u.id);
      else if (k === "location_ids") inv[k] = (w.locations ?? []).map((l) => l.id);
      else inv[k] = (w as unknown as Record<string, unknown>)[k] ?? null;
    }
    return inv;
  }, [statuses]);
  const pushUndo = useCallback((label: string, run: () => Promise<unknown>) => { undoRef.current = [...undoRef.current.slice(-29), { label, run }]; }, []);
  const [closing, setClosing] = useState<{ id: string; body: Record<string, unknown> } | null>(null);
  const [bulkClose, setBulkClose] = useState<{ code: string; ids: string[] } | null>(null); // a bulk status that closes open tasks waits for remarks and files
  const gridPatch = useCallback(async (id: string, body: Record<string, unknown>): Promise<WorkItem | null> => {
    const old = itemsRef.current.find((x) => x.id === id);
    // closing a task (it is not closed now, and the change makes it done) opens the Close pop-up: remarks and files first, then the change is made
    if (old && !old.is_closed && old.kind !== "milestone" && typeof body.status === "string" && statuses.some((s) => s.category === "done" && s.code === body.status)) { setClosing({ id, body }); return null; }
    const inv = old ? inverseOf(old, body) : null;
    const w = await patchRaw(id, body);
    if (w && inv && Object.values(inv).every((v) => v !== undefined)) pushUndo(`change to ${old?.title ?? "a task"}`, () => patchRaw(id, inv));
    return w;
  }, [patchRaw, inverseOf, pushUndo, itemsRef, statuses]);
  const closeTask = async (remarks: string) => {
    if (!closing) return;
    const old = itemsRef.current.find((x) => x.id === closing.id);
    const inv = old ? inverseOf(old, { ...closing.body, remarks: 1 }) : null;
    const w = await patchRaw(closing.id, { ...closing.body, remarks: old?.remarks ? `${old.remarks}
${remarks}` : remarks });
    setClosing(null);
    if (w && inv && Object.values(inv).every((v) => v !== undefined)) pushUndo(`closing of ${old?.title ?? "a task"}`, () => patchRaw(closing.id, inv));
    await changed();
  };
  const undoLast = useCallback(async () => {
    const u = undoRef.current[undoRef.current.length - 1];
    if (!u) { toast.err("Nothing to undo."); return; }
    undoRef.current = undoRef.current.slice(0, -1);
    try { await u.run(); toast.ok(`Undone: ${u.label}.`); } catch (e) { toast.err(e instanceof Error ? e.message : "Could not undo"); }
  }, [toast]);
  const toggleSelect = useCallback((id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  /** One change to every ticked task. Each one is remembered, so a single Undo puts them all back. */
  async function bulkApply(label: string, make: (w: WorkItem) => Record<string, unknown>) {
    const picked = [...selected].map((id) => itemsRef.current.find((x) => x.id === id)).filter((w): w is WorkItem => !!w);
    const undone: { id: string; inv: Record<string, unknown> }[] = [];
    for (const w of picked) {
      const body = make(w);
      const inv = inverseOf(w, body);
      if (await patchRaw(w.id, body)) undone.push({ id: w.id, inv });
    }
    if (!undone.length) return;
    const back = async () => { for (const u of undone) await patchRaw(u.id, u.inv); };
    pushUndo(`${label} on ${undone.length} task${undone.length === 1 ? "" : "s"}`, back);
    toast.ok(`${label}: ${undone.length} task${undone.length === 1 ? "" : "s"} updated.`, { label: "Undo", onClick: () => { undoRef.current = undoRef.current.filter((x) => x.run !== back); void back().then(() => toast.ok("Undone.")); } });
  }
  async function bulkDelete() {
    const ids = [...selected];
    setBulkDel(false);
    try {
      await api(`/projects/${projectId}/lifecycle/work_item/bulk`, { method: "POST", body: { ids, action: "delete", confirm: true } });
      setSelected(new Set()); await changed();
      const back = async () => { await api(`/projects/${projectId}/lifecycle/work_item/bulk`, { method: "POST", body: { ids, action: "restore" } }); await changed(); };
      pushUndo(`delete of ${ids.length} task${ids.length === 1 ? "" : "s"}`, back);
      toast.ok(`${ids.length} task${ids.length === 1 ? "" : "s"} deleted.`, { label: "Undo", onClick: () => { undoRef.current = undoRef.current.filter((x) => x.run !== back); void back().then(() => toast.ok("Restored.")); } });
    } catch (e) { toast.err(e instanceof Error ? e.message : "Could not delete"); }
  }
  const copyLink = useCallback((id: string) => {
    void navigator.clipboard?.writeText(`${window.location.origin}/projects/${projectId}?tab=Plan&task=${id}`).then(() => toast.ok("Link copied.")).catch(() => toast.err("Could not copy the link."));
  }, [projectId, toast]);
  const gridCreate = useCallback(async (body: Record<string, unknown>): Promise<WorkItem | null> => {
    try {
      const w = await api<WorkItem>(`/projects/${projectId}/work-items`, { method: "POST", body: { ...body, ...(productId && !body.product_id ? { product_id: productId } : {}) } });
      setRes((r) => (r && !r.items.some((x) => x.id === w.id) ? { ...r, total: r.total + 1, items: [...r.items, w] } : r)); // it shows at once; the list catches up behind it
      void reloadItems().catch(() => {}); setFlash(w.id); softChanged();
      return w;
    } catch (e) { toast.err(e instanceof Error ? e.message : "Could not add the task"); return null; }
  }, [projectId, productId, reloadItems, softChanged, toast]);
  const gridCopy = useCallback(async (id: string) => {
    try { const w = await api<WorkItem>(`/projects/${projectId}/work-items/${id}/copy`, { method: "POST" }); await reloadItems(); setFlash(w.id); softChanged(); }
    catch (e) { toast.err(e instanceof Error ? e.message : "Could not copy"); }
  }, [projectId, reloadItems, softChanged, toast]);
  async function confirmDelete() {
    if (!del) return;
    try {
      const id = del.id;
      await api(`/projects/${projectId}/work-items/${id}`, { method: "DELETE" }); setDel(null); await changed();
      const back = async () => { await api(`/projects/${projectId}/lifecycle/work_item/${id}/restore`, { method: "POST" }); await changed(); };
      pushUndo(`delete of ${del.title}`, back);
      toast.ok("Task deleted.", { label: "Undo", onClick: () => { undoRef.current = undoRef.current.filter((x) => x.run !== back); void back().then(() => toast.ok("Restored.")); } });
    }
    catch (e) { setDel(null); toast.err(e instanceof Error ? e.message : "Could not delete"); }
  }
  const canWrite = can("projects:write");
  const canCols = can("plan_columns.configure"); // add, rename, hide and delete the plan's task-level columns (Admin, PM, APM)
  const ctx: GridCtx = useMemo(() => ({
    cols: shownCols, required, extraCols, projectId, products: stableProducts, team, locations, statuses, canWrite, canRevise: !!res?.can_revise,
    patch: gridPatch, create: gridCreate, copy: (id) => { void gridCopy(id); }, remove: setDel, // eslint-disable-line react-hooks/refs -- gridPatch reads the items ref only when a cell is edited, never while drawing
    openTask: (id) => setOpen(id), copyLink, openDetails: (id) => setDlg({ kind: "details", id }),
    openAssign: (id) => setDlg({ kind: "assign", id }), openAttach: (id) => setDlg({ kind: "attach", id }),
    revise: (w) => setDlg({ kind: "revise", id: w.id }),
  }), [shownCols, projectId, stableProducts, team, locations, statuses, canWrite, res?.can_revise, gridPatch, gridCreate, gridCopy, copyLink, required, extraCols]);
  const opt = useOptions(ctx);
  const dnd: Dnd = useMemo(() => ({
    start: (id) => { dragRef.current = id; setDragId(id); }, over: (id) => setOverId(id), end: () => { dragRef.current = null; setDragId(null); setOverId(null); },
    drop: (target) => {
      const from = dragRef.current; dragRef.current = null; setDragId(null); setOverId(null);
      const items = itemsRef.current;
      const a = items.find((x) => x.id === from), b = items.find((x) => x.id === target);
      if (!a || !b || a.id === b.id) return;
      if ((a.parent_id ?? null) !== (b.parent_id ?? null) || (a.phase_id ?? null) !== (b.phase_id ?? null)) { toast.err("Drag a task among the tasks at the same level."); return; }
      const sibs = items.filter((x) => (x.parent_id ?? null) === (a.parent_id ?? null) && (x.phase_id ?? null) === (a.phase_id ?? null)).sort((x, y) => (x.sort_order ?? 0) - (y.sort_order ?? 0));
      const ids = sibs.map((x) => x.id); ids.splice(ids.indexOf(b.id), 0, ids.splice(ids.indexOf(a.id), 1)[0]);
      const slots = sibs.map((x) => x.sort_order ?? 0).sort((x, y) => x - y);
      const order = new Map(ids.map((id, i) => [id, slots[i]]));
      setRes((r) => (r ? { ...r, items: r.items.map((x) => (order.has(x.id) ? { ...x, sort_order: order.get(x.id) } : x)) } : r)); // moves at once
      api(`/projects/${projectId}/work-items/reorder`, { method: "POST", body: { ids } }).catch((e) => { toast.err(e instanceof Error ? e.message : "Could not reorder"); void reloadItems(); });
    },
  }), [projectId, reloadItems, toast]);

  // milestones: add (above, below or at the end), move, revise, delete
  const phaseDnd: Dnd = useMemo(() => ({
    start: (id) => { phaseDragRef.current = id; setDragPhase(id); }, over: (id) => setOverPhase(id), end: () => { phaseDragRef.current = null; setDragPhase(null); setOverPhase(null); },
    drop: (target) => {
      const from = phaseDragRef.current; phaseDragRef.current = null; setDragPhase(null); setOverPhase(null);
      if (!from || from === target) return;
      const ids = phasesRef.current.map((x) => String(x.id));
      const a = ids.indexOf(from), b = ids.indexOf(target);
      if (a < 0 || b < 0) return;
      ids.splice(b, 0, ids.splice(a, 1)[0]);
      setPhases((ps) => ids.map((id) => ps.find((x) => String(x.id) === id)!).filter(Boolean));
      api(`/projects/${projectId}/phases/reorder`, { method: "POST", body: { ids } }).catch((e) => { toast.err(e instanceof Error ? e.message : "Could not move the milestone"); void load(); });
    },
  }), [projectId, load, toast]);
  async function addMilestone(name: string): Promise<boolean> {
    if (!mAdd) return false;
    try {
      const r = await api<{ id: string }>(`/projects/${projectId}/phases`, { method: "POST", body: { name, after_id: mAdd.after, before_id: mAdd.before } });
      setMAdd(null);
      setPhases(await api<Row[]>(`/projects/${projectId}/phases`));
      setOpenGroups((s) => new Set([...(s ?? []), String(r.id)]));
      setAdding({ phase: String(r.id), parent: null, after: null }); // ready for its first task
      onChanged();
      return true;
    } catch (e) { toast.err(e instanceof Error ? e.message : "Could not add the milestone"); return false; }
  }
  async function renameMilestone(id: string, name: string) {
    await api(`/projects/${projectId}/phases/${id}`, { method: "PATCH", body: { name } });
    setPhases((ps) => ps.map((x) => (String(x.id) === id ? { ...x, name } : x)));
    await reloadItems(); onChanged();
  }
  async function deleteMilestone() {
    const m = mDlg; if (!m) return;
    const g = groups.find((x) => x.id === m.id);
    try { await api(`/projects/${projectId}/phases/${m.id}${g?.items.length ? "?with_tasks=true" : ""}`, { method: "DELETE" }); setMDlg(null); await changed(); toast.ok("Milestone deleted."); }
    catch (e) { setMDlg(null); toast.err(e instanceof Error ? e.message : "Could not delete the milestone"); }
  }
  const moveCol = (from: string, to: string) => {
    const n = cols.filter((c) => c !== from); n.splice(n.indexOf(to), 0, from);
    setCols(n);
    api("/prefs/plan.columns", { method: "PUT", body: { value: n } }).catch(() => toast.err("Could not remember the column order"));
  };
  const resetCols = () => { setCols([...COLS]); setHiddenCols([]); api("/prefs/plan.columns", { method: "PUT", body: { value: null } }).catch(() => {}); api("/prefs/plan.hidden", { method: "PUT", body: { value: null } }).catch(() => {}); };
  const toggleCol = (k: string) => {
    const n = hiddenCols.includes(k) ? hiddenCols.filter((x) => x !== k) : [...hiddenCols, k];
    setHiddenCols(n);
    api("/prefs/plan.hidden", { method: "PUT", body: { value: n } }).catch(() => toast.err("Could not remember the columns"));
  };

  // keyboard: / search, Ctrl+Z undo, Ctrl+D duplicate the ticked task, Esc clears the ticks (never while typing in a field)
  useEffect(() => {
    if (view !== "Table") return;
    const typing = (t: EventTarget | null) => { const el = t as HTMLElement | null; return !!el && (el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el.tagName === "INPUT" && !["checkbox", "radio", "button"].includes((el as HTMLInputElement).type)) || el.isContentEditable); };
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target) || document.querySelector("[role=dialog]")) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); void undoLast(); }
      else if (mod && e.key.toLowerCase() === "d" && selected.size) { e.preventDefault(); [...selected].forEach((id) => gridCopy(id)); }
      else if (e.key === "Escape" && selected.size) setSelected(new Set());
      else if (e.key === "/" && !mod) { const box = document.querySelector<HTMLInputElement>("input[data-plan-search]"); if (box) { e.preventDefault(); box.focus(); } }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, undoLast, selected, gridCopy]);

  const activeFilters = (productId ? 1 : 0) + (status ? 1 : 0) + (late ? 1 : 0);
  async function saveExtraCols(cols: ExtraCol[], msg: string, lay?: Layout) {
    try { const r = await api<{ columns: ExtraCol[]; layout?: Layout }>(`/projects/${projectId}/plan-columns`, { method: "PUT", body: { columns: cols, ...(lay ? { layout: lay } : {}) } }); setExtraCols(r.columns); if (r.layout) setLayout(r.layout); toast.success(msg); void load(); }
    catch (e) { toast.err(e instanceof Error ? e.message : "Could not change the columns"); }
  }
  const taskOf = (id: string) => ({ id, title: res?.items.find((x) => x.id === id)?.title ?? "Task" });

  return (
    <>
      <ErrorBox message={error} />
      {/* above the grid: search, the view, and the filters (which float beside the grid) */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-60 flex-1 sm:max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
          <input data-plan-search value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tasks…  (press /)" aria-label="Search tasks" className="h-10 w-full rounded-ctl border border-line bg-surface pl-9 pr-3 text-sm outline-none focus:border-brand" />
        </div>
        {!hideViews && <label className="flex items-center gap-1.5 text-sm text-fg-muted">View
          <select aria-label="Plan view type" value={view} onChange={(e) => setView(e.target.value as (typeof VIEWS)[number])} className="h-10 rounded-ctl border border-line bg-surface px-2 text-sm font-medium text-fg outline-none focus:border-brand">
            {VIEWS.map((v) => <option key={v} value={v}>{v}</option>)}
          </select></label>}
        <Button variant={filtersOpen ? "primary" : "secondary"} onClick={() => setFiltersOpen((o) => !o)} aria-expanded={filtersOpen}><SlidersHorizontal className="size-4" aria-hidden="true" />Filters{activeFilters ? ` (${activeFilters})` : ""}</Button>
        <span className="ml-auto flex items-center gap-2">
          <Button variant="secondary" onClick={() => void downloadFile(`/projects/${projectId}/plan-export`, "plan.xlsx").catch((e) => toast.err(e instanceof Error ? e.message : "Export failed"))}><Download className="size-4" aria-hidden="true" />Export</Button>
        </span>
      </div>
      {filtersOpen && (
        <aside aria-label="Filters" className="fixed right-5 top-28 z-40 w-72 space-y-3 rounded-card border-[1.5px] border-card-edge bg-elevated p-4 shadow-raised">
          <div className="flex items-center justify-between"><h3 className="text-small font-semibold text-fg">Filters</h3><button type="button" onClick={() => setFiltersOpen(false)} aria-label="Close the filters" className="rounded p-1 text-fg-muted hover:bg-surface-2"><X className="size-4" /></button></div>
          <Label text="Product"><Select value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">All products</option>{products.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.code)}</option>)}</Select></Label>
          {productId && <label className="flex items-center gap-1.5 text-xs text-fg-muted"><input type="checkbox" checked={onlyTagged} onChange={(e) => setOnlyTagged(e.target.checked)} />Only tasks tagged to this product</label>}
          <Label text="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any</option><option value="not_started">Not started</option><option value="in_progress">In progress</option><option value="done">Done</option><option value="blocked">Blocked</option></Select></Label>
          <label className="flex items-center gap-1.5 text-xs text-fg-muted"><input type="checkbox" checked={late} onChange={(e) => setLate(e.target.checked)} />Delayed only</label>
          <Label text="Report date"><Input type="date" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} /></Label>
          {activeFilters > 0 && <button type="button" onClick={() => { setProductId(""); setStatus(""); setLate(false); setOnlyTagged(false); }} className="text-small font-medium text-brand-fg hover:underline">Clear filters</button>}
        </aside>
      )}
      {/* on the grid: add a milestone, open or fold every milestone, and the columns */}
      {view === "Table" && (
        <div className="flex flex-wrap items-center gap-2 rounded-t-card border border-b-0 border-line bg-surface px-3 py-2.5">
          {canWrite && <button type="button" onClick={() => setMAdd({ before: null, after: null })} className={cn(TOOL, "border-brand bg-brand text-brand-on hover:brightness-110")}><Plus className="size-4" aria-hidden="true" />Add milestone</button>}
          <span className="ml-auto inline-flex" role="group" aria-label="Expand or collapse">
            <button type="button" onClick={() => { setOpenGroups(new Set(groups.map((g) => g.key))); setOpenTasks(new Set((res?.items ?? []).map((x) => x.id))); }} className={cn(TOOL, "rounded-r-none")}><ChevronsUpDown className="size-4" aria-hidden="true" />Expand all</button>
            <button type="button" onClick={() => { setOpenGroups(new Set()); setOpenTasks(new Set()); }} className={cn(TOOL, "-ml-px rounded-l-none")}><ChevronsDownUp className="size-4" aria-hidden="true" />Collapse all</button>
          </span>
          <button type="button" onClick={() => setColsOpen(true)} className={TOOL}><Columns3 className="size-4" aria-hidden="true" />Columns{hiddenCols.length ? ` (${shownCols.length}/${cols.length - offByView.size})` : ""}</button>
        </div>
      )}
      {!res ? <Loading /> : res.items.length === 0 && (view !== "Table" || phases.length === 0) ? <>{can("projects:write") && <QuickAddBar phaseList={phases.map((p) => ({ id: String(p.id), name: String(p.name) }))} onQuickCreate={quickCreate} />}<Empty>No plan items match. Import a project plan under Smart Import, or add a milestone (phase) from the Gantt view.</Empty></> : view === "Gantt" ? (
        <Gantt items={res.items} phaseList={phases.map((p) => ({ id: String(p.id), name: String(p.name) }))} links={links} asOf={asOf} canEdit={can("projects:write")} onOpen={setOpen} onReschedule={reschedule} onLink={link} onUnlink={unlink} onAdd={add} statuses={statuses} statusColors={statusColors} onPatch={can("projects:write") ? patch : undefined} onQuickCreate={can("projects:write") ? quickCreate : undefined} onRenamePhase={(id, name) => setPhaseDialog({ id, name })} />
      ) : view === "Workload" ? (
        <Workload items={res.items} asOf={asOf} onOpen={setOpen} />
      ) : view === "Calendar" ? (
        <Calendar items={res.items} asOf={asOf} onOpen={setOpen} />
      ) : (
        <div className="overflow-x-auto rounded-b-card border border-line">
          <table className="wfx-plain w-full table-fixed border-collapse text-sm" style={{ minWidth: tableMin(shownCols, extraCols.length) }}>
            <GridHead labels={layout.labels} required={required} extra={extraCols} onRemoveExtra={canCols ? (c) => { if (window.confirm(`Remove the column ${c.label}? Its values are removed from every task.`)) void saveExtraCols(extraCols.filter((x) => x.key !== c.key), "Column removed."); } : undefined} cols={shownCols} onMove={canWrite ? moveCol : undefined} onReset={resetCols} custom={cols.join() !== [...COLS].join() || hiddenCols.length > 0} />
            <tbody>
              {groups.map((g, gi) => {
                const shut = openGroups ? !openGroups.has(g.key) : gi !== 0;
                const roots = [...g.items].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
                const rows = shut ? [] : flatten([...g.items].map((w) => ({ ...w, parent_id: null })).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)), NO_COUNTS, NO_TASKS, false);
                const drafting = !shut && adding && adding.phase === g.id && !adding.parent;
                const toggle = () => setOpenGroups((s) => { const n = new Set(s ?? (groups[0] ? [groups[0].key] : [])); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n; });
                const lastRoot = roots[roots.length - 1]?.id ?? null;
                const openAndAdd = () => { setOpenGroups((s) => new Set([...(s ?? (groups[0] ? [groups[0].key] : [])), g.key])); setAdding({ phase: g.id, parent: null, after: lastRoot }); };
                const acts = g.id ? { addTask: openAndAdd, addAbove: () => setMAdd({ before: g.id, after: null }), addBelow: () => setMAdd({ after: g.id, before: null }), rename: () => setMDlg({ kind: "rename", id: g.id! }), remove: () => setMDlg({ kind: "delete", id: g.id! }) } : undefined;
                return (
                  <Fragment key={g.key}>
                    {mAdd?.before === g.id && g.id && <MilestoneDraft onSave={addMilestone} onCancel={() => setMAdd(null)} />}
                    <MilestoneRow id={g.id} name={g.name} shut={shut} stat={g.stat} ctx={ctx} onToggle={toggle} acts={acts} menuOpen={menu === `m:${g.id}`} setMenu={setMenu} canEdit={canWrite}
                      dnd={canWrite && g.id ? phaseDnd : undefined} isOver={!!g.id && overPhase === g.id && dragPhase !== g.id} />
                    {rows.map((f) => (                      <TaskRow key={f.w.id} w={f.w} place={f.place} subCount={0} ctx={ctx} opt={opt} collapsed={false} sel={selected.has(f.w.id)} anySel={selected.size > 0} onSelect={toggleSelect}
                        menuOpen={menu === f.w.id} setMenu={setMenu} dnd={canWrite ? dnd : undefined} isOver={overId === f.w.id && dragId !== f.w.id} flash={flash === f.w.id} />
                    ))}
                    {drafting && <DraftRow ctx={ctx} opt={opt} phaseId={g.id} afterId={adding.after} place={{ depth: 0, guides: [], last: true }} keepAdding onSaved={(w) => setAdding({ phase: g.id, parent: null, after: w.id })} onCancel={() => setAdding(null)} />}
                    {canWrite && !shut && g.id && (
                      <tr><td colSpan={COLS.length + extraCols.length + 2} className="border-b border-line py-1 pl-3">
                        <button type="button" style={{ position: "sticky", left: 12 }} onClick={() => (drafting ? (document.querySelector('input[aria-label="Write a task name"]') as HTMLInputElement | null)?.focus() : setAdding({ phase: g.id, parent: null, after: lastRoot }))} className="inline-flex items-center gap-1 rounded-ctl px-2 py-1 text-small text-fg-muted transition-colors hover:bg-brand-soft hover:text-brand-fg"><Plus className="size-3.5" aria-hidden="true" />Add task…</button>
                      </td></tr>
                    )}
                    {mAdd?.after === g.id && g.id && <MilestoneDraft onSave={addMilestone} onCancel={() => setMAdd(null)} />}
                  </Fragment>
                );
              })}
              {mAdd && !mAdd.before && !mAdd.after && <MilestoneDraft onSave={addMilestone} onCancel={() => setMAdd(null)} />}
            </tbody>
          </table>
        </div>
      )}
      {canWrite && selected.size > 0 && view === "Table" && (
        <BulkBar count={selected.size} statuses={statuses} team={team}
          onStatus={(code) => {
            const closes = statuses.some((s) => s.category === "done" && s.code === code);
            const open = [...selected].map((id) => itemsRef.current.find((x) => x.id === id)).filter((w): w is WorkItem => !!w && !w.is_closed && w.kind !== "milestone");
            if (closes && open.length) setBulkClose({ code, ids: open.map((w) => w.id) });
            else void bulkApply("Status changed", () => ({ status: code }));
          }}
          onResponsible={(uid) => void bulkApply("Responsible added", (w) => ({ responsible_user_ids: [...new Set([...(w.responsible_users ?? []).map((u) => u.id), uid])] }))}
          onFinish={(d) => void bulkApply("Finish date set", () => ({ planned_finish: d }))}
          onDelete={() => setBulkDel(true)} onClear={() => setSelected(new Set())} />
      )}
      {bulkDel && <ConfirmDialog title={`Delete ${selected.size} task${selected.size === 1 ? "" : "s"}?`} confirmLabel="Delete" reasonLabel="" minReason={0} onCancel={() => setBulkDel(false)} onConfirm={bulkDelete}>They and their sub-tasks go to the trash. You can undo this straight afterwards, or restore them from the Archive tab.</ConfirmDialog>}
      {open && <WorkItemDrawer projectId={projectId} itemId={open === "new" ? null : open} prefill={open === "new" ? prefill : undefined} phases={phases} products={products} onClose={() => setOpen(null)} onChanged={changed} onOpen={(id) => setOpen(id)} />}
      {dlg?.kind === "assign" && <AssignDialog projectId={projectId} task={taskOf(dlg.id)} canWrite={canWrite} onClose={() => setDlg(null)} onChanged={reloadItems} />}
      {dlg?.kind === "details" && <DetailsDialog projectId={projectId} task={{ id: dlg.id, title: taskOf(dlg.id).title, milestone: res?.items.find((x) => x.id === dlg.id)?.phase_name }} canWrite={canWrite} onClose={() => setDlg(null)} onChanged={reloadItems} />}
      {bulkClose && <CloseTaskDialog projectId={projectId} heading={bulkClose.ids.length === 1 ? "Close this task" : `Close ${bulkClose.ids.length} tasks`}
        task={{ id: bulkClose.ids[0], title: bulkClose.ids.length === 1 ? taskOf(bulkClose.ids[0]).title : `${bulkClose.ids.slice(0, 3).map((id) => taskOf(id).title).join(", ")}${bulkClose.ids.length > 3 ? ` and ${bulkClose.ids.length - 3} more` : ""}` }}
        also={bulkClose.ids.slice(1)} onCancel={() => setBulkClose(null)}
        onConfirm={async (remarks) => { const code = bulkClose.code, ids = new Set(bulkClose.ids); await bulkApply("Closed", (w) => ({ status: code, ...(ids.has(w.id) ? { remarks: w.remarks ? `${w.remarks}\n${remarks}` : remarks } : {}) })); setBulkClose(null); await changed(); }} />}
      {closing && <CloseTaskDialog projectId={projectId} task={{ id: closing.id, title: res?.items.find((x) => x.id === closing.id)?.title ?? "Task" }} onCancel={() => setClosing(null)} onConfirm={closeTask} />}
      {dlg?.kind === "attach" && <AttachmentsDialog projectId={projectId} task={taskOf(dlg.id)} canWrite={canWrite} onClose={() => setDlg(null)} onChanged={reloadItems} />}
      {dlg?.kind === "revise" && res?.items.find((x) => x.id === dlg.id) && <ReviseDialog task={res.items.find((x) => x.id === dlg.id)!} onClose={() => setDlg(null)} onApply={(st, fi, why) => reschedule(res.items.find((x) => x.id === dlg.id)!, st, fi, why)} />}
      {mDlg?.kind === "rename" && <MilestoneDialog name={String(phases.find((x) => String(x.id) === mDlg.id)?.name ?? "")} onClose={() => setMDlg(null)} onSave={(n) => renameMilestone(mDlg.id, n)} />}
      {mDlg?.kind === "delete" && (() => { const g = groups.find((x) => x.id === mDlg.id); return (
        <ConfirmDialog title="Delete this milestone?" confirmLabel="Delete milestone" danger reasonLabel="" minReason={0} onCancel={() => setMDlg(null)} onConfirm={deleteMilestone}>
          &ldquo;{g?.name}&rdquo;{g?.items.length ? ` and its ${g.items.length} task${g.items.length === 1 ? "" : "s"} (with their sub-tasks) go to the trash and can be restored from the Archive tab.` : " has no tasks and is removed."}
        </ConfirmDialog>); })()}
      {del && <ConfirmDialog title="Delete this task?" confirmLabel="Delete" reasonLabel="" minReason={0} onCancel={() => setDel(null)} onConfirm={confirmDelete}>&ldquo;{del.title}&rdquo; and its sub-tasks are removed from the plan.</ConfirmDialog>}
      {phaseDialog && (
        <ConfirmDialog title={phaseDialog.id ? "Rename phase" : "Add a phase"} confirmLabel={phaseDialog.id ? "Rename" : "Add phase"} reasonLabel="Phase name" minReason={1} initial={phaseDialog.name}
          onCancel={() => setPhaseDialog(null)} onConfirm={savePhase}>A phase groups tasks on the plan and on the dashboards. Add tasks to it afterwards.</ConfirmDialog>
      )}
      {colsOpen && <ColumnsDialog cols={cols} hiddenForMe={hiddenCols} layout={layout} extra={extraCols} canManage={canCols}
        onToggleMine={toggleCol} onResetMine={resetCols} onAdd={() => setNewCol({ label: "", type: "text", options: "" })}
        onSave={(lay, extra) => saveExtraCols(extra, "Columns saved for everyone on this project.", lay).then(() => setColsOpen(false))} onClose={() => setColsOpen(false)} />}
      {newCol && (
        <Dialog open onOpenChange={(o) => { if (!o) setNewCol(null); }}>
          <DialogContent title="Add a column" description="A column of this project's plan. Everyone on the project sees it and can fill it in on each task." className="max-w-md">
            <form onSubmit={(e) => { e.preventDefault(); const opts = newCol.options.split(",").map((x) => x.trim()).filter(Boolean); if (!newCol.label.trim() || (newCol.type === "select" && !opts.length)) return; void saveExtraCols([...extraCols, { key: "", label: newCol.label.trim(), type: newCol.type, ...(newCol.type === "select" ? { options: opts } : {}) } as ExtraCol], `Column ${newCol.label.trim()} added.`).then(() => setNewCol(null)); }} className="space-y-3">
              <label className="block text-small font-medium">Column name<Input autoFocus className="mt-1" value={newCol.label} onChange={(e) => setNewCol({ ...newCol, label: e.target.value })} placeholder="For example Effort (days)" /></label>
              <label className="block text-small font-medium">Type<Select className="mt-1" value={newCol.type} onChange={(e) => setNewCol({ ...newCol, type: e.target.value as ExtraCol["type"] })}><option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="select">Choice list</option></Select></label>
              {newCol.type === "select" && <label className="block text-small font-medium">Choices<Input className="mt-1" value={newCol.options} onChange={(e) => setNewCol({ ...newCol, options: e.target.value })} placeholder="Separated by commas, for example Dev, QA, Live" /></label>}
              <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setNewCol(null)}>Cancel</Button><Button type="submit" disabled={!newCol.label.trim()}>Add column</Button></div>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/** Columns: everyone picks the columns they see; people with Plan columns: Configure (Admin, PM, APM) also rename, hide, add and delete the project's task-level columns for everyone. */
function ColumnsDialog({ cols, hiddenForMe, layout, extra, canManage, onToggleMine, onResetMine, onAdd, onSave, onClose }: {
  cols: string[]; hiddenForMe: string[]; layout: Layout; extra: ExtraCol[]; canManage: boolean;
  onToggleMine: (c: string) => void; onResetMine: () => void; onAdd: () => void; onSave: (lay: Layout, extra: ExtraCol[]) => Promise<void>; onClose: () => void;
}) {
  const [labels, setLabels] = useState<Record<string, string>>({ ...layout.labels });
  const [hidden, setHidden] = useState<string[]>([...layout.hidden]);
  const [mine, setMine] = useState<ExtraCol[]>(extra.map((c) => ({ ...c })));
  const [busy, setBusy] = useState(false);
  useEffect(() => { setMine((m) => [...m, ...extra.filter((c) => !m.some((x) => x.key === c.key))]); }, [extra]); // a column just added shows here too
  const changed = JSON.stringify({ labels, hidden, mine }) !== JSON.stringify({ labels: layout.labels, hidden: layout.hidden, mine: extra });
  const field = "h-8 w-full rounded-md border border-line bg-surface px-2 text-small text-fg outline-none focus:border-brand";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title="Columns" description={canManage ? "Task-level columns of this project's plan. Changes here apply to everyone on the project." : "Choose the columns you see. Only an Admin, PM or APM can add, rename or delete the project's columns."} className="max-w-2xl">
        <div className="max-h-[60vh] overflow-y-auto">
          <table className="w-full text-small">
            <thead><tr className="text-left text-xs text-fg-muted"><th className="py-1.5">Column</th>{canManage && <th className="py-1.5">Name on this project</th>}<th className="py-1.5 text-center">I see it</th>{canManage && <th className="py-1.5 text-center">Used</th>}{canManage && <th />}</tr></thead>
            <tbody className="divide-y divide-line">
              {cols.map((c) => {
                const off = hidden.includes(c);
                return (
                  <tr key={c} className={cn(off && "opacity-60")}>
                    <td className="py-1.5 pr-2 text-fg">{c}</td>
                    {canManage && <td className="py-1.5 pr-2"><input aria-label={`Name of ${c}`} value={labels[c] ?? ""} placeholder={c} onChange={(e) => setLabels((l) => ({ ...l, [c]: e.target.value }))} className={field} /></td>}
                    <td className="py-1.5 text-center"><input type="checkbox" aria-label={`Show ${c} for me`} disabled={off} checked={!off && !hiddenForMe.includes(c)} onChange={() => onToggleMine(c)} /></td>
                    {canManage && <td className="py-1.5 text-center"><input type="checkbox" aria-label={`Use ${c} on this project`} checked={!off} onChange={() => setHidden((h) => (off ? h.filter((x) => x !== c) : [...h, c]))} /></td>}
                    {canManage && <td />}
                  </tr>
                );
              })}
              {mine.map((c, i) => (
                <tr key={c.key}>
                  <td className="py-1.5 pr-2 text-fg">{c.label}<span className="ml-1 text-[11px] text-fg-muted">added · {c.type}</span></td>
                  {canManage && <td className="py-1.5 pr-2"><input aria-label={`Name of ${c.label}`} value={c.label} onChange={(e) => setMine((m) => m.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} className={field} /></td>}
                  <td className="py-1.5 text-center text-fg-muted">✓</td>
                  {canManage && <td className="py-1.5 text-center text-fg-muted">✓</td>}
                  {canManage && <td className="py-1.5 text-right"><button type="button" onClick={() => { if (window.confirm(`Delete the column ${c.label}? Its values are removed from every task when you save.`)) setMine((m) => m.filter((_, j) => j !== i)); }} className="rounded-md px-2 py-1 text-xs text-danger hover:bg-danger-soft">Delete</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {canManage && <Button variant="secondary" size="sm" onClick={onAdd}><Plus className="size-4" />Add column</Button>}
            {hiddenForMe.length > 0 && <button type="button" onClick={onResetMine} className="text-small text-brand-fg hover:underline">Show all for me</button>}
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{canManage ? "Cancel" : "Close"}</Button>
            {canManage && <Button disabled={!changed || busy || mine.some((c) => !c.label.trim())} onClick={async () => { setBusy(true); try { await onSave({ labels: Object.fromEntries(Object.entries(labels).filter(([, v]) => v.trim())), hidden }, mine.map((c) => ({ ...c, label: c.label.trim() }))); } finally { setBusy(false); } }}>Save for everyone</Button>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
