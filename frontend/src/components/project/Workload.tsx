"use client";

import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { fmt, type WorkItem } from "@/lib/plan";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const monday = (s: string) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d; };
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
const NOBODY = "__nobody";
const short = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });

/** Who has how much open work in each of the coming weeks. A task counts in every week between its start and its finish; late tasks count now.
 *  Capacity is how many tasks one person can carry in a week; it only colours the cells, it never blocks anything. */
export default function Workload({ items, asOf, onOpen }: { items: WorkItem[]; asOf: string; onOpen: (id: string) => void }) {
  const [cap, setCap] = useState(5);
  const [weeks, setWeeks] = useState(8);
  const [pick, setPick] = useState<{ who: string; wk: number } | null>(null);
  useEffect(() => { try { const v = Number(window.localStorage.getItem("wfx_workload_cap")); if (v >= 1 && v <= 50) setCap(v); } catch { /* optional */ } }, []);
  const setCapacity = (n: number) => { if (!Number.isFinite(n)) return; const v = Math.min(50, Math.max(1, Math.round(n))); setCap(v); try { window.localStorage.setItem("wfx_workload_cap", String(v)); } catch { /* optional */ } };

  const starts = useMemo(() => { const m0 = monday(asOf); return Array.from({ length: weeks }, (_, i) => { const d = new Date(m0); d.setUTCDate(d.getUTCDate() + i * 7); return d; }); }, [asOf, weeks]);

  const model = useMemo(() => {
    const parents = new Set(items.filter((w) => w.parent_id).map((w) => w.parent_id as string));
    const open = items.filter((w) => !w.is_closed && w.kind !== "milestone" && !parents.has(w.id)); // the work itself: a task with sub-tasks is counted through them
    const people = new Map<string, { name: string; cells: WorkItem[][]; total: number }>();
    let undated = 0;
    open.forEach((w) => {
      const end = w.effective_finish ?? w.planned_finish, start = w.effective_start ?? w.planned_start ?? end;
      if (!end || !start) { undated++; return; }
      const who = (w.responsible_users ?? []).length ? w.responsible_users! : [{ id: NOBODY, full_name: "Nobody yet" }];
      starts.forEach((s, i) => {
        const e = new Date(s); e.setUTCDate(e.getUTCDate() + 6);
        const late = end < iso(starts[0]);
        const hit = i === 0 ? (late || (start <= iso(e) && end >= iso(s))) : (start <= iso(e) && end >= iso(s));
        if (!hit) return;
        who.forEach((u) => {
          const row = people.get(u.id) ?? { name: u.full_name, cells: starts.map(() => []), total: 0 };
          row.cells[i].push(w); people.set(u.id, row);
        });
      });
    });
    const rows = [...people].map(([id, r]) => ({ id, ...r, peak: Math.max(0, ...r.cells.map((c) => c.length)) })).sort((a, b) => (a.id === NOBODY ? 1 : 0) - (b.id === NOBODY ? 1 : 0) || b.peak - a.peak || a.name.localeCompare(b.name));
    const totals = starts.map((_, i) => rows.reduce((n, r) => n + r.cells[i].length, 0));
    return { rows, totals, undated };
  }, [items, starts]);

  const tone = (n: number, nobody: boolean) => (n === 0 ? "bg-surface-2/50 text-fg-subtle" : nobody ? "bg-surface-3 text-fg" : n <= cap ? "bg-success-soft text-success" : n <= cap * 1.25 ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger font-semibold");
  const sel = pick ? model.rows.find((r) => r.id === pick.who) : null;
  const selItems = sel && pick ? sel.cells[pick.wk] : [];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-small">
        <label className="flex items-center gap-2 text-fg-muted">Capacity per person per week<input type="number" min={1} max={50} value={cap} onChange={(e) => setCapacity(Number(e.target.value))} className="h-9 w-16 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-2 text-center text-fg" aria-label="Tasks one person can carry in a week" /> tasks</label>
        <label className="flex items-center gap-2 text-fg-muted">Show<select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} className="h-9 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-2 text-fg" aria-label="Weeks to show">{[4, 8, 12, 16].map((n) => <option key={n} value={n}>{n} weeks</option>)}</select></label>
        <span className="flex flex-wrap items-center gap-2 text-caption text-fg-muted"><span className="rounded-full bg-success-soft px-2 py-0.5 text-success">within capacity</span><span className="rounded-full bg-warning-soft px-2 py-0.5 text-warning">a little over</span><span className="rounded-full bg-danger-soft px-2 py-0.5 text-danger">overloaded</span></span>
        {model.undated > 0 && <span className="ml-auto text-caption text-fg-muted">{model.undated} open task{model.undated === 1 ? " has" : "s have"} no dates, so {model.undated === 1 ? "it is" : "they are"} not counted.</span>}
      </div>

      {model.rows.length === 0 ? <p className="rounded-card border-[1.5px] border-dashed border-line-strong p-8 text-center text-fg-muted">No open dated tasks in this period.</p> : (
        <div className="overflow-x-auto rounded-card border-[1.5px] border-card-edge bg-surface shadow-card">
          <table className="w-full min-w-max border-separate border-spacing-0 text-small" aria-label="Workload by person and week">
            <thead><tr className="text-caption text-fg-muted">
              <th className="sticky left-0 z-[2] w-52 min-w-52 bg-surface-2 px-4 py-3 text-left font-semibold">Person</th>
              {starts.map((s, i) => <th key={i} scope="col" className={cn("min-w-20 bg-surface-2 px-2 py-3 text-center font-medium", i === 0 && "text-primary")}>{i === 0 ? "This week" : short(iso(s))}</th>)}
            </tr></thead>
            <tbody>
              {model.rows.map((r) => (
                <tr key={r.id} className="group">
                  <th scope="row" className="sticky left-0 z-[1] border-t border-line bg-surface px-4 py-2.5 text-left font-medium">
                    <span className="flex items-center gap-2"><span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-lavender-soft text-[11px] font-semibold text-primary">{r.id === NOBODY ? "?" : initials(r.name)}</span><span className="min-w-0"><span className="block truncate">{r.name}</span><span className="block text-caption font-normal text-fg-muted">peak {r.peak}</span></span></span>
                  </th>
                  {r.cells.map((c, i) => (
                    <td key={i} className="border-t border-line p-1 text-center">
                      <button type="button" disabled={c.length === 0} onClick={() => setPick(pick && pick.who === r.id && pick.wk === i ? null : { who: r.id, wk: i })} aria-label={`${r.name}, week ${i + 1}: ${c.length} tasks`} aria-pressed={pick?.who === r.id && pick.wk === i}
                        className={cn("h-10 w-full min-w-16 rounded-xl text-small tabular transition-[transform,box-shadow] enabled:hover:-translate-y-0.5 enabled:hover:shadow-hover disabled:cursor-default", tone(c.length, r.id === NOBODY), pick?.who === r.id && pick.wk === i && "ring-2 ring-brand")}>{c.length || "·"}</button>
                    </td>
                  ))}
                </tr>
              ))}
              <tr><th scope="row" className="sticky left-0 z-[1] border-t-[1.5px] border-line-strong bg-surface-2 px-4 py-2.5 text-left font-semibold">All people</th>
                {model.totals.map((n, i) => <td key={i} className="border-t-[1.5px] border-line-strong bg-surface-2 px-2 py-2.5 text-center font-semibold tabular">{n}</td>)}</tr>
            </tbody>
          </table>
        </div>
      )}

      {sel && pick && selItems.length > 0 && (
        <section aria-label="Tasks in this cell" className="wfx-row mt-4 rounded-card border-[1.5px] border-card-edge bg-surface p-4 shadow-card">
          <h3 className="mb-2 text-body font-semibold">{sel.name} · {pick.wk === 0 ? "this week" : `week of ${fmt(iso(starts[pick.wk]))}`} <span className="font-normal text-fg-muted">({selItems.length} task{selItems.length === 1 ? "" : "s"})</span></h3>
          <ul className="divide-y divide-line/70">
            {selItems.map((w) => (
              <li key={w.id}><button type="button" onClick={() => onOpen(w.id)} className="flex w-full items-center gap-3 py-2 text-left transition-colors hover:bg-brand/[0.04]">
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{w.title}</span><span className="block truncate text-caption text-fg-muted">{w.phase_name ?? "No milestone"}{w.status_raw ? ` · ${w.status_raw}` : ""}</span></span>
                <span className={cn("shrink-0 text-caption tabular", w.is_overdue ? "font-semibold text-danger" : "text-fg-muted")}>{w.is_overdue ? `${w.days_late}d late` : `${fmt(w.effective_start ?? w.planned_start)} → ${fmt(w.effective_finish ?? w.planned_finish)}`}</span>
              </button></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
