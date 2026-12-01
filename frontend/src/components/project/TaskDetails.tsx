"use client";

import { ArrowDown, ArrowUp, Check, Download, GripVertical, History, Maximize2, Minimize2, Plus, Search, Settings2, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import LogPanel from "./LogPanel";
import { ViewDialog, type View } from "@/components/masters/ViewsPage";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Col = { key: string; label: string; type: "text" | "longtext" | "date" | "number" | "select" | "person"; options?: string[]; done_date?: boolean; required?: boolean; hidden?: boolean };
type Person = { id: string; name: string };
type Val = string | number | null | undefined;
type DRow = { id: string; data: Record<string, Val> };
type Sheet = { exists: boolean; title: string; columns: Col[]; rows: DRow[] };

const TYPES: { v: Col["type"]; l: string }[] = [{ v: "text", l: "Text" }, { v: "longtext", l: "Long text" }, { v: "date", l: "Date" }, { v: "number", l: "Number" }, { v: "select", l: "Choice list" }, { v: "person", l: "Person (project team)" }];
const GOOD = /^(approved|done|closed|pass|passed|yes|complete|completed|deployed|signed|reviewed|currently in use)\b/i;
const BAD = /^(not approved|rejected|fail|failed|blocked|no|overdue|dropped)\b/i;
const MID = /^(in progress|in dev|in development|in qa|pending|review|under|awaited|partial|open)\b/i;
const tone = (v: string) => (BAD.test(v) ? "bad" : GOOD.test(v) ? "good" : MID.test(v) ? "mid" : "none") as "good" | "bad" | "mid" | "none";
const PILL = { good: "bg-success-soft text-success", bad: "bg-danger-soft text-danger", mid: "bg-warning-soft text-warning-fg", none: "bg-surface-2 text-fg" };
const WIDTH: Record<Col["type"], string> = { text: "min-w-44", longtext: "min-w-[26rem] w-[26rem]", date: "min-w-36 w-36", number: "min-w-28 w-28", select: "min-w-40", person: "min-w-48" };
const DONE_COL: Col = { key: "_done_on", label: "Actual date", type: "date" }; // shown when the grid has no actual-date column of its own: ticking a line fills it with today
const BAR = { good: "bg-success", bad: "bg-danger", mid: "bg-warning", none: "bg-line-strong" };

/* ------------------------------------------------------------------------------------------------ one cell, edited in place */
function Cell({ col, value, disabled, onSave, autoFocus, people }: { col: Col; value: Val; disabled: boolean; onSave: (v: Val) => void; autoFocus?: boolean; people: Person[] }) {
  const [edit, setEdit] = useState(!!autoFocus && !disabled);
  const [v, setV] = useState<string>(value == null ? "" : String(value));
  const show = value == null || value === "" ? "" : col.type === "date" ? fmt(String(value)) : String(value);
  const done = (save: boolean) => { setEdit(false); if (save && v !== (value == null ? "" : String(value))) onSave(v === "" ? null : col.type === "number" ? Number(v) : v); };
  if (col.type === "person") {
    const cur = value == null ? "" : String(value);
    const known = people.find((p) => p.id === cur);
    const label = known?.name ?? cur;
    return disabled ? (label ? <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium">{label}</span> : <span className="text-fg-subtle">—</span>) : (
      <select aria-label={col.label} value={cur} onChange={(e) => onSave(e.target.value || null)} className="h-7 max-w-full cursor-pointer appearance-none rounded-full border border-transparent bg-surface-2 px-2.5 text-xs font-medium outline-none transition-colors hover:border-line focus:border-brand">
        <option value="">—</option>{cur && !known && <option value={cur}>{cur} (not on the team)</option>}{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    );
  }
  if (col.type === "select") {
    const opts = col.options ?? [];
    const cur = value == null ? "" : String(value);
    return disabled ? (cur ? <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", PILL[tone(cur)])}>{cur}</span> : <span className="text-fg-subtle">—</span>) : (
      <select aria-label={col.label} value={cur} onChange={(e) => onSave(e.target.value || null)} className={cn("h-7 max-w-full cursor-pointer appearance-none rounded-full border border-transparent px-2.5 text-xs font-medium outline-none transition-colors hover:border-line focus:border-brand", cur ? PILL[tone(cur)] : "bg-transparent text-fg-subtle")}>
        <option value="">—</option>{cur && !opts.includes(cur) && <option value={cur}>{cur}</option>}{opts.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  if (!edit || disabled) {
    return <button type="button" disabled={disabled} onClick={() => { setV(value == null ? "" : String(value)); setEdit(true); }} title={disabled ? show : "Click to edit"}
      className={cn("min-h-7 w-full rounded-md px-1.5 py-1 text-left text-small transition-colors", !disabled && "hover:bg-surface-2", col.type === "number" && "text-right tabular-nums", col.type === "date" && "tabular-nums", col.type === "longtext" ? "line-clamp-3 whitespace-pre-wrap" : "truncate")}>{show || <span className="text-fg-subtle">—</span>}</button>;
  }
  const common = { autoFocus: true, "aria-label": col.label, value: v, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV(e.target.value), onBlur: () => done(true) };
  return col.type === "longtext"
    ? <textarea {...common} rows={3} onKeyDown={(e) => { if (e.key === "Escape") done(false); if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); done(true); } }} className="w-full min-w-48 rounded-md border border-brand bg-surface px-1.5 py-1 text-small outline-none shadow-glow" />
    : <input {...common} type={col.type === "date" ? "date" : col.type === "number" ? "number" : "text"} onKeyDown={(e) => { if (e.key === "Escape") done(false); if (e.key === "Enter") done(true); }} className="h-7 w-full min-w-24 rounded-md border border-brand bg-surface px-1.5 text-small outline-none shadow-glow" />;
}

/* ------------------------------------------------------------------------------------------------ column designer */
function Designer({ sheet, onCancel, onSave }: { sheet: Sheet; onCancel: () => void; onSave: (title: string, cols: Col[]) => Promise<void> }) {
  const [title, setTitle] = useState(sheet.title);
  const [cols, setCols] = useState<Col[]>(sheet.columns.map((c) => ({ ...c })));
  const [busy, setBusy] = useState(false);
  const upd = (i: number, p: Partial<Col>) => setCols((cs) => cs.map((c, j) => (j === i ? { ...c, ...p } : c)));
  const move = (i: number, d: number) => setCols((cs) => { const n = [...cs]; const j = i + d; if (j < 0 || j >= n.length) return cs; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const field = "h-8 rounded-md border border-line bg-surface px-2 text-small outline-none focus:border-brand";
  return (
    <div className="mb-3 rounded-card border border-brand/40 bg-brand-soft/20 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2"><label className="text-small font-medium">Grid name</label><input value={title} onChange={(e) => setTitle(e.target.value)} className={cn(field, "w-64")} aria-label="Grid name" /></div>
      <ul className="space-y-1.5">
        {cols.map((c, i) => (
          <li key={c.key} className="flex flex-wrap items-center gap-2">
            <span className="flex"><button type="button" aria-label="Move up" onClick={() => move(i, -1)} className="grid size-7 place-items-center rounded text-fg-muted hover:bg-surface-2"><ArrowUp className="size-3.5" /></button><button type="button" aria-label="Move down" onClick={() => move(i, 1)} className="grid size-7 place-items-center rounded text-fg-muted hover:bg-surface-2"><ArrowDown className="size-3.5" /></button></span>
            <input value={c.label} aria-label="Column name" onChange={(e) => upd(i, { label: e.target.value })} className={cn(field, "w-52")} />
            <select value={c.type} aria-label="Column type" onChange={(e) => upd(i, { type: e.target.value as Col["type"] })} className={field}>{TYPES.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}</select>
            {c.type === "date" && <label className="flex items-center gap-1 text-caption text-fg-muted" title="When a line is ticked done, this column is filled with today's date"><input type="radio" name="done_date" checked={!!c.done_date} onChange={() => setCols((cs) => cs.map((x, j) => ({ ...x, done_date: j === i })))} className="accent-[var(--brand)]" />Filled on completion</label>}
            {c.type === "select" && <input aria-label="Choices, separated by commas" placeholder="Choices, separated by commas" value={(c.options ?? []).join(", ")} onChange={(e) => upd(i, { options: e.target.value.split(",").map((x) => x.trimStart()) })} className={cn(field, "min-w-64 flex-1")} />}
            <label className="flex items-center gap-1 text-caption text-fg-muted" title="Show this column in the grid"><input type="checkbox" checked={!c.hidden} onChange={(e) => upd(i, { hidden: !e.target.checked, ...(e.target.checked ? {} : { required: false }) })} className="size-4 accent-[var(--brand)]" />Show</label>
            <label className="flex items-center gap-1 text-caption text-fg-muted" title="A task line cannot be added without it"><input type="checkbox" checked={!!c.required} disabled={!!c.hidden} onChange={(e) => upd(i, { required: e.target.checked })} className="size-4 accent-[var(--brand)] disabled:opacity-40" />Mandatory</label>
            <button type="button" aria-label={`Remove ${c.label}`} onClick={() => setCols((cs) => cs.filter((_, j) => j !== i))} disabled={cols.length === 1} className="grid size-7 place-items-center rounded text-danger hover:bg-danger-soft disabled:opacity-30"><Trash2 className="size-4" /></button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <Button variant="secondary" size="sm" onClick={() => setCols((cs) => [...cs, { key: `c${Date.now().toString(36)}`, label: "New column", type: "text" }])}><Plus className="size-4" />Add column</Button>
        <span className="flex items-center gap-2"><span className="text-caption text-fg-muted">Removing a column deletes its values.</span><Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" loading={busy} onClick={async () => { setBusy(true); try { await onSave(title.trim() || "Details", cols.map((c) => ({ ...c, label: c.label.trim() || "Column", options: c.type === "select" ? (c.options ?? []).map((o) => o.trim()).filter(Boolean) : undefined }))); } finally { setBusy(false); } }}>Save columns</Button></span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ add a task line, with every column the view shows */
function AddTaskDialog({ cols, people, onClose, onAdd }: { cols: Col[]; people: Person[]; onClose: () => void; onAdd: (data: Record<string, Val>) => Promise<void> }) {
  const [v, setV] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const missing = cols.filter((c) => c.required && !(v[c.key] ?? "").trim());
  const field = "h-9 w-full rounded-ctl border border-line bg-surface px-2 text-small outline-none focus:border-brand";
  async function submit() {
    if (missing.length) { setErr(`Fill in: ${missing.map((c) => c.label).join(", ")}`); return; }
    setBusy(true); setErr(null);
    const data: Record<string, Val> = {};
    cols.forEach((c) => { const x = (v[c.key] ?? "").trim(); if (x) data[c.key] = c.type === "number" ? Number(x) : x; });
    try { await onAdd(data); } catch (e) { setErr(e instanceof Error ? e.message : "Could not add the task"); setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent title="Add task" description="A new line in this task's detailed view. Fields marked * are mandatory." className="max-h-[90vh] max-w-xl overflow-y-auto">
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3">
          {cols.map((c, i) => (
            <label key={c.key} className="block text-small font-medium">{c.label}{c.required && <span className="text-danger"> *</span>}
              {c.type === "longtext" ? <textarea autoFocus={i === 0} rows={3} value={v[c.key] ?? ""} onChange={(e) => setV({ ...v, [c.key]: e.target.value })} className="mt-1 w-full rounded-ctl border border-line bg-surface px-2 py-1.5 text-small outline-none focus:border-brand" />
                : c.type === "select" ? <select autoFocus={i === 0} value={v[c.key] ?? ""} onChange={(e) => setV({ ...v, [c.key]: e.target.value })} className={cn(field, "mt-1")}><option value="">—</option>{(c.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</select>
                : c.type === "person" ? <select autoFocus={i === 0} value={v[c.key] ?? ""} onChange={(e) => setV({ ...v, [c.key]: e.target.value })} className={cn(field, "mt-1")}><option value="">—</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                : <input autoFocus={i === 0} type={c.type === "date" ? "date" : c.type === "number" ? "number" : "text"} value={v[c.key] ?? ""} onChange={(e) => setV({ ...v, [c.key]: e.target.value })} className={cn(field, "mt-1")} />}
            </label>
          ))}
          {err && <p role="alert" className="text-small text-danger">{err}</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Add task</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------------------------ the detailed view of a task */
type Impact = { applied: boolean; proposed: boolean; finish: string | null; moved: { id: string; title: string }[] };
export function DetailsDialog({ projectId, task, canWrite, onClose, onChanged }: { projectId: string; task: { id: string; title: string; milestone?: string | null }; canWrite: boolean; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const toast = useToast();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [full, setFull] = useState(false);
  const [q, setQ] = useState("");
  const [design, setDesign] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dragRef = useRef<string | null>(null);
  const base = `/projects/${projectId}/work-items/${task.id}/details`;
  const { me } = useAuth();
  const [showHist, setShowHist] = useState(false); // the log of this grid: who changed which line, and when
  const mineRow = (r: DRow) => !!me && !!sheet && sheet.columns.some((c) => c.type === "person" && r.data[c.key] === me.id); // a line that names me: I can fill it in even without edit rights
  const rowBase = canWrite ? `${base}/rows` : `/projects/${projectId}/my-work/${task.id}/rows`;
  useEffect(() => { try { setFull(localStorage.getItem("wfx.details.full") === "1"); } catch { /* the size is only a convenience */ } }, []);
  const toggleFull = () => setFull((f) => { try { localStorage.setItem("wfx.details.full", f ? "0" : "1"); } catch { /* ignore */ } return !f; });
  const load = useCallback(async () => { try { setSheet(await api<Sheet>(base)); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not load the details"); } }, [base, toast]);
  useEffect(() => { void load(); }, [load]);

  const [people, setPeople] = useState<Person[]>([]);
  const vcols = useMemo(() => (sheet?.columns ?? []).filter((c) => !c.hidden), [sheet]); // columns a view has switched off stay in the data but out of sight
  const [adding, setAdding] = useState(false);
  const [views, setViews] = useState<View[]>([]);
  const [saveView, setSaveView] = useState(false);
  useEffect(() => { if (canWrite) api<{ items: View[] }>("/views?kind=detail").then((r) => setViews(r.items)).catch(() => {}); }, [canWrite]);
  async function applyView(id: string) {
    if (!id) return;
    try { setSheet(await api<Sheet>(`${base}/apply-view`, { method: "POST", body: { view_id: id } })); toast.success("View applied."); void onChanged(); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not apply the view"); }
  }
  async function addTask(data: Record<string, Val>) {
    const r = await api<DRow>(`${base}/rows`, { method: "POST", body: { data } });
    setSheet((s) => (s ? { ...s, exists: true, rows: [...s.rows, r] } : s)); setAdding(false); toast.success("Task added."); void onChanged();
  }
  useEffect(() => { api<{ items: { id: string; full_name: string }[] }>(`/projects/${projectId}/team`).then((r) => setPeople(r.items.map((m) => ({ id: m.id, name: m.full_name })))).catch(() => {}); }, [projectId]);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [moreFilters, setMoreFilters] = useState(false);
  // a filter for every column that holds a short list of repeated values (Module, Responsibility, Team, Priority ...); Module and Responsibility come first
  const filterCols = useMemo(() => {
    if (!sheet) return [] as { col: Col; values: string[] }[];
    const out = sheet.columns.filter((c) => c.type === "text" || c.type === "select" || c.type === "person").map((c) => {
      const set = new Set<string>();
      sheet.rows.forEach((r) => { const v = r.data[c.key]; if (v != null && String(v).trim() !== "") set.add(String(v)); });
      const nm = (v: string) => (c.type === "person" ? (people.find((p) => p.id === v)?.name ?? v) : v);
      return { col: c, values: [...set].sort((a, b) => nm(a).localeCompare(nm(b))) };
    }).filter((x) => x.values.length >= 2 && x.values.length <= 40);
    const rank = (c: Col) => (/module/i.test(c.label) ? 0 : /responsib/i.test(c.label) ? 1 : 2);
    return out.sort((a, b) => rank(a.col) - rank(b.col));
  }, [sheet, people]);
  const [hideDone, setHideDone] = useState(false);
  const active = Object.values(filters).filter(Boolean).length;
  const filtering = !!q.trim() || active > 0 || hideDone;
  const rows = useMemo(() => {
    if (!sheet) return [];
    const n = q.trim().toLowerCase();
    return sheet.rows.filter((r) => !(hideDone && r.data._done) && Object.entries(filters).every(([k, v]) => !v || String(r.data[k] ?? "") === v) && (!n || Object.values(r.data).some((v) => v != null && String(v).toLowerCase().includes(n))));
  }, [sheet, q, filters, hideDone]);

  function tellImpact(i: Impact | null | undefined) {
    if (!i) return;
    const fin = i.finish ? new Date(i.finish + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "";
    if (i.applied) toast.success(`The task now ends ${fin}.${i.moved.length ? ` ${i.moved.length} follow-on task${i.moved.length === 1 ? "" : "s"} moved: ${i.moved.slice(0, 3).map((m) => m.title).join(", ")}${i.moved.length > 3 ? "…" : ""}.` : ""}`);
    else toast.info("Sent to the project manager as a date change request. The task keeps its dates until it is approved.");
    void onChanged();
  }
  // Done and the actual date go together: ticking a line (or choosing a done status) fills today's date; typing the date marks it done; clearing either undoes the other.
  const flow = useMemo(() => {
    const cols = sheet?.columns ?? [];
    const status = cols.find((c) => c.type === "select" && /status/i.test(`${c.key} ${c.label}`)) ?? cols.find((c) => c.type === "select");
    // the date a tick fills: the column the grid names for it (Columns > "Filled on completion"), else the first date column whose name says it is the finishing date, whatever it is called
    const dates = cols.filter((c) => c.type === "date");
    const name = (c: Col) => `${c.key} ${c.label}`;
    const actual = dates.find((c) => c.done_date) ?? dates.find((c) => /actual/i.test(name(c))) ?? dates.find((c) => !/plan|target|due|expect|start|begin|raise|creat|report|log|open|schedul/i.test(name(c)) && /complet|clos|done|finish|deliver|resolv|go.?live|end|signed|approv|fixed|release|handover/i.test(name(c)));
    const doneOpt = status?.options?.find((o) => GOOD.test(o));
    const openOpt = status?.options?.find((o) => !GOOD.test(o) && !BAD.test(o) && !MID.test(o)) ?? status?.options?.find((o) => !GOOD.test(o));
    return { status, actual, doneOpt, openOpt };
  }, [sheet]);
  const isDone = (r: DRow) => !!r.data._done || (!!flow.status && GOOD.test(String(r.data[flow.status.key] ?? "")));
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  function linked(r: DRow, key: string, v: Val): Record<string, Val> {
    const out: Record<string, Val> = { [key]: v };
    const { status, actual, doneOpt, openOpt } = flow;
    if (key === "_done") { out._done_on = v ? today() : null; return out; }
    if (key === "_done_on") {
      out._done = v ? 1 : null;
      if (status) { const sd = GOOD.test(String(r.data[status.key] ?? "")); if (v && !sd && doneOpt) out[status.key] = doneOpt; else if (!v && sd && openOpt) out[status.key] = openOpt; }
      return out;
    }
    if (status && key === status.key) {
      const good = GOOD.test(String(v ?? ""));
      out._done = good ? 1 : null; out._done_on = good ? today() : null;
      if (actual) { if (good) { if (!r.data[actual.key]) out[actual.key] = today(); } else if (isDone(r)) out[actual.key] = null; }
    }
    if (actual && key === actual.key && status) {
      if (v && !isDone(r) && doneOpt) out[status.key] = doneOpt;
      else if (!v && isDone(r) && openOpt) out[status.key] = openOpt;
    }
    return out;
  }
  async function save(r: DRow, key: string, v: Val) {
    const data = linked(r, key, v);
    setSheet((s) => (s ? { ...s, rows: s.rows.map((x) => (x.id === r.id ? { ...x, data: { ...x.data, ...data } } : x)) } : s));
    try {
      const res = await api<{ impact: Impact | null }>(`${rowBase}/${r.id}`, { method: "PATCH", body: { data } });
      tellImpact(res?.impact);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save"); void load(); }
  }
  // every line has a tick, whatever the grid's columns: with a status column the tick sets Done / reopens it, otherwise it keeps its own done mark and date
  const tick = (r: DRow) => {
    const st = flow.status;
    if (st && flow.doneOpt) {
      void save(r, st.key, isDone(r) ? (flow.openOpt ?? null) : flow.doneOpt);
    } else void save(r, "_done", isDone(r) ? null : 1);
  };
  async function add(afterId?: string) {
    try {
      const r = await api<DRow>(`${base}/rows`, { method: "POST", body: { data: {}, ...(afterId ? { after_id: afterId } : {}) } });
      setSheet((s) => { if (!s) return s; const i = afterId ? s.rows.findIndex((x) => x.id === afterId) + 1 : s.rows.length; const n = [...s.rows]; n.splice(i, 0, r); return { ...s, exists: true, rows: n }; });
      setFresh(r.id); void onChanged();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not add the row"); }
  }
  async function remove(r: DRow) {
    setSheet((s) => (s ? { ...s, rows: s.rows.filter((x) => x.id !== r.id) } : s));
    try { await api(`${base}/rows/${r.id}`, { method: "DELETE" }); void onChanged(); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not delete"); void load(); }
  }
  function drop(target: string) {
    const from = dragRef.current; dragRef.current = null; setDrag(null); setOver(null);
    if (!from || from === target || !sheet) return;
    const ids = sheet.rows.map((r) => r.id); ids.splice(ids.indexOf(target), 0, ids.splice(ids.indexOf(from), 1)[0]);
    setSheet({ ...sheet, rows: ids.map((id) => sheet.rows.find((r) => r.id === id)!) });
    api(`${base}/rows/reorder`, { method: "POST", body: { ids } }).catch((e) => { toast.error(e instanceof Error ? e.message : "Could not reorder"); void load(); });
  }
  async function saveColumns(title: string, columns: Col[]) {
    try { setSheet(await api<Sheet>(base, { method: "PUT", body: { title, columns } })); setDesign(false); toast.success("Columns saved."); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save the columns"); }
  }
  function exportCsv() {
    if (!sheet) return;
    const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const body = [vcols.map((c) => esc(c.label)).join(","), ...sheet.rows.map((r) => vcols.map((c) => esc(r.data[c.key] == null ? "" : String(r.data[c.key]))).join(","))].join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + body], { type: "text/csv;charset=utf-8" })); a.download = `${task.title.replace(/[^\w.-]+/g, "_")}.csv`; a.click(); URL.revokeObjectURL(a.href);
  }

  // the first choice-list column becomes a progress strip (for example Approved / Not Approved)
  const split = useMemo(() => {
    const c = sheet?.columns.find((x) => x.type === "select");
    if (!sheet || !c) return null;
    const counts = new Map<string, number>();
    sheet.rows.forEach((r) => { const v = r.data[c.key]; if (v) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1); });
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    return total ? { label: c.label, total, parts: [...counts].map(([k, n]) => ({ k, n, t: tone(k) })) } : null;
  }, [sheet]);

  const customerView = me?.account_type === "customer";
  const dis = !canWrite;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title={task.title} description={task.milestone ? `Details · ${task.milestone}` : "Details"} className={cn("flex flex-col overflow-hidden p-5", full ? "left-0 top-0 h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 rounded-none" : "h-[88dvh] max-w-[min(96vw,80rem)]")}>
        <div className={cn("flex min-h-0 flex-col", full ? "h-[calc(100dvh-7.5rem)]" : "h-[calc(88dvh-7.5rem)]")}>
          <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2">
            <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search this grid…" aria-label="Search this grid" className="h-9 w-64 rounded-ctl border border-line bg-surface pl-8 pr-2 text-small outline-none focus:border-brand" /></div>
            <span className="text-small text-fg-muted">{sheet ? `${rows.length}${filtering ? ` of ${sheet.rows.length}` : ""} row${sheet.rows.length === 1 ? "" : "s"}` : ""}</span>
            {sheet && sheet.rows.length > 0 && (() => { const n = sheet.rows.filter((r) => r.data._done).length; return (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-0.5 text-small font-medium text-success" title="Lines ticked done">{n} of {sheet.rows.length} done</span>
                <label className="flex cursor-pointer items-center gap-1.5 text-small text-fg-muted"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} className="size-4 accent-[var(--brand)]" />Hide done</label>
              </>); })()}
            <span className="ml-auto flex items-center gap-1">
              {canWrite && <Button size="sm" onClick={() => setAdding(true)}><Plus className="size-4" />Add task</Button>}
              {canWrite && views.length > 0 && <select aria-label="Apply a view" value="" onChange={(e) => void applyView(e.target.value)} className="h-8 max-w-40 rounded-ctl border border-line bg-surface px-2 text-small text-fg outline-none focus:border-brand"><option value="">View…</option>{views.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>}
              {canWrite && <Button variant="secondary" size="sm" onClick={() => setDesign((d) => !d)}><Settings2 className="size-4" />Columns</Button>}
              {canWrite && sheet && <Button variant="secondary" size="sm" onClick={() => setSaveView(true)} title="Keep these columns as a view in the Views master">Save as view</Button>}
              {!customerView && <Button variant="secondary" size="sm" onClick={() => setShowHist((h) => !h)} aria-pressed={showHist}><History className="size-4" />{showHist ? "Back to the grid" : "History"}</Button>}
              <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!sheet?.rows.length}><Download className="size-4" />Export</Button>
              <button type="button" onClick={toggleFull} aria-label={full ? "Exit full screen" : "Full screen"} title={full ? "Exit full screen" : "Full screen"} className="grid size-8 place-items-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg">{full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}</button>
            </span>
          </div>
          {filterCols.length > 0 && (
            <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2" role="group" aria-label="Filters">
              {filterCols.slice(0, moreFilters ? undefined : 4).map(({ col, values }) => (
                <label key={col.key} className="flex items-center gap-1.5 text-small text-fg-muted">{col.label}
                  <select aria-label={`Filter by ${col.label}`} value={filters[col.key] ?? ""} onChange={(e) => setFilters((f) => ({ ...f, [col.key]: e.target.value }))}
                    className={cn("h-8 max-w-56 rounded-ctl border bg-surface px-2 text-small text-fg outline-none transition-colors focus:border-brand", filters[col.key] ? "border-brand bg-brand-soft" : "border-line")}>
                    <option value="">All</option>{values.map((v) => <option key={v} value={v}>{col.type === "person" ? (people.find((p) => p.id === v)?.name ?? v) : v}</option>)}
                  </select></label>
              ))}
              {filterCols.length > 4 && <button type="button" onClick={() => setMoreFilters((m) => !m)} className="rounded-md px-2 py-1 text-small text-brand-fg hover:bg-brand-soft">{moreFilters ? "Fewer filters" : `More filters (${filterCols.length - 4})`}</button>}
              {active > 0 && <button type="button" onClick={() => setFilters({})} className="rounded-md px-2 py-1 text-small text-fg-muted hover:bg-surface-2 hover:text-fg">Clear filters</button>}
            </div>
          )}
          {split && (
            <div className="mb-3 shrink-0 rounded-card border border-line bg-surface-2/40 p-3">
              <div className="mb-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-small">
                <span className="font-medium">{split.label}</span>
                {split.parts.map((p) => <span key={p.k} className="inline-flex items-center gap-1.5"><span className={cn("size-2.5 rounded-full", BAR[p.t])} />{p.k} <b className="tabular-nums">{p.n}</b></span>)}
              </div>
              <div className="flex h-2 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={split.parts.map((p) => `${p.k} ${p.n}`).join(", ")}>{split.parts.map((p) => <span key={p.k} className={cn("h-full transition-[width] duration-500", BAR[p.t])} style={{ width: `${(p.n / split.total) * 100}%` }} />)}</div>
            </div>
          )}
          {design && sheet && <Designer sheet={sheet} onCancel={() => setDesign(false)} onSave={saveColumns} />}
          {showHist && <div className="min-h-0 flex-1 overflow-auto"><LogPanel projectId={projectId} areas={["details"]} entityId={task.id} size={30} empty="Nothing has been changed in this grid yet." /></div>}
          <div className={cn("min-h-0 flex-1 overflow-auto rounded-card border border-line", showHist && "hidden")}>
            {!sheet ? <p className="p-6 text-small text-fg-muted">Loading…</p> : (
              <table data-colorder="off" className="w-full min-w-max border-separate border-spacing-0 text-small">
                <thead className="sticky top-0 z-[4] bg-surface-2 text-[11px] uppercase tracking-wider text-fg-muted shadow-[0_1px_0_var(--line)]">
                  <tr><th className="sticky left-0 z-[5] w-14 min-w-14 border-b border-r border-line bg-surface-2 py-3 pl-3 text-left font-semibold">#</th>
                    {vcols.map((c, ci) => <th key={c.key} className={cn("border-b border-r border-line/60 bg-surface-2 px-3 py-3 text-left font-semibold", WIDTH[c.type], ci === 0 && "sticky left-14 z-[5] shadow-[1px_0_0_var(--line)]", c.type === "number" && "text-right")}>{c.label}{c.required && <span className="text-danger" title="Mandatory"> *</span>}</th>)}
                    {!flow.actual && <th className={cn("border-b border-r border-line/60 bg-surface-2 px-3 py-3 text-left font-semibold", WIDTH.date)}>Actual date</th>}
                    <th className="w-10 border-b border-line bg-surface-2" /></tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.id} onDragOver={canWrite && !filtering ? (e) => { e.preventDefault(); setOver(r.id); } : undefined} onDrop={canWrite && !filtering ? (e) => { e.preventDefault(); drop(r.id); } : undefined}
                      className={cn("wfx-row group align-top transition-colors", i % 2 ? "bg-zebra" : "bg-surface", "hover:bg-brand-soft/40", over === r.id && drag !== r.id && "wfx-dragover", drag === r.id && "opacity-40")}>
                      <td className="sticky left-0 z-[2] border-b border-r border-line/60 bg-inherit py-2 pl-2 text-caption tabular-nums text-fg-subtle">
                        <span className="flex items-center gap-0.5">
                          {canWrite && !filtering ? <span draggable aria-label="Drag to reorder" title="Drag to reorder" onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; dragRef.current = r.id; setDrag(r.id); }} onDragEnd={() => { dragRef.current = null; setDrag(null); setOver(null); }} className="grid size-5 cursor-grab place-items-center rounded opacity-0 transition-opacity active:cursor-grabbing group-hover:opacity-100"><GripVertical className="size-4" aria-hidden="true" /></span> : <span className="size-5" />}
                          {(canWrite || mineRow(r)) && <button type="button" onClick={() => tick(r)} aria-pressed={isDone(r)} aria-label={isDone(r) ? `Mark line ${i + 1} as not done` : `Mark line ${i + 1} as done`} title={isDone(r) ? `Done${r.data._done_on ? ` on ${fmt(String(r.data._done_on))}` : ""}: click to reopen` : "Mark done and fill today's date"} className={cn("grid size-5 shrink-0 place-items-center rounded-full border transition-colors", isDone(r) ? "border-success bg-success text-white" : "border-line-strong text-transparent hover:border-success hover:text-success")}><Check className="size-3" aria-hidden="true" /></button>}
                          {i + 1}</span>
                      </td>
                      {vcols.map((c, ci) => <td key={c.key} className={cn("border-b border-r border-line/50 px-2 py-1.5", ci === 0 && "sticky left-14 z-[2] bg-inherit font-medium shadow-[1px_0_0_var(--line)]")}><Cell col={c} people={people} value={r.data[c.key]} disabled={dis && !(mineRow(r) && c.type !== "person")} autoFocus={fresh === r.id && c.key === sheet.columns[0].key} onSave={(v) => void save(r, c.key, v)} /></td>)}
                      {!flow.actual && <td className="border-b border-r border-line/50 px-2 py-1.5"><Cell col={DONE_COL} people={people} value={r.data._done_on} disabled={dis && !mineRow(r)} onSave={(v) => void save(r, "_done_on", v)} /></td>}
                      <td className="border-b border-line/60 pr-2 text-right">{canWrite && <button type="button" onClick={() => void remove(r)} aria-label="Delete this row" className="grid size-7 place-items-center rounded-md text-fg-muted opacity-0 transition-opacity hover:bg-danger-soft hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"><Trash2 className="size-4" /></button>}</td>
                    </tr>
                  ))}
                  {canWrite && (
                    <tr><td colSpan={vcols.length + 3} className="py-1 pl-3">
                      <button type="button" onClick={() => void add()} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-small text-fg-muted transition-colors hover:bg-brand-soft hover:text-brand-fg"><Plus className="size-3.5" aria-hidden="true" />Add row…</button>
                    </td></tr>
                  )}
                  {sheet.rows.length === 0 && !canWrite && <tr><td colSpan={vcols.length + 3} className="p-8 text-center text-fg-muted">Nothing here yet.</td></tr>}
                </tbody>
              </table>
            )}
          </div>
          {sheet && !sheet.exists && sheet.rows.length === 0 && canWrite && <p className="mt-2 flex items-center gap-1 text-caption text-fg-muted">This task has no detail grid yet. Add a row to start one, or use Columns to design it.</p>}
        </div>
        {adding && <AddTaskDialog cols={vcols} people={people} onClose={() => setAdding(false)} onAdd={addTask} />}
        {saveView && sheet && <ViewDialog draft={{ id: null, kind: "detail", name: "", description: "", is_default: false, columns: sheet.columns.map((c) => ({ key: c.key, label: c.label, type: c.type, options: c.options, visible: !c.hidden, required: !!c.required })) }} onClose={() => setSaveView(false)} onSaved={async (n, v) => { setSaveView(false); setViews((x) => [...x, v]); toast.success(`${n} saved in the Views master.`); }} />}
      </DialogContent>
    </Dialog>
  );
}
