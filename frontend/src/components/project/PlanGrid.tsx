"use client";

import { ArrowDownToLine, ArrowUpToLine, Check, ChevronRight, Copy, GitBranch, LayoutGrid, Link2, GripVertical, MoreHorizontal, Paperclip, Pencil, Plus, Trash2, UserPlus, X } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import MultiSelect, { type MOption } from "./MultiSelect";
import { AvatarGroup } from "@/components/ui/display";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Popover, PopoverContent, PopoverTrigger } from "@/components/ui/navigation";
import type { Row } from "@/lib/api";
import { cn } from "@/lib/cn";
import { md, type Status, type WorkItem } from "@/lib/plan";

export type Member = { id: string; full_name: string; designation?: string | null; level?: string | null; assignable: boolean; placed?: boolean };
export type Loc = { id: string; name: string };
const PARTIES = ["WFX", "Customer", "Partner"];

/** Everything a row needs from the screen that holds it, in one stable object, so a row only redraws when its own task changes. */
export type GridCtx = {
  cols: readonly string[]; projectId: string; products: Row[]; team: Member[]; locations: Loc[]; statuses: Status[]; canWrite: boolean; canRevise: boolean;
  patch: (id: string, body: Record<string, unknown>) => Promise<WorkItem | null>;
  create: (body: Record<string, unknown>) => Promise<WorkItem | null>;
  copy: (id: string) => void; remove: (w: WorkItem) => void;
  openTask: (id: string) => void; openDetails: (id: string) => void; copyLink: (id: string) => void; openAssign: (id: string) => void; openAttach: (id: string) => void;
  revise: (w: WorkItem) => void;
  required?: readonly string[]; // the columns the plan view makes mandatory for a new task
  extraCols?: readonly ExtraCol[]; // the columns this project added to its plan
};
export type ExtraCol = { key: string; label: string; type: "text" | "number" | "date" | "select"; options?: string[] };
export type Place = { depth: number; guides: boolean[]; last: boolean };
export type Dnd = { start: (id: string) => void; over: (id: string) => void; drop: (id: string) => void; end: () => void };

export const COLS = ["Product", "Owner", "Responsible", "Notification user", "Location", "Mode", "Planned", "Revised", "Actual", "Status", "Remarks", "Attachments", "Assigned", "Effort md", "Spent md", "Left md", "Forecast md"] as const;
const W: Record<string, string> = { Product: "", Owner: "", Responsible: "", "Notification user": "", Location: "", Mode: "", Planned: "", Revised: "", Actual: "", Status: "", Remarks: "", Attachments: "", Assigned: "", "Effort md": "", "Spent md": "", "Left md": "", "Forecast md": "" };
/** Exact column widths (px). The table is fixed-layout, so a header, a milestone summary and a task cell always line up, and every column fits without guessing. */
export const PX: Record<string, number> = { Product: 60, Owner: 76, Responsible: 120, "Notification user": 116, Location: 112, Mode: 60, Planned: 160, Revised: 124, Actual: 144, Status: 118, Remarks: 190, Attachments: 96, Assigned: 60, "Effort md": 96, "Spent md": 72, "Left md": 72, "Forecast md": 84 };
export const TASK_PX = 400;
export const tableMin = (cols: readonly string[], extra = 0) => TASK_PX + 44 + extra * 140 + cols.reduce((n, c) => n + (PX[c] ?? 100), 0);
/** 10 Apr 26: short enough for a date range to sit in one column. */
const short = (s: string | null): string => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" }) : "–");
const STEP = 22; // indent per level of the tree

/* ------------------------------------------------------------------------------------------------ small editable cells */
export function ExtraCell({ col, value, disabled, onSave }: { col: ExtraCol; value: string | number | undefined; disabled?: boolean; onSave: (v: string | null) => void }) {
  const v = value == null ? "" : String(value);
  const box = "h-7 w-full rounded-md border border-transparent bg-transparent px-1.5 text-xs outline-none transition-colors hover:border-line focus:border-brand focus:bg-surface disabled:hover:border-transparent";
  if (col.type === "select") return <select aria-label={col.label} disabled={disabled} value={v} onChange={(e) => onSave(e.target.value || null)} className={box}><option value="">–</option>{(col.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</select>;
  if (col.type === "date") return <input type="date" aria-label={col.label} disabled={disabled} value={v} onChange={(e) => onSave(e.target.value || null)} className={box} />;
  return <TextCell value={v} disabled={disabled} label={col.label} onSave={(x) => onSave(x.trim() || null)} className={col.type === "number" ? "tabular-nums" : undefined} />;
}

function TextCell({ value, disabled, label, onSave, className }: { value: string; disabled?: boolean; label: string; onSave: (v: string) => void | Promise<unknown>; className?: string }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(value);
  if (disabled || !edit) return <button type="button" disabled={disabled} title={disabled ? value : `${value} (click to rename)`} onClick={() => { setV(value); setEdit(true); }} className={cn("max-w-full truncate rounded-md px-1.5 py-0.5 text-left transition-colors", !disabled && "hover:bg-surface-2", className)}>{value}</button>;
  const done = (save: boolean) => { setEdit(false); if (save && v.trim() && v.trim() !== value) void onSave(v.trim()); };
  return <input autoFocus aria-label={label} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => done(true)} onKeyDown={(e) => { if (e.key === "Enter") done(true); if (e.key === "Escape") done(false); }} className="w-full min-w-0 rounded-md border border-brand bg-surface px-1.5 py-0.5 text-sm outline-none shadow-glow" />;
}

/** The Remarks column: the text, cut short; click to read it all and edit it. */
function RemarksCell({ value, disabled, label, onSave }: { value: string | null; disabled?: boolean; label: string; onSave: (v: string | null) => void | Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(value ?? "");
  const text = (value ?? "").trim();
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setV(value ?? ""); }}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`${label}: ${text || "none"}`} title={text || (disabled ? "" : "Add a remark")} className="block w-full truncate rounded-md px-1.5 py-0.5 text-left text-xs transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:shadow-glow">
          {text ? <span className="text-fg">{text.replace(/\s*\n\s*/g, " · ")}</span> : <span className="text-fg-subtle">{disabled ? "–" : "+ remark"}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-2">
        <textarea autoFocus rows={5} maxLength={4000} value={v} disabled={disabled} onChange={(e) => setV(e.target.value)} aria-label={label} className="w-full resize-y rounded-ctl border border-line-strong bg-surface px-2 py-1.5 text-small outline-none focus:border-brand" />
        {!disabled && <div className="mt-2 flex justify-end gap-2"><button type="button" onClick={() => setOpen(false)} className="rounded-ctl px-2.5 py-1 text-small text-fg-muted hover:bg-surface-2">Cancel</button><button type="button" onClick={() => { setOpen(false); if ((v.trim() || null) !== (text || null)) void onSave(v.trim() || null); }} className="rounded-ctl bg-brand px-2.5 py-1 text-small font-medium text-brand-on">Save</button></div>}
      </PopoverContent>
    </Popover>
  );
}

