"use client";

import { useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { api, qs, type Page } from "@/lib/api";
import { fmt, today } from "@/lib/plan";

type Item = { id: string; name: string; owner_name: string | null; status_raw: string | null; status_category: string | null; target_date: string | null; revised_target_date: string | null; actual_date: string | null };
const DAY = 864e5;
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
const COLOR = { done: "#16a34a", overdue: "#dc2626", active: "#2563eb", open: "#94a3b8" };

/** Every integration or report on a timeline: a diamond at the baseline target, and a bar out to the revised or actual date when it slipped. */
export default function DeliverablesGantt({ projectId, slug, label }: { projectId: string; slug: string; label: string }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setItems(null);
    api<Page<Item>>(`/projects/${projectId}/records/${slug}${qs({ size: 200, as_of: today() })}`).then((p) => setItems(p.items)).catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, [projectId, slug]);

  const model = useMemo(() => {
    const rows = (items ?? []).filter((i) => i.target_date || i.revised_target_date || i.actual_date).map((i) => {
      const start = i.target_date ?? i.revised_target_date ?? i.actual_date!;
      const end = i.actual_date ?? i.revised_target_date ?? start;
      const done = i.status_category === "done";
      const state = done ? "done" : t(end) < t(today()) ? "overdue" : i.status_category === "in_progress" ? "active" : "open";
      return { i, start: Math.min(t(start), t(end)), end: Math.max(t(start), t(end)), base: t(start), state: state as keyof typeof COLOR };
    }).sort((a, b) => a.start - b.start);
    if (!rows.length) return null;
    const min = Math.min(...rows.map((r) => r.start), t(today())) - 7 * DAY, max = Math.max(...rows.map((r) => r.end), t(today())) + 7 * DAY;
    const months: { label: string; left: number }[] = [];
    for (let d = new Date(min); d.getTime() <= max; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
      const first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
      if (first >= min) months.push({ label: new Date(first).toLocaleDateString(undefined, { month: "short", year: "2-digit", timeZone: "UTC" }), left: ((first - min) / (max - min)) * 100 });
    }
    return { rows, min, max, months, hidden: (items ?? []).length - rows.length };
  }, [items]);
  const pos = (x: number) => (model ? ((x - model.min) / (model.max - model.min)) * 100 : 0);

  if (err) return <p role="alert" className="text-small text-danger">{err}</p>;
  if (!items) return <Skeleton className="h-64 w-full" />;
  if (!model) return <p className="rounded-ctl border border-dashed border-line-strong p-4 text-small text-fg-muted">No {label.toLowerCase()} have a target date yet, so there is nothing to draw.</p>;
  return (
    <div className="rounded-card border-[1.5px] border-card-edge bg-surface p-3 shadow-card">
      <div className="mb-2 flex flex-wrap items-center gap-3 text-caption text-fg-muted">
        {([["done", "Done"], ["active", "In progress"], ["open", "Not started"], ["overdue", "Overdue"]] as const).map(([k, l]) => <span key={k} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: COLOR[k] }} />{l}</span>)}
        <span>◆ baseline target · bar = slip to the revised or actual date</span>
        {model.hidden > 0 && <span>{model.hidden} without a date not shown</span>}
      </div>
      <div className="max-h-[70vh] overflow-auto">
        <div className="min-w-[720px]">
          <div className="sticky top-0 z-10 grid grid-cols-[16rem_1fr] border-b border-line bg-surface">
            <div className="px-2 py-1.5 text-caption font-semibold uppercase tracking-wide text-fg-muted">{label}</div>
            <div className="relative h-7">{model.months.map((m) => <span key={m.label + m.left} className="absolute top-1.5 border-l border-line pl-1 text-caption text-fg-muted" style={{ left: `${m.left}%` }}>{m.label}</span>)}</div>
          </div>
          {model.rows.map(({ i, start, end, base, state }) => (
            <div key={i.id} className="grid grid-cols-[16rem_1fr] items-center border-b border-line/60 hover:bg-surface-2/60">
              <div className="min-w-0 px-2 py-1.5"><div className="truncate text-small font-medium text-fg" title={i.name}>{i.name}</div><div className="truncate text-caption text-fg-muted">{i.owner_name ?? "No owner"} · {i.status_raw ?? "No status"}</div></div>
              <div className="relative h-8" title={`${fmt(i.target_date)}${i.revised_target_date ? ` → ${fmt(i.revised_target_date)}` : ""}${i.actual_date ? ` · done ${fmt(i.actual_date)}` : ""}`}>
                {end > start && <span className="absolute top-3 h-2 rounded-full opacity-80" style={{ left: `${pos(start)}%`, width: `${Math.max(0.6, pos(end) - pos(start))}%`, background: COLOR[state] }} />}
                <span aria-hidden="true" className="absolute top-1.5 -translate-x-1/2 text-[15px] leading-none" style={{ left: `${pos(base)}%`, color: COLOR[state] }}>◆</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
