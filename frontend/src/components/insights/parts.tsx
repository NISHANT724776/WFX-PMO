"use client";

import Link from "next/link";
import { Icon } from "@/components/icons";

export type Radar = { id: string; severity: "high" | "medium" | "low"; title: string; detail: string; count: number; project_id: string; project: string; target: { tab: string; kind: string } };
export type Light = "green" | "amber" | "red" | "none";
export type Insight = {
  project: { id: string; code: string; name: string; customer: string | null; customer_id: string; status: string; current_stage: string | null; grace_days: number; start: string | null; go_live: string | null; days_to_go_live: number | null };
  as_of: string;
  progress: { pct: number | null; done: number; total: number };
  health: { light: Light; reasons: string[]; delayed: number; open: number; delayed_pct: number };
  phases: { done: number; in_progress: number; overdue: number; upcoming: number };
  milestones: { total: number; done: number; overdue: number; upcoming: number; next: { title: string; date: string; days: number } | null };
  delay: { total: number; by_party: { party: string; label: string; count: number; days: number; avg: number }[]; by_source: { key: string; label: string; count: number }[]; ageing: { bucket: string; count: number }[]; by_product: { name: string; count: number }[] };
  radar: Radar[];
  timeline: { start: string | null; end: string | null; phases: { label: string; start: string; end: string; state: string; pct: number }[]; stars: { title: string; date: string }[] };
};
export type Portfolio = {
  as_of: string;
  totals: { projects: number; green: number; amber: number; red: number; none: number; open: number; delayed: number; progress_pct: number | null; milestones_done: number; milestones_total: number; milestones_overdue: number };
  projects: Insight[];
  charts: { phase_states: Record<string, number>; delay_by_source: { key: string; label: string; count: number }[]; ageing: { bucket: string; count: number }[]; delay_days_by_party: { party: string; label: string; count: number; days: number }[]; by_product: { name: string; count: number }[] };
  radar: Radar[];
  filters: { customers: { id: string; name: string }[] };
};

export const LIGHT: Record<Light, { label: string; dot: string; chip: string }> = {
  green: { label: "On track", dot: "bg-[var(--health-green)]", chip: "border-success-line bg-success-soft text-success" },
  amber: { label: "At risk", dot: "bg-[var(--health-amber)]", chip: "border-warning-line bg-warning-soft text-warning" },
  red: { label: "Off track", dot: "bg-[var(--health-red)]", chip: "border-danger-line bg-danger-soft text-danger" },
  none: { label: "No data yet", dot: "bg-[var(--st-not-started)]", chip: "border-line bg-surface-2 text-fg-muted" },
};
export const PARTY_COLOR: Record<string, string> = { customer: "#4a6488", wfx: "#1f2a44", joint: "#5d5683", other: "#6b7280", unassigned: "#a3a8b2" };
const SEV = { high: "border-red-200 bg-red-50 text-red-800", medium: "border-amber-200 bg-amber-50 text-amber-800", low: "border-blue-200 bg-blue-50 text-blue-800" };

export const radarHref = (r: Radar) => `/projects/${r.project_id}?tab=${encodeURIComponent(r.target.tab)}&kind=${encodeURIComponent(r.target.kind)}`;

