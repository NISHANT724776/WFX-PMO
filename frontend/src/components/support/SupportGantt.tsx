"use client";

import { useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";
import { STATUS, type SupportTask } from "@/lib/support";

const DAY = 26;
const ROW = 34;
const MS = 86400000;
const parse = (s: string) => new Date(`${s}T00:00:00`);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const add = (s: string, n: number) => iso(new Date(parse(s).getTime() + n * MS));
const diff = (a: string, b: string) => Math.round((parse(b).getTime() - parse(a).getTime()) / MS);
type Drag = { id: string; mode: "move" | "start" | "end"; x0: number; days: number };

/** Support tasks on a timeline. The bar runs from the planned start to the finish (revised if set, else planned); the thin line under it is the actual.
 *  Drag a bar to move it, or its ends to change the start or the finish; a task without dates gets them by dragging across its row. */
export default function SupportGantt({ tasks, onPatch, onOpen }: { tasks: SupportTask[]; onPatch: (t: SupportTask, body: Record<string, unknown>) => Promise<void>; onOpen: (t: SupportTask) => void }) {
  const today = iso(new Date());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draw, setDraw] = useState<{ id: string; a: number; b: number } | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const span = (t: SupportTask) => {
    const finish = t.revised_finish ?? t.due_date;
    const start = t.planned_start ?? (finish ? add(finish, -1) : null);
    return start && finish ? { start, finish: finish < start ? start : finish } : null;
  };
  const [from, days] = useMemo(() => {
    const ds = tasks.flatMap((t) => [t.planned_start, t.revised_finish, t.due_date, t.actual_start, t.done_on].filter(Boolean) as string[]);
    const lo = ds.length ? ds.reduce((a, b) => (a < b ? a : b)) : today;
    const hi = ds.length ? ds.reduce((a, b) => (a > b ? a : b)) : today;
    const f = add(lo < today ? lo : today, -5);
    const n = Math.max(45, diff(f, hi > today ? hi : today) + 15);
    return [f, n] as const;
  }, [tasks, today]);
  const x = (d: string) => diff(from, d) * DAY;
  const months = useMemo(() => {
    const out: { label: string; left: number; width: number }[] = [];
    for (let i = 0; i < days;) {
      const d = parse(add(from, i));
      const left = i;
      const next = new Date(d.getFullYear(), d.getMonth() + 1, 1);
      const end = Math.min(days, diff(from, iso(next)));
      out.push({ label: d.toLocaleDateString(undefined, { month: "short", year: "numeric" }), left: left * DAY, width: (end - left) * DAY });
      i = end;
    }
    return out;
  }, [from, days]);

  function shifted(t: SupportTask) {
    const s = span(t);
    if (!s || !drag || drag.id !== t.id) return s;
    if (drag.mode === "move") return { start: add(s.start, drag.days), finish: add(s.finish, drag.days) };
    if (drag.mode === "start") { const n = add(s.start, drag.days); return { start: n > s.finish ? s.finish : n, finish: s.finish }; }
    const n = add(s.finish, drag.days); return { start: s.start, finish: n < s.start ? s.start : n };
  }
  function down(e: React.PointerEvent, t: SupportTask, mode: Drag["mode"]) {
    if (!t.can_edit || t.status === "done") return;
    e.stopPropagation(); (e.target as Element).setPointerCapture(e.pointerId);
    setDrag({ id: t.id, mode, x0: e.clientX, days: 0 });
  }
  function move(e: React.PointerEvent) {
    if (drag) setDrag({ ...drag, days: Math.round((e.clientX - drag.x0) / DAY) });
    if (draw && area.current) setDraw({ ...draw, b: Math.floor((e.clientX - area.current.getBoundingClientRect().left) / DAY) });
  }
  function up() {
    if (drag) {
      const t = tasks.find((x) => x.id === drag.id);
      const n = t && shifted(t);
      const s = t && span(t);
      if (t && n && s && drag.days !== 0) {
        const body: Record<string, unknown> = {};
        if (n.start !== s.start) body.planned_start = n.start;
        if (n.finish !== s.finish) body[t.revised_finish ? "revised_finish" : "due_date"] = n.finish;
        if (!t.planned_start && drag.mode !== "end") body.planned_start = n.start;
        void onPatch(t, body);
      }
      setDrag(null);
    }
    if (draw) {
      const t = tasks.find((x) => x.id === draw.id);
      const a = Math.min(draw.a, draw.b), b = Math.max(draw.a, draw.b);
      if (t) void onPatch(t, { planned_start: add(from, a), [t.revised_finish ? "revised_finish" : "due_date"]: add(from, b) });
      setDraw(null);
    }
  }

  if (!tasks.length) return <p className="rounded-card border border-line bg-surface px-5 py-10 text-center text-small text-fg-muted">No tasks to show.</p>;
  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface">
      <div className="flex max-h-[70vh] overflow-auto" onPointerMove={move} onPointerUp={up}>
        <div className="sticky left-0 z-[2] w-80 shrink-0 border-r border-line bg-surface">
          <div className="sticky top-0 z-[1] flex h-12 items-end border-b border-line bg-surface-2 px-3 pb-1.5 text-caption font-semibold uppercase tracking-wide text-fg-muted">Issue</div>
          {tasks.map((t) => (
            <button key={t.id} type="button" onClick={() => onOpen(t)} style={{ height: ROW }} className="flex w-full items-center gap-2 border-b border-line px-3 text-left text-small hover:bg-surface-2">
              <span className="w-20 shrink-0 truncate font-mono text-caption text-fg-muted">{t.external_ref ?? t.ref}</span>
              <span className={cn("min-w-0 flex-1 truncate", t.status === "done" && "text-fg-muted line-through")} title={t.title}>{t.title}</span>
            </button>
          ))}
        </div>
        <div ref={area} className="relative" style={{ width: days * DAY }}>
          <div className="sticky top-0 z-[1] h-12 border-b border-line bg-surface-2">
            {months.map((m) => <div key={m.left} className="absolute top-0 h-6 border-l border-line px-1.5 text-caption font-semibold text-fg-muted" style={{ left: m.left, width: m.width }}>{m.label}</div>)}
            {Array.from({ length: days }, (_, i) => { const d = parse(add(from, i)); const we = d.getDay() === 0 || d.getDay() === 6; return <div key={i} className={cn("absolute top-6 h-6 border-l border-line text-center text-[10px] leading-6 text-fg-muted", we && "bg-surface-3/50")} style={{ left: i * DAY, width: DAY }}>{d.getDate()}</div>; })}
          </div>
          <div className="pointer-events-none absolute bottom-0 top-12 z-0 w-0.5 bg-danger/60" style={{ left: x(today) + DAY / 2 }} title="Today" />
          {tasks.map((t) => {
            const s = shifted(t);
            const actualEnd = t.done_on ?? (t.actual_start ? today : null);
            const tone = t.status === "done" ? "bg-success" : t.overdue ? "bg-danger" : t.status === "in_progress" ? "bg-info" : "bg-brand";
            return (
              <div key={t.id} className="relative border-b border-line" style={{ height: ROW }}
                onPointerDown={(e) => { if (s || !t.can_edit || !area.current) return; const c = Math.floor((e.clientX - area.current.getBoundingClientRect().left) / DAY); setDraw({ id: t.id, a: c, b: c }); }}>
                {s ? (
                  <div className={cn("group absolute top-1.5 flex h-5 items-center rounded-md text-[11px] font-medium text-white shadow-soft", tone, t.can_edit && t.status !== "done" && "cursor-grab active:cursor-grabbing")}
                    style={{ left: x(s.start), width: Math.max(DAY, (diff(s.start, s.finish) + 1) * DAY) }} onPointerDown={(e) => down(e, t, "move")}
                    title={`${t.title}\n${fmt(s.start)} → ${fmt(s.finish)} · ${STATUS[t.status].label}${t.assignee ? ` · ${t.assignee.name}` : ""}`}>
                    {t.can_edit && t.status !== "done" && <span onPointerDown={(e) => down(e, t, "start")} className="h-full w-1.5 cursor-ew-resize rounded-l-md bg-black/20 opacity-0 group-hover:opacity-100" />}
                    <span className="min-w-0 flex-1 truncate px-1.5">{t.assignee?.name ?? ""}</span>
                    {t.can_edit && t.status !== "done" && <span onPointerDown={(e) => down(e, t, "end")} className="h-full w-1.5 cursor-ew-resize rounded-r-md bg-black/20 opacity-0 group-hover:opacity-100" />}
                  </div>
                ) : draw?.id === t.id ? (
                  <div className="absolute top-1.5 h-5 rounded-md bg-brand/50" style={{ left: Math.min(draw.a, draw.b) * DAY, width: (Math.abs(draw.b - draw.a) + 1) * DAY }} />
                ) : (
                  <span className="pointer-events-none absolute left-2 top-2 text-caption italic text-fg-subtle" style={{ left: x(today) + 8 }}>{t.can_edit ? "No dates: drag across this row to plan it" : "No dates"}</span>
                )}
                {t.actual_start && actualEnd && <div className="absolute top-[26px] h-1 rounded-full bg-success/80" style={{ left: x(t.actual_start), width: Math.max(4, (diff(t.actual_start, actualEnd) + 1) * DAY) }} title={`Actual ${fmt(t.actual_start)} → ${t.done_on ? fmt(t.done_on) : "today"}`} />}
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex flex-wrap gap-4 border-t border-line px-4 py-2 text-caption text-fg-muted">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-5 rounded bg-brand" />Planned</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-5 rounded bg-info" />In progress</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-5 rounded bg-danger" />Late</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-5 rounded bg-success" />Done</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-1 w-5 rounded-full bg-success/80" />Actual</span>
        <span className="ml-auto">Drag a bar to move it, its ends to change the dates. Double-check the Table for exact dates.</span>
      </div>
    </div>
  );
}
