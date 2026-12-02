"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";
import { HealthPill, type Insight } from "./parts";

const STATE: Record<string, { c: string; l: string }> = { done: { c: "#3e7a5c", l: "Done" }, in_progress: { c: "#2f5a7a", l: "In progress" }, overdue: { c: "#a8403c", l: "Overdue" }, upcoming: { c: "#c9ced8", l: "Not started" } };
const ms = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`);

/**
 * Every project on one time axis. A project's row shows its whole span with each phase coloured by its state, the milestones as diamonds and today as a line.
 * Open a project to see its phases one per row. Groups follow the dashboard's grouping (customer / project, product, user).
 */
export default function PortfolioGantt({ groups, asOf }: { groups: { key: string; label: string; items: Insight[] }[]; asOf: string }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const all = groups.flatMap((g) => g.items);
  const range = useMemo(() => {
    const ds = all.flatMap((p) => [p.timeline.start, p.timeline.end, ...p.timeline.phases.flatMap((f) => [f.start, f.end])]).filter((x): x is string => !!x).map(ms);
    if (!ds.length) return null;
    const a = new Date(Math.min(...ds, ms(asOf))), b = new Date(Math.max(...ds, ms(asOf)));
    const from = Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 1), to = Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 1, 1);
    const months: { at: number; label: string; year: boolean }[] = [];
    for (let d = new Date(from); d.getTime() < to; d.setUTCMonth(d.getUTCMonth() + 1)) months.push({ at: d.getTime(), label: d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }), year: d.getUTCMonth() === 0 || months.length === 0 });
    return { from, to, months };
  }, [all, asOf]);
  if (!range) return <p className="rounded-card border border-dashed border-line p-8 text-center text-sm text-fg-muted">No project has dates yet, so there is nothing to draw.</p>;
  const x = (d: string) => Math.min(100, Math.max(0, ((ms(d) - range.from) / (range.to - range.from)) * 100));
  const today = x(asOf);
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const grid = () => (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {range.months.map((m) => <span key={m.at} className={cn("absolute inset-y-0 w-px", m.year ? "bg-line-strong/40" : "bg-line/70")} style={{ left: `${((m.at - range.from) / (range.to - range.from)) * 100}%` }} />)}
      <span className="absolute inset-y-0 w-0.5 bg-primary/70" style={{ left: `${today}%` }} />
    </div>
  );

  return (
    <div className="overflow-x-auto rounded-card border border-line bg-surface shadow-card">
      <div className="min-w-[1000px]">
        {/* the time axis */}
        <div className="sticky top-0 z-[3] flex border-b border-line bg-surface-2 text-[11px] font-medium text-fg-muted">
          <div className="w-72 shrink-0 px-4 py-2.5 font-semibold uppercase tracking-wider">Project</div>
          <div className="relative h-9 flex-1">
            {range.months.map((m) => <span key={m.at} className="absolute top-0 whitespace-nowrap border-l border-line pl-1 pt-1" style={{ left: `${((m.at - range.from) / (range.to - range.from)) * 100}%` }}>{m.label}{m.year && <span className="block text-[10px] text-fg-subtle">{new Date(m.at).getUTCFullYear()}</span>}</span>)}
            <span className="absolute -bottom-px z-[1] -translate-x-1/2 rounded-t bg-primary px-1.5 text-[10px] font-semibold uppercase text-white" style={{ left: `${today}%` }}>Today</span>
          </div>
        </div>
        {groups.map((g) => (
          <div key={g.key}>
            <div className="flex items-baseline gap-2 border-b border-line bg-surface-2/60 px-4 py-1.5 text-small font-semibold text-fg">{g.label}<span className="text-caption font-normal text-fg-muted">{g.items.length} project{g.items.length === 1 ? "" : "s"}</span></div>
            {g.items.map((p) => {
              const t = p.timeline, isOpen = open.has(`${g.key}:${p.project.id}`);
              const has = !!t.start && !!t.end;
              return (
                <div key={p.project.id} className="border-b border-line/70">
                  <div className="flex items-center hover:bg-surface-2/50">
                    <div className="flex w-72 shrink-0 items-center gap-2 px-3 py-2.5">
                      <button type="button" onClick={() => toggle(`${g.key}:${p.project.id}`)} disabled={!t.phases.length} aria-expanded={isOpen} aria-label={isOpen ? "Hide the phases" : "Show the phases"} className="grid size-6 shrink-0 place-items-center rounded text-fg-muted hover:bg-surface-2 disabled:opacity-30"><ChevronRight className={cn("size-4 transition-transform", isOpen && "rotate-90")} /></button>
                      <div className="min-w-0 flex-1">
                        <Link href={`/projects/${p.project.id}`} className="block truncate text-small font-semibold text-fg hover:underline" title={p.project.name}>{p.project.name}</Link>
                        <span className="flex items-center gap-2 text-[11px] text-fg-muted"><span>{p.project.code}</span><span>{p.progress.pct ?? 0}%</span>{p.health.delayed > 0 && <span className="text-danger">{p.health.delayed} late</span>}</span>
                      </div>
                      <HealthPill light={p.health.light} />
                    </div>
                    <div className="relative h-12 flex-1">
                      {grid()}
                      {has ? <>
                        <span className="absolute top-[19px] h-2.5 rounded-full bg-surface-3" style={{ left: `${x(t.start!)}%`, width: `${Math.max(0.5, x(t.end!) - x(t.start!))}%` }} title={`${fmt(t.start)} → ${fmt(t.end)}`} />
                        {t.phases.map((f, i) => <span key={i} className="absolute top-[18px] h-3 rounded-sm ring-1 ring-surface" style={{ left: `${x(f.start)}%`, width: `${Math.max(0.4, x(f.end) - x(f.start))}%`, background: STATE[f.state]?.c ?? "#c9ced8" }} title={`${f.label}: ${STATE[f.state]?.l ?? f.state}, ${f.pct}% · ${fmt(f.start)} → ${fmt(f.end)}`} />)}
                        {t.stars.slice(0, 20).map((s, i) => <span key={i} className="absolute top-[17px] size-3 -translate-x-1/2 rotate-45 border border-surface bg-[var(--accent)]" style={{ left: `${x(s.date)}%` }} title={`Milestone: ${s.title} · ${fmt(s.date)}`} />)}
                        <span className="absolute top-[33px] whitespace-nowrap text-[10px] text-fg-subtle" style={{ left: `${x(t.start!)}%` }}>{fmt(t.start)}</span>
                        <span className="absolute top-[33px] -translate-x-full whitespace-nowrap text-[10px] text-fg-subtle" style={{ left: `${x(t.end!)}%` }}>{fmt(t.end)}</span>
                      </> : <span className="absolute left-2 top-4 text-[11px] text-fg-subtle">No start or go-live date</span>}
                    </div>
                  </div>
                  {isOpen && t.phases.map((f, i) => (
                    <div key={i} className="flex items-center bg-surface-2/30">
                      <div className="flex w-72 shrink-0 items-center gap-2 py-1.5 pl-12 pr-3 text-[12px]"><span className="size-2 shrink-0 rounded-full" style={{ background: STATE[f.state]?.c }} /><span className="min-w-0 flex-1 truncate text-fg" title={f.label}>{f.label}</span><span className="shrink-0 tabular text-fg-muted">{f.pct}%</span></div>
                      <div className="relative h-8 flex-1">
                        {grid()}
                        <span className="absolute top-[11px] h-2.5 overflow-hidden rounded-full bg-surface-3" style={{ left: `${x(f.start)}%`, width: `${Math.max(0.4, x(f.end) - x(f.start))}%` }} title={`${f.label} · ${fmt(f.start)} → ${fmt(f.end)}`}>
                          <span className="block h-full rounded-full" style={{ width: `${Math.max(f.pct, f.state === "upcoming" ? 0 : 4)}%`, background: STATE[f.state]?.c }} />
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
