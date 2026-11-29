"use client";

import { Trash2, X } from "lucide-react";
import { useState } from "react";
import type { Status } from "@/lib/plan";
import type { Member } from "./PlanGrid";

/** Appears when tasks are ticked in the plan: one change applied to all of them, then it can be undone. */
export function BulkBar({ count, statuses, team, onStatus, onResponsible, onFinish, onDelete, onClear }: {
  count: number; statuses: Status[]; team: Member[]; onStatus: (code: string) => void; onResponsible: (userId: string) => void; onFinish: (date: string) => void; onDelete: () => void; onClear: () => void;
}) {
  const [date, setDate] = useState("");
  const sel = "h-9 rounded-full border-0 bg-white/15 px-3 text-small text-white outline-none transition-colors hover:bg-white/25 focus-visible:bg-white/25 [&>option]:text-slate-900";
  return (
    <div role="toolbar" aria-label={`${count} tasks selected`} className="fixed bottom-24 left-1/2 z-[var(--z-sticky)] flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-[28px] bg-brand px-4 py-2.5 text-brand-on shadow-raised motion-safe:animate-[fade-up_.25s_var(--ease-out)_both]">
      <span className="pr-1 text-small font-semibold tabular">{count} selected</span>
      <select aria-label="Set status for the selected tasks" className={sel} value="" onChange={(e) => { if (e.target.value) onStatus(e.target.value); }}>
        <option value="">Set status…</option>{statuses.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
      </select>
      <select aria-label="Add a responsible person to the selected tasks" className={sel} value="" onChange={(e) => { if (e.target.value) onResponsible(e.target.value); }}>
        <option value="">Add responsible…</option>{team.filter((m) => m.assignable).map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
      </select>
      <label className="flex items-center gap-1.5 text-small"><span className="sr-only sm:not-sr-only">Finish by</span>
        <input type="date" aria-label="Planned finish date for the selected tasks" value={date} onChange={(e) => { setDate(e.target.value); if (e.target.value) { onFinish(e.target.value); setDate(""); } }} className="h-9 rounded-full border-0 bg-white/15 px-3 text-small text-white outline-none [color-scheme:dark] hover:bg-white/25" /></label>
      <button type="button" onClick={onDelete} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/15 px-3 text-small transition-colors hover:bg-danger-solid"><Trash2 className="size-4" aria-hidden="true" />Delete</button>
      <button type="button" onClick={onClear} aria-label="Clear the selection" title="Clear (Esc)" className="grid size-9 place-items-center rounded-full transition-colors hover:bg-white/20"><X className="size-4" aria-hidden="true" /></button>
    </div>
  );
}
