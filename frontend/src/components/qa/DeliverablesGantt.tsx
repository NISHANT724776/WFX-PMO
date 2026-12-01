"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { api, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmt, today } from "@/lib/plan";

type Item = { id: string; name: string; owner_name: string | null; status_raw: string | null; status_category: string | null; start_date: string | null; target_date: string | null; revised_target_date: string | null; actual_date: string | null };
const DAY = 864e5;
const DEFAULT_SPAN = 14; // a bar with no start date is drawn this many days long, lighter, until someone sets or drags it
const ZOOMS = [["Week", 14], ["Month", 5], ["Quarter", 2.2], ["Year", 0.9]] as const;
const COLOR = { done: "#3e7a5c", overdue: "#a8403c", active: "#2f5a7a", open: "#64748b" };
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

type Drag = { id: string; mode: "move" | "start" | "end"; x0: number; days: number; moved: boolean };

/**
 * A Gantt chart for integrations or reports and prints: every item is a bar from its start to its finish (the revised date, or the target). A diamond marks the baseline
 * target, so slippage shows. Drag a bar to move it, drag either end to shorten or lengthen it. The start is saved as it is; moving the finish is saved as a dated
 * revision of the target, so the baseline is never lost.
 */
export default function DeliverablesGantt({ projectId, slug, label }: { projectId: string; slug: string; label: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const canEdit = can("projects:write");
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ppd, setPpd] = useState<number>(5);
  const [drag, setDrag] = useState<Drag | null>(null);
  const area = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try { setErr(null); setItems((await api<Page<Item>>(`/projects/${projectId}/records/${slug}${qs({ size: 200, as_of: today() })}`)).items); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load"); }
  }, [projectId, slug]);
  useEffect(() => { setItems(null); void load(); }, [load]);

  const rows = useMemo(() => (items ?? []).filter((i) => i.target_date || i.revised_target_date || i.actual_date || i.start_date).map((i) => {
    const target = i.target_date ?? i.revised_target_date ?? i.actual_date ?? i.start_date!;
    const end = i.actual_date ?? i.revised_target_date ?? target;
    const assumed = !i.start_date;
    const start = i.start_date ?? iso(Math.min(ms(end) - DEFAULT_SPAN * DAY, ms(end)));
    const done = i.status_category === "done" || !!i.actual_date;
    const state = (done ? "done" : ms(end) < ms(today()) ? "overdue" : i.status_category === "in_progress" ? "active" : "open") as keyof typeof COLOR;
    return { i, start: ms(start), end: ms(end), base: ms(target), assumed, state, done };
  }).sort((a, b) => a.start - b.start), [items]);

  const axis = useMemo(() => {
    if (!rows.length) return null;
    const lo = Math.min(...rows.map((r) => Math.min(r.start, r.base)), ms(today())) - 21 * DAY, hi = Math.max(...rows.map((r) => Math.max(r.end, r.base)), ms(today())) + 28 * DAY;
    const months: { label: string; x: number }[] = [];
    for (let d = new Date(lo); d.getTime() <= hi; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
      const first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
      if (first >= lo) months.push({ label: new Date(first).toLocaleDateString(undefined, { month: "short", year: "2-digit", timeZone: "UTC" }), x: ((first - lo) / DAY) * ppd });
    }
    return { lo, width: ((hi - lo) / DAY) * ppd, months };
  }, [rows, ppd]);
  const x = (t: number) => (axis ? ((t - axis.lo) / DAY) * ppd : 0);

  async function commit(r: (typeof rows)[number], d: Drag) {
    const dd = d.days * DAY;
    let start = r.start, end = r.end;
    if (d.mode === "move") { start += dd; end += dd; } else if (d.mode === "start") start = Math.min(start + dd, end); else end = Math.max(end + dd, start);
    if (start === r.start && end === r.end) return;
    try {
      if (start !== r.start) await api(`/projects/${projectId}/records/${slug}/${r.i.id}`, { method: "PATCH", body: { start_date: iso(start) } });
      if (end !== r.end && !r.done) {
        await api(`/projects/${projectId}/records/${slug}/${r.i.id}/revisions`, { method: "POST", body: { field: "x", new_date: iso(end), reason: "Moved on the Gantt chart", approve: true } });
        toast.success(`Finish moved to ${fmt(iso(end))}. The original target is kept.`);
      }
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save the change"); }
    await load();
  }
  const down = (e: React.PointerEvent, id: string, mode: Drag["mode"]) => { if (!canEdit) return; e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setDrag({ id, mode, x0: e.clientX, days: 0, moved: false }); };
  const move = (e: React.PointerEvent) => { if (drag) setDrag({ ...drag, days: Math.round((e.clientX - drag.x0) / ppd), moved: drag.moved || Math.abs(e.clientX - drag.x0) > 3 }); };
  const up = (r: (typeof rows)[number]) => { const d = drag; setDrag(null); if (d && d.moved) void commit(r, d); };

  if (err) return <p role="alert" className="text-small text-danger">{err}</p>;
  if (!items) return <Skeleton className="h-64 w-full" />;
  if (!axis) return <p className="rounded-ctl border border-dashed border-line-strong p-4 text-small text-fg-muted">No {label.toLowerCase()} have a date yet, so there is nothing to draw.</p>;
  const LEFT = 256;
  return (
    <div className="rounded-card border-[1.5px] border-card-edge bg-surface p-3 shadow-card">
      <div className="mb-2 flex flex-wrap items-center gap-3 text-caption text-fg-muted">
        {([["done", "Done"], ["active", "In progress"], ["open", "Not started"], ["overdue", "Overdue"]] as const).map(([k, l]) => <span key={k} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-5 rounded-sm" style={{ background: COLOR[k] }} />{l}</span>)}
        <span>◆ baseline target</span><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-5 rounded-sm border border-dashed border-fg-subtle" />no start date yet</span>
        <label className="ml-auto inline-flex items-center gap-1.5">Zoom
          <select aria-label="Zoom" value={ppd} onChange={(e) => setPpd(Number(e.target.value))} className="h-7 rounded-ctl border border-line bg-surface px-1.5 text-small">{ZOOMS.map(([l, v]) => <option key={l} value={v}>{l}</option>)}</select></label>
      </div>
      {canEdit && <p className="mb-2 text-caption text-fg-muted">Drag a bar to move it. Drag its left or right end to change the start or the finish. A moved finish is saved as a dated revision, so the original target stays.</p>}
      <div ref={area} className="max-h-[70vh] overflow-auto">
        <div style={{ width: LEFT + axis.width, minWidth: "100%" }}>
          <div className="sticky top-0 z-20 flex border-b border-line bg-surface">
            <div className="sticky left-0 z-30 shrink-0 border-r border-line bg-surface px-2 py-1.5 text-caption font-semibold uppercase tracking-wide text-fg-muted" style={{ width: LEFT }}>{label}</div>
            <div className="relative h-8 shrink-0" style={{ width: axis.width }}>{axis.months.map((m) => <span key={m.label + m.x} className="absolute top-1.5 border-l border-line pl-1 text-caption text-fg-muted" style={{ left: m.x }}>{m.label}</span>)}</div>
          </div>
          {rows.map((r) => {
            const dragging = drag?.id === r.i.id && drag.moved ? drag : null;
            let s = r.start, e = r.end;
            if (dragging) { const dd = dragging.days * DAY; if (dragging.mode === "move") { s += dd; e += dd; } else if (dragging.mode === "start") s = Math.min(s + dd, e); else e = Math.max(e + dd, s); }
            const left = x(s), width = Math.max(10, x(e) - x(s) + ppd);
            return (
              <div key={r.i.id} className="flex border-b border-line/60 hover:bg-surface-2/50">
                <div className="sticky left-0 z-10 shrink-0 border-r border-line bg-surface px-2 py-1.5" style={{ width: LEFT }}>
                  <div className="truncate text-small font-medium text-fg" title={r.i.name}>{r.i.name}</div>
                  <div className="truncate text-caption text-fg-muted">{r.i.owner_name ?? "No owner"} · {r.i.status_raw ?? "No status"}</div>
                </div>
                <div className="relative h-11 shrink-0" style={{ width: axis.width }}>
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-brand/50" style={{ left: x(ms(today())) }} />
                  <div role="img" aria-label={`${r.i.name}: ${fmt(iso(s))} to ${fmt(iso(e))}`} title={`${fmt(iso(s))} → ${fmt(iso(e))}${r.i.target_date && r.i.revised_target_date ? ` (target was ${fmt(r.i.target_date)})` : ""}${r.assumed ? " · start not set" : ""}`}
                    onPointerDown={(ev) => down(ev, r.i.id, "move")} onPointerMove={move} onPointerUp={() => up(r)}
                    className={`absolute top-3 flex h-5 items-center rounded-md text-[10px] font-medium text-white shadow-sm ${canEdit ? "cursor-grab active:cursor-grabbing" : ""} ${r.assumed ? "border border-dashed border-white/70 opacity-70" : ""}`} style={{ left, width, background: COLOR[r.state], touchAction: "none" }}>
                    {canEdit && <span className="absolute left-0 top-0 h-full w-2 cursor-ew-resize rounded-l-md bg-black/15" onPointerDown={(ev) => down(ev, r.i.id, "start")} onPointerMove={move} onPointerUp={() => up(r)} />}
                    <span className="truncate px-2.5">{width > 70 ? fmt(iso(e)) : ""}</span>
                    {canEdit && !r.done && <span className="absolute right-0 top-0 h-full w-2 cursor-ew-resize rounded-r-md bg-black/15" onPointerDown={(ev) => down(ev, r.i.id, "end")} onPointerMove={move} onPointerUp={() => up(r)} />}
                  </div>
                  {r.i.target_date && ms(r.i.target_date) !== r.end && <span aria-hidden="true" title={`Baseline target ${fmt(r.i.target_date)}`} className="pointer-events-none absolute top-0.5 -translate-x-1/2 text-[13px] leading-none" style={{ left: x(r.base) + ppd / 2, color: COLOR[r.state] }}>◆</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