function SelectCell({ value, options, onChange, disabled, label, placeholder = "—" }: { value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; disabled?: boolean; label: string; placeholder?: string }) {
  const known = options.some((o) => o.value === value);
  const text = options.find((o) => o.value === value)?.label ?? value;
  if (disabled) return <span className="px-1 text-xs">{text || <span className="text-fg-subtle">{placeholder}</span>}</span>;
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-7 w-full cursor-pointer appearance-none rounded-md border border-transparent bg-transparent px-1 text-xs transition-colors hover:bg-surface-2 focus:border-brand focus:outline-none">
      <option value="">{placeholder}</option>
      {!known && value && <option value={value}>{text}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

function DateCell({ value, disabled, label, onSave }: { value: string | null; disabled?: boolean; label: string; onSave: (v: string | null) => void }) {
  const [edit, setEdit] = useState(false);
  if (disabled || !edit) return <button type="button" disabled={disabled} aria-label={`${label}: ${value ? short(value) : "not set"}`} onClick={() => setEdit(true)} className={cn("rounded-md px-1 py-0.5 text-xs tabular-nums transition-colors", !disabled && "hover:bg-surface-2")}>{value ? short(value) : <span className="text-fg-subtle">—</span>}</button>;
  return <input autoFocus type="date" aria-label={label} defaultValue={value ?? ""} onBlur={(e) => { setEdit(false); const v = e.target.value || null; if (v !== value) onSave(v); }} onKeyDown={(e) => { if (e.key === "Escape") setEdit(false); if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className="h-7 w-[7.4rem] rounded-md border border-brand bg-surface px-1 text-xs outline-none" />;
}

/** A man-days value edited in place: click, type, Enter or leave the cell to save; empty clears it. */
function NumCell({ value, disabled, label, placeholder, onSave }: { value: number | null | undefined; disabled?: boolean; label: string; placeholder?: string; onSave: (v: number | null) => void }) {
  const [edit, setEdit] = useState(false);
  if (disabled || !edit) return <button type="button" disabled={disabled} aria-label={`${label}: ${value ?? "not set"}`} onClick={() => setEdit(true)} className={cn("rounded-md px-1 py-0.5 text-xs tabular-nums transition-colors", !disabled && "hover:bg-surface-2")}>{value != null ? md(value) : <span className="text-fg-subtle">{placeholder ?? "—"}</span>}</button>;
  return <input autoFocus type="number" min={0} step={0.5} aria-label={label} defaultValue={value ?? ""} onBlur={(e) => { setEdit(false); const raw = e.target.value.trim(); const v = raw === "" ? null : Math.max(0, Number(raw)); if (v !== (value ?? null) && (v === null || Number.isFinite(v))) onSave(v); }} onKeyDown={(e) => { if (e.key === "Escape") setEdit(false); if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className="h-7 w-16 rounded-md border border-brand bg-surface px-1 text-xs outline-none" />;
}

const DateRange = ({ a, b }: { a: string | null; b: string | null }) => (a || b ? <span className="px-1 text-xs tabular-nums">{short(a)} → {short(b)}</span> : <span className="px-1 text-xs text-fg-subtle">—</span>);

/** The options every row offers, built once for the whole grid. */
export function useOptions(ctx: Pick<GridCtx, "products" | "team" | "locations" | "statuses">) {
  return useMemo(() => ({
    products: ctx.products.map((p) => ({ value: String(p.id), label: String(p.code) })),
    parties: PARTIES.map((x) => ({ value: x, label: x })),
    modes: [{ value: "onsite", label: "Onsite" }, { value: "online", label: "Online" }],
    statuses: ctx.statuses.map((s) => ({ value: s.code, label: s.label })),
    everyone: ctx.team.map((m): MOption => ({ value: m.id, label: m.full_name, hint: [m.designation, m.level].filter(Boolean).join(" · ") || undefined })),
    below: ctx.team.map((m): MOption => ({ value: m.id, label: m.full_name, hint: m.assignable ? [m.designation, m.level].filter(Boolean).join(" · ") || undefined : "not below you", disabled: !m.assignable })),
    places: ctx.locations.map((l): MOption => ({ value: l.id, label: l.name })),
  }), [ctx.products, ctx.team, ctx.locations, ctx.statuses]);
}

/* ------------------------------------------------------------------------------------------------ the tree lines */
export function SubGuides({ place }: { place: Place }) { return <Guides place={place} />; }
function Guides({ place }: { place: Place }) {
  if (place.depth === 0) return null;
  return (
    <>
      {place.guides.slice(0, place.depth - 1).map((on, i) => on && <span key={i} aria-hidden="true" className="absolute inset-y-0 w-px bg-line-strong/70" style={{ left: 22 + i * STEP }} />)}
      <span aria-hidden="true" className="absolute top-0 w-px bg-line-strong/70" style={{ left: 22 + (place.depth - 1) * STEP, height: place.last ? "50%" : "100%" }} />
      <span aria-hidden="true" className="absolute top-1/2 h-px bg-line-strong/70" style={{ left: 22 + (place.depth - 1) * STEP, width: STEP - 6 }} />
    </>
  );
}

/* ------------------------------------------------------------------------------------------------ the row menu (also opens on right-click) */
export function RowMenu({ w, ctx, open, setOpen }: { w: WorkItem; ctx: GridCtx; open: boolean; setOpen: (id: string | null) => void }) {
  const w2 = ctx.canWrite;
  return (
    <DropdownMenu open={open} onOpenChange={(o) => setOpen(o ? w.id : null)} modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Actions for ${w.title}`} className={cn("grid size-7 place-items-center rounded-md text-fg-muted transition-[opacity,background-color] hover:bg-surface-2 hover:text-fg focus-visible:opacity-100 focus-visible:shadow-glow", open ? "opacity-100 bg-surface-2" : "opacity-0 group-hover:opacity-100")}><MoreHorizontal className="size-4" aria-hidden="true" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel className="max-w-56 truncate normal-case tracking-normal">{w.title}</DropdownMenuLabel>
        {w2 && <DropdownMenuItem onSelect={() => ctx.copy(w.id)}><Copy className="size-4" />Duplicate</DropdownMenuItem>}
        {w2 && <DropdownMenuItem onSelect={() => ctx.openAssign(w.id)}><UserPlus className="size-4" />Assign task</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => ctx.copyLink(w.id)}><Link2 className="size-4" />Copy link</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => ctx.openAttach(w.id)}><Paperclip className="size-4" />Attachments{w.attachment_count ? <span className="ml-auto text-caption text-fg-muted">{w.attachment_count}</span> : null}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => ctx.openDetails(w.id)}><LayoutGrid className="size-4" />Details{w.detail_rows ? <span className="ml-auto text-caption text-fg-muted">{w.detail_rows}</span> : null}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => ctx.openTask(w.id)}><ChevronRight className="size-4" />Edit in form</DropdownMenuItem>
        {w2 && <><DropdownMenuSeparator /><DropdownMenuItem destructive onSelect={() => ctx.remove(w)}><Trash2 className="size-4" />Delete</DropdownMenuItem></>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ------------------------------------------------------------------------------------------------ a task row */
export const TaskRow = memo(TaskRowImpl, (a, b) => a.w === b.w && a.ctx === b.ctx && a.opt === b.opt && a.subCount === b.subCount && a.collapsed === b.collapsed && a.sel === b.sel && a.anySel === b.anySel && a.onSelect === b.onSelect && a.menuOpen === b.menuOpen && a.isOver === b.isOver && a.flash === b.flash && a.dnd === b.dnd && a.setMenu === b.setMenu && a.onToggle === b.onToggle && a.place.depth === b.place.depth && a.place.last === b.place.last && a.place.guides.join() === b.place.guides.join());
function TaskRowImpl({ w, place, ctx, opt, subCount, collapsed, onToggle, menuOpen, setMenu, dnd, isOver, flash, sel, anySel, onSelect }: {
  w: WorkItem; place: Place; ctx: GridCtx; opt: ReturnType<typeof useOptions>; subCount: number; collapsed?: boolean; onToggle?: (id: string) => void;
  menuOpen: boolean; setMenu: (id: string | null) => void; dnd?: Dnd; isOver?: boolean; flash?: boolean; sel?: boolean; anySel?: boolean; onSelect?: (id: string) => void;
}) {
  const edit = ctx.canWrite;
  const doneCode = ctx.statuses.find((s) => s.category === "done")?.code;
  const todoCode = ctx.statuses.find((s) => s.category === "not_started")?.code;
  const statusCode = ctx.statuses.find((s) => s.label === w.status_raw)?.code ?? "";
  const toggleDone = () => { const code = w.is_closed ? todoCode : doneCode; if (code) void ctx.patch(w.id, { status: code }); };
  const patch = (body: Record<string, unknown>) => void ctx.patch(w.id, body);
  const ids = (xs?: { id: string }[]) => (xs ?? []).map((x) => x.id);
  const people = (w.assignees ?? []).map((a) => ({ name: a.full_name }));

  const cells: Record<string, React.ReactNode> = {
  Product: <td key="Product" className={W.Product}><SelectCell label="Product" value={w.product_id ?? ""} options={opt.products} disabled={!edit} placeholder="All" onChange={(v) => patch({ product_id: v || null })} /></td>,
  Owner: <td key="Owner" className={W.Owner}><SelectCell label="Owner" value={w.responsible_party ?? ""} options={opt.parties} disabled={!edit} onChange={(v) => patch({ responsible_party: v || null })} /></td>,
  Responsible: <td key="Responsible" className={W.Responsible}><MultiSelect label="Responsible" options={opt.below} value={ids(w.responsible_users)} disabled={!edit} onCommit={(v) => ctx.patch(w.id, { responsible_user_ids: v })} /></td>,
  "Notification user": <td key="Notification user" className={W["Notification user"]}><MultiSelect label="Notification user" options={opt.everyone} value={ids(w.notification_users)} disabled={!edit} onCommit={(v) => ctx.patch(w.id, { notification_user_ids: v })} /></td>,
  Location: <td key="Location" className={W.Location}><MultiSelect label="Location" options={opt.places} value={ids(w.locations)} disabled={!edit} onCommit={(v) => ctx.patch(w.id, { location_ids: v })} /></td>,
  Mode: <td key="Mode" className={W.Mode}><SelectCell label="Mode" value={w.delivery_mode ?? ""} options={opt.modes} disabled={!edit} onChange={(v) => patch({ delivery_mode: v || null })} /></td>,
  Planned: <td key="Planned" className={cn(W.Planned, "whitespace-nowrap")}><DateRange a={w.planned_start} b={w.planned_finish} /></td>,
  Revised: <td key="Revised" className={cn(W.Revised, "whitespace-nowrap")}>
        <button type="button" disabled={!ctx.canRevise} onClick={() => ctx.revise(w)} title={ctx.canRevise ? "Revise the dates (the original is kept, a reason is needed)" : "Only the project manager revises dates"} className={cn("rounded-md px-1 py-0.5 text-xs transition-colors", ctx.canRevise && "hover:bg-surface-2")}>
          {w.revised_start || w.revised_finish ? <span className="font-medium text-brand-fg"><DateRange a={w.revised_start ?? w.planned_start} b={w.revised_finish ?? w.planned_finish} /></span> : <span className="px-1 text-fg-subtle">{ctx.canRevise ? "✎ revise" : "—"}</span>}
        </button>
      </td>,
  Actual: <td key="Actual" className={cn(W.Actual, "whitespace-nowrap")}><div className="flex items-center gap-0.5"><DateCell label="Actual start" value={w.actual_start} disabled={!edit} onSave={(v) => patch({ actual_start: v })} /><span className="text-fg-subtle">→</span><DateCell label="Actual finish" value={w.actual_finish} disabled={!edit} onSave={(v) => patch({ actual_finish: v })} /></div></td>,
  Status: <td key="Status" className={W.Status}><span className="flex items-center gap-1.5"><span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", w.is_closed ? "bg-success" : w.is_overdue ? "bg-danger" : w.status_category === "in_progress" ? "bg-brand" : w.status_category === "blocked" ? "bg-warning" : "bg-line-strong")} /><SelectCell label="Status" value={statusCode} options={opt.statuses} disabled={!edit || opt.statuses.length === 0} placeholder={w.status_raw ?? "—"} onChange={(v) => v && patch({ status: v })} /></span></td>,
  Remarks: <td key="Remarks" className={W.Remarks}><RemarksCell label={`Remarks of ${w.title}`} value={w.remarks} disabled={!edit} onSave={(v) => ctx.patch(w.id, { remarks: v })} /></td>,
  Attachments: <td key="Attachments" className={W.Attachments}><button type="button" onClick={() => ctx.openAttach(w.id)} title={w.attachment_count ? `${w.attachment_count} file${w.attachment_count === 1 ? "" : "s"}: open, view or download` : edit ? "Attach a file" : "No files"} aria-label={`${w.attachment_count ?? 0} attachments of ${w.title}`} className={cn("inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:shadow-glow", w.attachment_count ? "font-medium text-primary" : "text-fg-subtle")}><Paperclip className="size-3.5" aria-hidden="true" />{w.attachment_count ? w.attachment_count : edit ? "+" : "–"}</button></td>,
  "Effort md": <td key="Effort md" className={cn(W["Effort md"], "whitespace-nowrap")}>{w.kind === "milestone" ? <span className="px-1 text-xs text-fg-subtle">—</span> : <span className="flex items-center gap-0.5">
        <button type="button" disabled={!edit} onClick={() => patch({ effort_counts: w.effort?.counts ? 0 : 1 })} title={w.effort?.counts ? "Counts for effort. Click to leave it out (for example, work done by the customer)." : "Left out of effort. Click to count it."} aria-label={w.effort?.counts ? "Counts for effort" : "Left out of effort"} aria-pressed={!!w.effort?.counts} className={cn("grid size-5 shrink-0 place-items-center rounded text-[10px] font-semibold transition-colors", w.effort?.counts ? "bg-brand-soft text-brand-fg" : "bg-surface-3 text-fg-subtle line-through", edit && "hover:ring-1 hover:ring-brand")}>md</button>
        {w.effort?.counts ? <NumCell label={`Planned effort of ${w.title}, man-days`} value={w.effort_planned_md} disabled={!edit} placeholder={edit ? "+ est." : "—"} onSave={(v) => patch({ effort_planned_md: v })} /> : <span className="px-1 text-xs text-fg-subtle">off</span>}</span>}</td>,
  "Spent md": <td key="Spent md" className={W["Spent md"]}>{w.effort?.counts ? <button type="button" onClick={() => ctx.openTask(w.id)} title="Time logged on this task. Open the task to log time." className="rounded-md px-1 py-0.5 text-xs tabular-nums transition-colors hover:bg-surface-2">{w.effort.actual_md ? md(w.effort.actual_md) : <span className="text-fg-subtle">0</span>}</button> : <span className="px-1 text-xs text-fg-subtle">—</span>}</td>,
  "Left md": <td key="Left md" className={W["Left md"]}>{w.effort?.counts && !w.is_closed ? <NumCell label={`Effort left on ${w.title}, man-days`} value={w.effort_remaining_md ?? null} disabled={!edit} placeholder={md(w.effort.remaining_md)} onSave={(v) => patch({ effort_remaining_md: v })} /> : <span className="px-1 text-xs text-fg-subtle">{w.effort?.counts ? "0" : "—"}</span>}</td>,
  "Forecast md": <td key="Forecast md" className={W["Forecast md"]}>{w.effort?.counts && w.effort.has_estimate ? <span title="Spent + left" className={cn("px-1 text-xs font-medium tabular-nums", w.effort.forecast_md > w.effort.planned_md * 1.15 ? "text-danger" : w.effort.forecast_md > w.effort.planned_md * 1.05 ? "text-warning" : "text-fg")}>{md(w.effort.forecast_md)}</span> : <span className="px-1 text-xs text-fg-subtle">—</span>}</td>,
  Assigned: <td key="Assigned" className={W.Assigned}><button type="button" onClick={() => ctx.openAssign(w.id)} aria-label="Who is assigned" title={people.map((p) => p.name).join(", ") || "Assign"} className="flex h-7 items-center rounded-md px-1 transition-colors hover:bg-surface-2">{people.length ? <AvatarGroup people={people} max={3} size="sm" /> : <span className="text-xs text-fg-subtle">—</span>}</button></td>,
  };

  return (
    <tr className={cn("group border-b border-line/60 transition-colors hover:bg-surface-2/50", flash && "wfx-flash", isOver && "wfx-dragover")}
      onContextMenu={(e) => { e.preventDefault(); setMenu(w.id); }} onDragOver={dnd ? (e) => { e.preventDefault(); dnd.over(w.id); } : undefined} onDrop={dnd ? (e) => { e.preventDefault(); dnd.drop(w.id); } : undefined}>
      <td className="sticky left-0 z-[1] h-11 w-[400px] min-w-[400px] max-w-[400px] overflow-hidden bg-surface pr-2 group-hover:bg-surface-2">
        <Guides place={place} />
        <div className="flex h-full items-center gap-1.5" style={{ paddingLeft: 8 + place.depth * STEP }}>
          {edit && onSelect ? <input type="checkbox" aria-label={`Select ${w.title}`} checked={!!sel} onChange={() => onSelect(w.id)} className={cn("size-4 shrink-0 cursor-pointer accent-[var(--brand)] transition-opacity", sel || anySel ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100")} /> : null}
          {dnd && edit ? <span draggable aria-label="Drag to reorder" title="Drag to reorder" onDragStart={(e) => { const tr = (e.currentTarget as HTMLElement).closest("tr"); if (tr) e.dataTransfer.setDragImage(tr, 24, 16); e.dataTransfer.effectAllowed = "move"; dnd.start(w.id); }} onDragEnd={dnd.end} className="grid size-5 shrink-0 cursor-grab place-items-center rounded text-fg-subtle opacity-0 transition-opacity active:cursor-grabbing group-hover:opacity-100"><GripVertical className="size-4" aria-hidden="true" /></span> : <span className="size-5 shrink-0" />}
          <button type="button" disabled={!edit} aria-label={w.is_closed ? "Mark as not started" : "Mark as done"} aria-pressed={w.is_closed} onClick={toggleDone} className={cn("grid size-5 shrink-0 place-items-center rounded-full border transition-colors", w.is_closed ? "wfx-check border-success bg-success text-white" : "border-line-strong text-transparent hover:border-success hover:text-success/60", !edit && "cursor-default")} key={String(w.is_closed)}><Check className="size-3.5" aria-hidden="true" /></button>
          <span className={cn("min-w-0 flex-1 truncate text-sm", w.is_closed && "text-fg-muted line-through decoration-fg-subtle/60", w.kind === "milestone" && "font-semibold")}>
            {w.kind === "milestone" && "◆ "}<TextCell value={w.title} disabled={!edit} label={`Task name of ${w.title}`} onSave={(v) => ctx.patch(w.id, { title: v })} />
          </span>
          {!!w.attachment_count && <button type="button" onClick={() => ctx.openAttach(w.id)} title={`${w.attachment_count} attachment${w.attachment_count === 1 ? "" : "s"}`} aria-label={`View ${w.attachment_count} attachments`} className="flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-semibold text-fg-muted transition-colors hover:bg-surface-2">{w.attachment_count}<Paperclip className="size-3.5" aria-hidden="true" /></button>}
          {w.is_overdue && <span className="shrink-0 rounded-full bg-danger-soft px-1.5 text-[10px] font-semibold text-danger">{w.days_late}d late</span>}
          <button type="button" onClick={() => ctx.openDetails(w.id)} title={w.detail_rows ? `Details (${w.detail_rows} rows)` : "Open the detailed view of this task"} className={cn("flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs transition-[opacity,background-color,color] hover:bg-brand-soft hover:text-brand-fg focus-visible:opacity-100", w.detail_rows ? "text-brand-fg" : "text-fg-muted opacity-0 group-hover:opacity-100")}><LayoutGrid className="size-3.5" aria-hidden="true" /><span className="sr-only">Details</span>{w.detail_rows ? <span className="tabular-nums">{w.detail_rows}</span> : null}</button>
        </div>
      </td>
      {ctx.cols.map((k) => cells[k])}
      {(ctx.extraCols ?? []).map((c) => <td key={c.key} className="w-[140px] px-1 text-xs text-fg-subtle">after saving</td>)}
      {(ctx.extraCols ?? []).map((c) => <td key={c.key} className="w-[140px] px-1"><ExtraCell col={c} value={w.extra?.[c.key]} disabled={!edit} onSave={(v) => void ctx.patch(w.id, { extra: { [c.key]: v } })} /></td>)}
      <td className="sticky right-0 z-[1] w-10 bg-surface pr-2 text-right group-hover:bg-surface-2"><RowMenu w={w} ctx={ctx} open={menuOpen} setOpen={setMenu} /></td>
    </tr>
  );
}

/* ------------------------------------------------------------------------------------------------ the row you type a new task into */
export function DraftRow({ ctx, opt, phaseId, parentId, afterId, place, onSaved, onCancel, keepAdding }: {
  ctx: GridCtx; opt: ReturnType<typeof useOptions>; phaseId: string | null; parentId?: string | null; afterId?: string | null; place: Place; onSaved: (w: WorkItem) => void; onCancel: () => void; keepAdding?: boolean;
}) {
  const [v, setV] = useState({ title: "", product_id: "", party: "", mode: "", start: "", end: "", status: ctx.statuses.find((s) => s.category === "not_started")?.code ?? "not_started" });
  const [resp, setResp] = useState<string[]>([]);
  const [watch, setWatch] = useState<string[]>([]);
  const [locs, setLocs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof v) => (x: string) => setV((s) => ({ ...s, [k]: x }));

  const [again, setAgain] = useState(false); // Enter pressed while the last line was still saving: save the next one right after
  useEffect(() => { if (again && !busy) { setAgain(false); void save(); } }, [again, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  async function save() {
    if (busy) { setAgain(true); return; }
    if (!v.title.trim()) { setErr("Write a task name"); titleRef.current?.focus(); return; }
    if (v.start && v.end && v.end < v.start) { setErr("The end date is before the start date"); return; }
    const need = (ctx.required ?? []).filter((k) => ctx.cols.includes(k) && ({ Product: !v.product_id, Owner: !v.party, Responsible: !resp.length, "Notification user": !watch.length, Location: !locs.length, Mode: !v.mode, Planned: !v.start || !v.end } as Record<string, boolean>)[k]);
    if (need.length) { setErr(`Fill in: ${need.join(", ")}`); return; }
    setBusy(true); setErr(null);
    const body: Record<string, unknown> = { title: v.title.trim(), kind: "task", status: v.status, ...(phaseId ? { phase_id: phaseId } : {}), ...(parentId ? { parent_id: parentId } : {}), ...(afterId ? { after_id: afterId } : {}) };
    if (v.product_id) body.product_id = v.product_id;
    if (v.party) body.responsible_party = v.party;
    if (v.mode) body.delivery_mode = v.mode;
    if (v.start) body.planned_start = v.start;
    if (v.end) body.planned_finish = v.end;
    if (resp.length) body.responsible_user_ids = resp;
    if (watch.length) body.notification_user_ids = watch;
    if (locs.length) body.location_ids = locs;
    const typed = v.title;
    if (keepAdding) setV((s) => ({ ...s, title: "" })); // ready for the next line at once; put it back if saving fails
    try {
      const w = await ctx.create(body);
      if (w) { onSaved(w); if (keepAdding) { setResp([]); setWatch([]); setLocs([]); titleRef.current?.focus(); } }
      else if (keepAdding) setV((s) => ({ ...s, title: s.title || typed }));
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  /** Several lines pasted from Excel become several tasks: first column the name, then an optional start and finish date. */
  async function pasteRows(text: string) {
    const toIso = (x?: string): string | null => {
      const t = (x ?? "").trim();
      let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
      if (m) return `${m[1]}-${m[2]}-${m[3]}`;
      m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
      return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
    };
    const lines = text.split(/\r?\n/).map((l) => l.split("\t")).filter((c) => (c[0] ?? "").trim());
    if (!lines.length || busy) return;
    setBusy(true); setErr(null);
    let after = afterId ?? null, last: WorkItem | null = null;
    try {
      for (const c of lines.slice(0, 200)) {
        const start = toIso(c[1]), end = toIso(c[2]);
        const w = await ctx.create({ title: c[0].trim().slice(0, 300), kind: "task", status: v.status, ...(phaseId ? { phase_id: phaseId } : {}), ...(parentId ? { parent_id: parentId } : {}), ...(after ? { after_id: after } : {}), ...(start ? { planned_start: start } : {}), ...(end ? { planned_finish: end } : {}) });
        if (!w) break;
        after = w.id; last = w;
      }
      if (last) { onSaved(last); setV((s) => ({ ...s, title: "" })); titleRef.current?.focus(); }
    } finally { setBusy(false); }
  }
  const field = "h-7 w-full rounded-md border border-line bg-surface px-1 text-xs outline-none focus:border-brand";
  const cells: Record<string, React.ReactNode> = {
  Product: <td key="Product" className={W.Product}><SelectCell label="Product" value={v.product_id} options={opt.products} placeholder="All" onChange={set("product_id")} /></td>,
  Owner: <td key="Owner" className={W.Owner}><SelectCell label="Owner" value={v.party} options={opt.parties} onChange={set("party")} /></td>,
  Responsible: <td key="Responsible" className={W.Responsible}><MultiSelect label="Responsible" options={opt.below} value={resp} onCommit={setResp} /></td>,
  "Notification user": <td key="Notification user" className={W["Notification user"]}><MultiSelect label="Notification user" options={opt.everyone} value={watch} onCommit={setWatch} /></td>,
  Location: <td key="Location" className={W.Location}><MultiSelect label="Location" options={opt.places} value={locs} onCommit={setLocs} /></td>,
  Mode: <td key="Mode" className={W.Mode}><SelectCell label="Mode" value={v.mode} options={opt.modes} onChange={set("mode")} /></td>,
  Planned: <td key="Planned" className={W.Planned}><div className="flex items-center gap-0.5"><input type="date" aria-label="Planned start" value={v.start} onChange={(e) => set("start")(e.target.value)} className={cn(field, "w-[4.6rem] px-0.5 text-[10px]")} /><span className="text-fg-subtle">→</span><input type="date" aria-label="Planned end" value={v.end} min={v.start || undefined} onChange={(e) => set("end")(e.target.value)} className={cn(field, "w-[4.6rem] px-0.5 text-[10px]")} /></div></td>,
  Revised: <td key="Revised" className={cn(W.Revised, "px-1 text-xs text-fg-subtle")}>after saving</td>,
  Actual: <td key="Actual" className={cn(W.Actual, "px-1 text-xs text-fg-subtle")}>after saving</td>,
  Status: <td key="Status" className={W.Status}><SelectCell label="Status" value={v.status} options={opt.statuses} onChange={set("status")} /></td>,
  Remarks: <td key="Remarks" className={cn(W.Remarks, "px-1 text-xs text-fg-subtle")}>after saving</td>,
  Attachments: <td key="Attachments" className={cn(W.Attachments, "px-1 text-xs text-fg-subtle")}>after saving</td>,
  Assigned: <td key="Assigned" className={W.Assigned} />,
  "Effort md": <td key="Effort md" className={cn(W["Effort md"], "px-1 text-xs text-fg-subtle")}>after saving</td>,
  "Spent md": <td key="Spent md" className={W["Spent md"]} />,
  "Left md": <td key="Left md" className={W["Left md"]} />,
  "Forecast md": <td key="Forecast md" className={W["Forecast md"]} />,
  };
  return (
    <tr className="wfx-draft border-b border-brand/40 bg-brand-soft/30">
      <td className="sticky left-0 z-[1] h-12 w-[400px] min-w-[400px] max-w-[400px] overflow-hidden bg-brand-soft/60 pr-2">
        <Guides place={place} />
        <div className="flex h-full items-center gap-1.5" style={{ paddingLeft: 8 + place.depth * STEP + 26 }}>
          <span className="grid size-5 shrink-0 place-items-center rounded-full border border-line-strong" aria-hidden="true" />
          <input ref={titleRef} autoFocus aria-label="Write a task name" value={v.title} placeholder={parentId ? "Write a sub-task name" : "Write a task name"} onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/\n/.test(t.replace(/\s+$/, ""))) { e.preventDefault(); void pasteRows(t); } }} onChange={(e) => { setV((s) => ({ ...s, title: e.target.value })); setErr(null); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } if (e.key === "Escape") onCancel(); }} className="h-8 min-w-0 flex-1 rounded-md border border-brand bg-surface px-2 text-sm outline-none shadow-glow" />
        </div>
        {err && <p role="alert" className="absolute -bottom-0.5 left-12 z-10 rounded bg-danger-soft px-1.5 text-[11px] text-danger">{err}</p>}
      </td>
      {ctx.cols.map((k) => cells[k])}
      <td className="w-24 pr-2"><div className="flex justify-end gap-1">
        <button type="button" disabled={busy} onClick={() => void save()} aria-label="Save the task" title="Save (Enter)" className="grid size-7 place-items-center rounded-md bg-brand text-brand-on transition-[filter] hover:brightness-110 disabled:opacity-50"><Check className="size-4" aria-hidden="true" /></button>
        <button type="button" onClick={onCancel} aria-label="Cancel" title="Cancel (Esc)" className="grid size-7 place-items-center rounded-md text-fg-muted transition-colors hover:bg-surface-2"><X className="size-4" aria-hidden="true" /></button>
      </div></td>
    </tr>
  );
}

export function GridHead({ cols, onMove, onReset, custom, required = [], extra = [], onRemoveExtra, labels = {} }: { labels?: Record<string, string>; cols: readonly string[]; required?: readonly string[]; extra?: readonly ExtraCol[]; onRemoveExtra?: (c: ExtraCol) => void; onMove?: (from: string, to: string) => void; onReset?: () => void; custom?: boolean }) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  return (
    <thead className="sticky top-0 z-[4] bg-surface-2 text-[11px] uppercase tracking-wider text-fg-muted shadow-[0_1px_0_var(--line)]">
      <tr><th style={{ width: TASK_PX }} className="sticky left-0 z-[5] bg-surface-2 py-3 pl-3 text-left font-semibold">Task</th>
        {cols.map((c) => (
          <th key={c} draggable={!!onMove} title={onMove ? "Drag to move this column" : undefined} onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; setDrag(c); }} onDragEnd={() => { setDrag(null); setOver(null); }}
            onDragOver={onMove ? (e) => { e.preventDefault(); setOver(c); } : undefined} onDrop={onMove ? (e) => { e.preventDefault(); if (drag && drag !== c) onMove(drag, c); setDrag(null); setOver(null); } : undefined}
            style={{ width: PX[c] }} className={cn("px-1 text-left font-medium transition-colors", W[c], onMove && "cursor-grab select-none hover:text-fg", drag === c && "opacity-40", over === c && drag !== c && "shadow-[inset_2px_0_0_var(--brand)]")}>{labels[c] || c}{required.includes(c) && <span className="text-danger" title="Mandatory when a task is added"> *</span>}</th>
        ))}
        {extra.map((c) => <th key={c.key} style={{ width: 140 }} className="group/x px-1 text-left font-medium" title={`Added to this plan · ${c.type}`}><span className="inline-flex items-center gap-1">{c.label}{onRemoveExtra && <button type="button" onClick={() => onRemoveExtra(c)} aria-label={`Remove the column ${c.label}`} className="rounded px-1 text-fg-subtle opacity-0 transition-opacity hover:text-danger group-hover/x:opacity-100 focus-visible:opacity-100">×</button>}</span></th>)}
        <th style={{ width: 44 }} className="sticky right-0 z-[3] bg-surface-2 text-right font-normal normal-case">{custom && onReset && <button type="button" onClick={onReset} title="Back to the standard column order" className="px-1 text-caption text-fg-muted hover:text-fg">reset</button>}</th></tr>
    </thead>
  );
}

/* ------------------------------------------------------------------------------------------------ rows in tree order */
export type Flat = { w: WorkItem; place: Place; subCount: number; add?: boolean }; // add: the line that adds a sub-task under w

/** Orders one group's tasks as a tree: each task, then its sub-tasks, with the facts the connector lines need. Collapsed tasks hide their sub-tasks. */
export function flatten(items: WorkItem[], counts: Map<string, number>, collapsed: Set<string>, addLine = false): Flat[] {
  const ids = new Set(items.map((w) => w.id));
  const kids = new Map<string, WorkItem[]>();
  const roots: WorkItem[] = [];
  items.forEach((w) => { if (w.parent_id && ids.has(w.parent_id) && w.parent_id !== w.id) kids.set(w.parent_id, [...(kids.get(w.parent_id) ?? []), w]); else roots.push(w); });
  const out: Flat[] = [];
  const seen = new Set<string>();
  const hide = (id: string) => (kids.get(id) ?? []).forEach((k) => { if (!seen.has(k.id)) { seen.add(k.id); hide(k.id); } }); // folded sub-tasks stay out of the list
  const walk = (w: WorkItem, depth: number, guides: boolean[], last: boolean) => {
    if (seen.has(w.id)) return;
    seen.add(w.id);
    out.push({ w, place: { depth, guides, last }, subCount: counts.get(w.id) ?? 0 });
    if (collapsed.has(w.id)) { hide(w.id); return; }
    const c = kids.get(w.id) ?? [];
    const g = depth >= 1 ? [...guides, !last] : [];
    c.forEach((k, i) => walk(k, depth + 1, g, i === c.length - 1 && !addLine));
    if (addLine) out.push({ w, place: { depth: depth + 1, guides: g, last: true }, subCount: 0, add: true });
  };
  roots.forEach((r, i) => walk(r, 0, [], i === roots.length - 1));
  items.forEach((w) => walk(w, 0, [], true)); // anything left over (a parent loop in old data) still shows
  return out;
}


/* ------------------------------------------------------------------------------------------------ milestones (the group rows) */
export type MStat = { n: number; done: number; late: number; owner: string; ps: string | null; pf: string | null; rs: string | null; rf: string | null; as: string | null; af: string | null; status: string;
  effort: { planned: number; actual: number; remaining: number; forecast: number; counted: number } };
const lo = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x).sort()[0] ?? null;
const hi = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x).sort().slice(-1)[0] ?? null;

/** What a collapsed milestone shows in the columns: the facts of the tasks under it. */
export function summarise(items: WorkItem[]): MStat {
  const n = items.length, done = items.filter((i) => i.is_closed).length;
  const parties = [...new Set(items.map((i) => i.responsible_party).filter((x): x is string => !!x))];
  const started = items.some((i) => i.actual_start || i.is_closed);
  return {
    n, done, late: items.filter((i) => i.is_overdue).length,
    owner: parties.length === 0 ? "" : parties.length === 1 ? parties[0] : `${parties[0]} +${parties.length - 1}`,
    ps: lo(items.map((i) => i.planned_start)), pf: hi(items.map((i) => i.planned_finish)),
    rs: lo(items.map((i) => i.revised_start)), rf: hi(items.map((i) => i.revised_finish)),
    as: lo(items.map((i) => i.actual_start)), af: n && done === n ? hi(items.map((i) => i.actual_finish)) : null,
    status: n === 0 ? "No tasks" : done === n ? "Done" : started ? "In progress" : "Not started",
    effort: items.reduce((a, i) => (i.effort?.counts ? { planned: a.planned + i.effort.planned_md, actual: a.actual + i.effort.actual_md, remaining: a.remaining + i.effort.remaining_md, forecast: a.forecast + i.effort.forecast_md, counted: a.counted + 1 } : a), { planned: 0, actual: 0, remaining: 0, forecast: 0, counted: 0 }),
  };
}

export type MilestoneActs = { addTask: () => void; addAbove: () => void; addBelow: () => void; rename: () => void; remove: () => void };

export function MilestoneRow({ id, name, shut, stat, ctx, onToggle, acts, menuOpen, setMenu, dnd, isOver, canEdit }: {
  id: string | null; name: string; shut: boolean; stat: MStat; ctx: GridCtx; onToggle: () => void; acts?: MilestoneActs; menuOpen: boolean; setMenu: (id: string | null) => void; dnd?: Dnd; isOver?: boolean; canEdit: boolean;
}) {
  const key = `m:${id}`;
  const sum: Record<string, React.ReactNode> = shut ? {
    Owner: stat.owner || "—",
    Planned: <DateRange a={stat.ps} b={stat.pf} />,
    Revised: <DateRange a={stat.rs} b={stat.rf} />,
    Actual: <DateRange a={stat.as} b={stat.af} />,
    Status: <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", stat.status === "Done" ? "bg-success-soft text-success" : stat.status === "In progress" ? "bg-brand-soft text-brand-fg" : "bg-surface-3 text-fg-muted")}>{stat.status}{stat.status === "In progress" ? ` ${stat.done}/${stat.n}` : ""}</span>,
  } : {};
  if (stat.effort?.counted) {  // a milestone always shows the effort of its tasks, open or closed
    const e = stat.effort;
    Object.assign(sum, { "Effort md": <span className="px-1 text-xs font-semibold tabular-nums" title="Planned effort of the tasks in this milestone">{md(e.planned)}</span>, "Spent md": <span className="px-1 text-xs font-semibold tabular-nums">{md(e.actual)}</span>,
      "Left md": <span className="px-1 text-xs font-semibold tabular-nums">{md(e.remaining)}</span>, "Forecast md": <span className={cn("px-1 text-xs font-semibold tabular-nums", e.planned && e.forecast > e.planned * 1.15 ? "text-danger" : e.planned && e.forecast > e.planned * 1.05 ? "text-warning" : "")}>{md(e.forecast)}</span> });
  }
  return (
    <tr className={cn("group border-y border-line bg-surface-2", isOver && "wfx-dragover")} onContextMenu={acts ? (e) => { e.preventDefault(); setMenu(key); } : undefined}
      onDragOver={dnd && id ? (e) => { e.preventDefault(); dnd.over(id); } : undefined} onDrop={dnd && id ? (e) => { e.preventDefault(); dnd.drop(id); } : undefined}>
      <td className="sticky left-0 z-[1] h-12 w-[400px] min-w-[400px] max-w-[400px] overflow-hidden border-l-4 border-l-brand bg-surface-2 pr-2">
        <div className="flex h-full items-center gap-1.5 pl-2">
          {dnd && id && canEdit ? <span draggable aria-label="Drag to move this milestone" title="Drag to move this milestone" onDragStart={(e) => { const tr = (e.currentTarget as HTMLElement).closest("tr"); if (tr) e.dataTransfer.setDragImage(tr, 24, 16); e.dataTransfer.effectAllowed = "move"; dnd.start(id); }} onDragEnd={dnd.end} className="grid size-5 shrink-0 cursor-grab place-items-center rounded text-fg-subtle opacity-0 transition-opacity active:cursor-grabbing group-hover:opacity-100"><GripVertical className="size-4" aria-hidden="true" /></span> : <span className="size-5 shrink-0" />}
          <button type="button" onClick={onToggle} aria-expanded={!shut} aria-label={`${shut ? "Expand" : "Collapse"} ${name}`} className="flex min-w-0 items-center gap-1 rounded-md px-1 font-semibold transition-colors hover:bg-surface-3">
            <ChevronRight className={cn("size-4 shrink-0 transition-transform duration-200", !shut && "rotate-90")} aria-hidden="true" /><span className="truncate">{name}</span>
          </button>
          <span className="ml-1 hidden h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-surface-3 sm:block" aria-hidden="true"><span className="block h-full rounded-full bg-success transition-[width] duration-500" style={{ width: `${stat.n ? (stat.done / stat.n) * 100 : 0}%` }} /></span>
          <span className="shrink-0 text-caption text-fg-muted">{stat.done}/{stat.n}{stat.late ? ` · ${stat.late} late` : ""}</span>
        </div>
      </td>
      {ctx.cols.map((k) => <td key={k} className={cn(W[k], "whitespace-nowrap px-1 text-xs")}>{sum[k]}</td>)}
      {(ctx.extraCols ?? []).map((c) => <td key={c.key} className="w-[140px]" />)}
      <td className="sticky right-0 z-[1] w-10 bg-surface-2 pr-2 text-right">{acts && canEdit ? <MilestoneMenu name={name} acts={acts} open={menuOpen} setOpen={setMenu} id={key} /> : null}</td>
    </tr>
  );
}

function MilestoneMenu({ name, acts, open, setOpen, id }: { name: string; acts: MilestoneActs; open: boolean; setOpen: (id: string | null) => void; id: string }) {
  return (
    <DropdownMenu open={open} onOpenChange={(o) => setOpen(o ? id : null)} modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Actions for milestone ${name}`} className={cn("grid size-7 place-items-center rounded-md text-fg-muted transition-[opacity,background-color] hover:bg-surface-3 hover:text-fg focus-visible:opacity-100", open ? "opacity-100 bg-surface-3" : "opacity-0 group-hover:opacity-100")}><MoreHorizontal className="size-4" aria-hidden="true" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel className="max-w-56 truncate normal-case tracking-normal">{name}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={acts.addTask}><Plus className="size-4" />Add task</DropdownMenuItem>
        <DropdownMenuItem onSelect={acts.addAbove}><ArrowUpToLine className="size-4" />Add milestone above</DropdownMenuItem>
        <DropdownMenuItem onSelect={acts.addBelow}><ArrowDownToLine className="size-4" />Add milestone below</DropdownMenuItem>
        <DropdownMenuItem onSelect={acts.rename}><Pencil className="size-4" />Revise milestone</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onSelect={acts.remove}><Trash2 className="size-4" />Delete milestone</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A milestone line you type into: Enter saves, Esc cancels. */
export function MilestoneDraft({ onSave, onCancel }: { onSave: (name: string) => Promise<boolean>; onCancel: () => void }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  async function go() {
    if (busy || !v.trim()) return;
    setBusy(true);
    const ok = await onSave(v.trim());
    if (!ok) setBusy(false);
  }
  return (
    <tr className="wfx-draft border-b border-brand/40 bg-brand-soft/30">
      <td colSpan={COLS.length + 2} className="h-12 pl-9">
        <div className="sticky left-9 flex w-max items-center gap-2">
          <ChevronRight className="size-4 text-fg-subtle" aria-hidden="true" />
          <input autoFocus aria-label="Milestone name" value={v} placeholder="Write a milestone name" onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void go(); } if (e.key === "Escape") onCancel(); }} className="h-8 w-80 rounded-md border border-brand bg-surface px-2 text-sm font-semibold outline-none shadow-glow" />
          <button type="button" disabled={busy || !v.trim()} onClick={() => void go()} aria-label="Save the milestone" className="grid size-7 place-items-center rounded-md bg-brand text-brand-on disabled:opacity-50"><Check className="size-4" aria-hidden="true" /></button>
          <button type="button" onClick={onCancel} aria-label="Cancel" className="grid size-7 place-items-center rounded-md text-fg-muted hover:bg-surface-2"><X className="size-4" aria-hidden="true" /></button>
        </div>
      </td>
    </tr>
  );
}
