"use client";

import { GitBranch } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { fmt, type Status, type WorkItem } from "@/lib/plan";

type Group = "status" | "milestone";
type Col = { key: string; label: string; dot: string; patch: Record<string, unknown> };

const DOT: Record<string, string> = { not_started: "bg-st-not-started", in_progress: "bg-st-in-progress", blocked: "bg-st-blocked", done: "bg-st-completed", cancelled: "bg-st-cancelled" };
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

/** The plan as cards in columns. Drag a card to another column to change its status (or its milestone). */
export default function Board({ items, statuses, phases, canWrite, onPatch, onOpen }: {
  items: WorkItem[]; statuses: Status[]; phases: { id: string; name: string }[]; canWrite: boolean; onPatch: (id: string, body: Record<string, unknown>) => Promise<unknown>; onOpen: (id: string) => void;
}) {
  const [by, setBy] = useState<Group>("status");
  const [over, setOver] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  useEffect(() => { try { const v = window.localStorage.getItem("wfx_board_group"); if (v === "status" || v === "milestone") setBy(v); } catch { /* optional */ } }, []);
  const choose = (g: Group) => { setBy(g); try { window.localStorage.setItem("wfx_board_group", g); } catch { /* optional */ } };

  const cards = useMemo(() => items.filter((w) => !w.parent_id && w.kind !== "milestone").sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)), [items]);
  const subs = useMemo(() => { const m = new Map<string, { n: number; done: number }>(); items.forEach((w) => { if (w.parent_id) { const c = m.get(w.parent_id) ?? { n: 0, done: 0 }; c.n++; if (w.is_closed) c.done++; m.set(w.parent_id, c); } }); return m; }, [items]);

  const cols: Col[] = useMemo(() => by === "status"
    ? statuses.map((s) => ({ key: s.code, label: s.label, dot: DOT[s.category] ?? "bg-line-strong", patch: { status: s.code } }))
    : [...phases.map((p) => ({ key: p.id, label: p.name, dot: "bg-brand", patch: { phase_id: p.id } })), { key: "none", label: "No milestone", dot: "bg-line-strong", patch: { phase_id: null } }], [by, statuses, phases]);
  const colOf = (w: WorkItem) => (by === "status" ? statuses.find((s) => s.label === w.status_raw)?.code ?? statuses[0]?.code : w.phase_id ?? "none");

  const drop = (c: Col) => {
    const id = drag; setDrag(null); setOver(null);
    const w = cards.find((x) => x.id === id);
    if (!w || !canWrite || colOf(w) === c.key) return;
    void onPatch(w.id, c.patch);
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-small text-fg-muted">Columns by</span>
        <div role="tablist" aria-label="Group the board by" className="inline-flex rounded-full bg-surface-2 p-0.5 text-small">
          {(["status", "milestone"] as const).map((g) => <button key={g} type="button" role="tab" aria-selected={by === g} onClick={() => choose(g)} className="px-3.5 py-1 font-medium">{g === "status" ? "Status" : "Milestone"}</button>)}
        </div>
        <span className="ml-auto text-small text-fg-muted">{canWrite ? "Drag a card to another column to change it." : "Open a card to see the task."}</span>
      </div>
      <div className="flex items-start gap-4 overflow-x-auto pb-4" role="list" aria-label="Board">
        {cols.map((c) => {
          const here = cards.filter((w) => colOf(w) === c.key);
          return (
            <section key={c.key} role="listitem" aria-label={`${c.label}, ${here.length} tasks`} onDragOver={canWrite ? (e) => { e.preventDefault(); setOver(c.key); } : undefined} onDragLeave={() => setOver((o) => (o === c.key ? null : o))} onDrop={canWrite ? (e) => { e.preventDefault(); drop(c); } : undefined}
              className={cn("w-72 shrink-0 rounded-card border-[1.5px] bg-surface-2/70 p-3 transition-colors", over === c.key ? "border-brand bg-brand-soft/50" : "border-card-edge")}>
              <header className="mb-3 flex items-center gap-2 px-1"><span className={cn("size-2.5 rounded-full", c.dot)} aria-hidden="true" /><h3 className="min-w-0 flex-1 truncate text-small font-semibold">{c.label}</h3><span className="rounded-full bg-surface px-2 py-0.5 text-caption font-semibold tabular">{here.length}</span></header>
              <ul className="min-h-16 space-y-2.5">
                {here.map((w, i) => {
                  const sc = subs.get(w.id);
                  return (
                    <li key={w.id} draggable={canWrite} onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; setDrag(w.id); }} onDragEnd={() => { setDrag(null); setOver(null); }} style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}
                      className={cn("wfx-row rounded-2xl border-[1.5px] border-card-edge bg-surface p-3 shadow-soft transition-[transform,box-shadow,opacity] hover:-translate-y-0.5 hover:shadow-hover", drag === w.id && "opacity-40", canWrite && "cursor-grab active:cursor-grabbing")}>
                      <button type="button" onClick={() => onOpen(w.id)} className="block w-full text-left focus-visible:outline-none focus-visible:shadow-glow">
                        <span className={cn("line-clamp-2 text-small font-medium", w.is_closed && "text-fg-muted line-through")}>{w.title}</span>
                        <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-fg-muted">
                          {by === "status" && w.phase_name && <span className="max-w-full truncate rounded-full bg-lavender-soft px-2 py-0.5 text-primary">{w.phase_name}</span>}
                          {by === "milestone" && <span className="inline-flex items-center gap-1"><span className={cn("size-2 rounded-full", DOT[w.status_category ?? ""] ?? "bg-line-strong")} aria-hidden="true" />{w.status_raw ?? "—"}</span>}
                          {(w.effective_finish || w.planned_finish) && <span className={cn("tabular", w.is_overdue && "font-semibold text-danger")}>{w.is_overdue ? `${w.days_late}d late` : fmt(w.effective_finish ?? w.planned_finish)}</span>}
                          {sc && <span className="inline-flex items-center gap-0.5 tabular"><GitBranch className="size-3" aria-hidden="true" />{sc.done}/{sc.n}</span>}
                          {!!w.detail_rows && <span className="tabular">▦ {w.detail_rows}</span>}
                        </span>
                      </button>
                      {(w.responsible_users ?? []).length > 0 && (
                        <span className="mt-2 flex -space-x-1.5" aria-label={`Responsible: ${(w.responsible_users ?? []).map((u) => u.full_name).join(", ")}`}>
                          {(w.responsible_users ?? []).slice(0, 4).map((u) => <span key={u.id} title={u.full_name} className="grid size-6 place-items-center rounded-full bg-lavender-soft text-[10px] font-semibold text-primary ring-2 ring-surface">{initials(u.full_name)}</span>)}
                          {(w.responsible_users ?? []).length > 4 && <span className="grid size-6 place-items-center rounded-full bg-brand text-[10px] font-semibold text-brand-on ring-2 ring-surface">+{(w.responsible_users ?? []).length - 4}</span>}
                        </span>
                      )}
                    </li>
                  );
                })}
                {here.length === 0 && <li className="rounded-2xl border-[1.5px] border-dashed border-line px-3 py-6 text-center text-caption text-fg-subtle">{canWrite ? "Drop a task here" : "Nothing here"}</li>}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