export function HealthPill({ light, title }: { light: Light; title?: string }) {
  const l = LIGHT[light];
  return <span title={title} className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${l.chip}`}><span className={`h-2 w-2 rounded-full ${l.dot}`} />{l.label}</span>;
}

/** Horizontal bars; every bar is a link when `href` is given (drill-down). */
export function Bars({ rows, max, unit = "" }: { rows: { label: string; value: number; color?: string; href?: string; onPick?: () => void }[]; max?: number; unit?: string }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length || rows.every((r) => r.value === 0)) return <p className="py-6 text-center text-xs text-slate-400">Nothing to show yet</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => {
        const body = (
          <>
            <div className="flex justify-between text-xs"><span className="truncate text-slate-600">{r.label}</span><span className="font-medium tabular-nums text-slate-800">{r.value}{unit}</span></div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className="wfx-grow h-full rounded-full" style={{ width: `${Math.max(3, (r.value / top) * 100)}%`, background: r.color ?? "#1e3a8a" }} /></div>
          </>
        );
        return <li key={r.label}>{r.href ? <Link href={r.href} className="block rounded-md p-0.5 transition-colors hover:bg-slate-50">{body}</Link> : r.onPick ? <button type="button" onClick={r.onPick} title="Show where this comes from" className="block w-full rounded-md p-0.5 text-left transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1">{body}</button> : body}</li>;
      })}
    </ul>
  );
}

const STATE_COLOR: Record<string, string> = { done: "#3e7a5c", in_progress: "#2f5a7a", overdue: "#a8403c", upcoming: "#94a3b8" };
const STATE_LABEL: Record<string, string> = { done: "Done", in_progress: "In progress", overdue: "Overdue", upcoming: "Planned" };

export function Donut({ data, centre, onPick }: { data: Record<string, number>; centre: string; onPick?: (key: string) => void }) {
  const keys = ["done", "in_progress", "overdue", "upcoming"];
  const total = keys.reduce((n, k) => n + (data[k] ?? 0), 0);
  const R = 42, C = 2 * Math.PI * R;
  let off = 0;
  return (
    <div className="flex items-center gap-5">
      <svg viewBox="0 0 100 100" className="h-32 w-32 shrink-0 -rotate-90" role="img" aria-label="Phases by state">
        <circle cx="50" cy="50" r={R} fill="none" stroke="#f1f5f9" strokeWidth="13" />
        {total > 0 && keys.map((k) => {
          const len = ((data[k] ?? 0) / total) * C;
          const el = <circle key={k} cx="50" cy="50" r={R} fill="none" stroke={STATE_COLOR[k]} strokeWidth="13" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} className="wfx-ring transition-[stroke-dasharray] duration-700" />;
          off += len;
          return el;
        })}
        <text x="50" y="50" textAnchor="middle" dominantBaseline="central" transform="rotate(90 50 50)" className="fill-blue-950 text-[15px] font-semibold">{centre}</text>
      </svg>
      <ul className="space-y-1.5 text-xs">
        {keys.map((k) => { const inner = <><span className="h-2.5 w-2.5 rounded-sm" style={{ background: STATE_COLOR[k] }} /><span className="w-20 text-left">{STATE_LABEL[k]}</span><b className="tabular-nums text-slate-800">{data[k] ?? 0}</b></>; return <li key={k} className="text-slate-600">{onPick ? <button type="button" onClick={() => onPick(k)} title="Show which projects" className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-slate-100">{inner}</button> : <span className="flex items-center gap-2">{inner}</span>}</li>; })}
      </ul>
    </div>
  );
}

export function Columns({ rows, onPick }: { rows: { label: string; value: number }[]; onPick?: (label: string) => void }) {
  const top = Math.max(1, ...rows.map((r) => r.value));
  if (rows.every((r) => r.value === 0)) return <p className="py-6 text-center text-xs text-slate-400">Nothing late</p>;
  return (
    <div className="flex h-32 items-end gap-3">
      {rows.map((r) => (
        <div key={r.label} role={onPick ? "button" : undefined} tabIndex={onPick ? 0 : undefined} title={onPick ? "Show which projects" : undefined} onClick={onPick ? () => onPick(r.label) : undefined} onKeyDown={onPick ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(r.label); } } : undefined} className={`flex flex-1 flex-col items-center gap-1 ${onPick ? "cursor-pointer rounded-md hover:bg-slate-50" : ""}`}>
          <span className="text-xs font-medium tabular-nums text-slate-700">{r.value}</span>
          <div className="wfx-hatch flex w-8 items-end rounded-full" style={{ height: 88 }}><div className="wfx-grow-y w-full rounded-full border-[3px] border-white bg-gradient-to-t from-red-600 to-red-400 shadow-[0_6px_14px_rgba(80,90,130,.25)]" style={{ height: `${Math.max(10, (r.value / top) * 88)}px`, opacity: r.value ? 1 : 0.35 }} /></div>
          <span className="text-[11px] text-slate-500">{r.label}d</span>
        </div>
      ))}
    </div>
  );
}

export function RadarList({ items, empty = "Nothing needs attention.", limit }: { items: Radar[]; empty?: string; limit?: number }) {
  const list = limit ? items.slice(0, limit) : items;
  if (!list.length) return <p className="rounded-lg border border-green-200 bg-green-50 px-3 py-3 text-sm text-green-800">{empty}</p>;
  return (
    <ul className="space-y-2">
      {list.map((r, i) => (
        <li key={`${r.project_id}-${r.id}`} style={{ animationDelay: `${Math.min(i, 8) * 35}ms` }} className="wfx-enter">
          <Link href={radarHref(r)} className="group flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-3 transition-[border-color,box-shadow] hover:border-blue-200 hover:shadow-sm">
            <span className={`mt-0.5 shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${SEV[r.severity]}`}>{r.severity}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-slate-900">{r.title}</span>
              <span className="block text-xs text-slate-500"><b className="font-medium text-slate-600">{r.project}</b> · {r.detail}</span>
            </span>
            <Icon name="slash" size={14} className="mt-1 shrink-0 text-slate-300 transition-colors group-hover:text-blue-800" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Project bar across its date range with milestone stars and a "today" marker. */
export function MiniTimeline({ ins }: { ins: Insight }) {
  const t = ins.timeline;
  const a = Date.parse(t.start ?? ""), b = Date.parse(t.end ?? ""), now = Date.parse(ins.as_of);
  if (Number.isNaN(a) || Number.isNaN(b) || b <= a) return <div className="text-[11px] text-slate-400">No dates yet</div>;
  const x = (d: string) => Math.min(100, Math.max(0, ((Date.parse(d) - a) / (b - a)) * 100));
  const col = { done: "#3e7a5c", in_progress: "#2f5a7a", overdue: "#a8403c", upcoming: "#cbd5e1" } as Record<string, string>;
  return (
    <div className="relative h-5 w-full min-w-[140px] rounded bg-slate-100" role="img" aria-label="Project timeline">
      {t.phases.map((p, i) => <span key={i} title={`${p.label} · ${p.pct}%`} className="absolute top-1.5 h-2 rounded-sm" style={{ left: `${x(p.start)}%`, width: `${Math.max(1.5, x(p.end) - x(p.start))}%`, background: col[p.state] ?? "#cbd5e1" }} />)}
      {t.stars.slice(0, 12).map((s, i) => <span key={i} title={`${s.title} · ${s.date}`} className="absolute -top-0.5 text-[10px] leading-none text-amber-500" style={{ left: `calc(${x(s.date)}% - 4px)` }}>★</span>)}
      {now >= a && now <= b && <span title="Today" className="absolute inset-y-0 w-px bg-blue-900" style={{ left: `${x(ins.as_of)}%` }} />}
    </div>
  );
}
