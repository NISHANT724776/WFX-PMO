"use client";

import { useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui";
import { api, downloadFile, qs } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmt } from "@/lib/plan";

type Row = { id: string; stage: string; title: string; kind: string; owner: string | null; status: string | null; planned_finish: string | null; revised_finish: string | null; due: string | null; actual_finish: string | null; days_late: number; closed: boolean; grace_allowed: number; grace_own: number | null; grace_used: number; grace_remaining: number; grace_over_by: number; grace_state: string; reason: string | null; remarks: string | null };
type Detailed = { as_of: string; project_grace_days: number; current_stage: string | null; summary: { on_track: number; approaching: number; delayed: number; no_date: number; total: number }; stages: { stage: string; total: number; done: number; approaching: number; delayed: number }[]; rows: Row[] };

export const GRACE: Record<string, { label: string; chip: string; bar: string }> = {
  on_track: { label: "On track", chip: "border-green-200 bg-green-50 text-green-800", bar: "bg-green-500" },
  approaching: { label: "Approaching delay", chip: "border-amber-200 bg-amber-50 text-amber-800", bar: "bg-amber-500" },
  delayed: { label: "Delayed", chip: "border-red-200 bg-red-50 text-red-800", bar: "bg-red-500" },
  no_date: { label: "No date", chip: "border-slate-200 bg-slate-50 text-slate-600", bar: "bg-slate-300" },
};

export function GraceChip({ state }: { state: string }) {
  const g = GRACE[state] ?? GRACE.no_date;
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${g.chip}`}><span className={`h-1.5 w-1.5 rounded-full ${g.bar}`} />{g.label}</span>;
}

/** Grace days as a bar: how much of the allowance is used. Over the allowance it turns red. */
function GraceBar({ r }: { r: Row }) {
  if (r.grace_allowed === 0) return <span className="text-xs text-slate-500">{r.grace_used > 0 ? `${r.grace_used} d late, no grace` : "No grace"}</span>;
  const pct = Math.min(100, (r.grace_used / r.grace_allowed) * 100);
  return (
    <div className="min-w-[110px]" title={`${r.grace_used} of ${r.grace_allowed} grace days used`}>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${r.grace_over_by ? "bg-red-500" : pct > 66 ? "bg-amber-500" : "bg-green-500"}`} style={{ width: `${r.grace_over_by ? 100 : pct}%` }} /></div>
      <div className="mt-0.5 text-[11px] tabular-nums text-slate-500">{r.grace_over_by ? <b className="text-red-700">{r.grace_over_by} d over</b> : <>{r.grace_remaining} left</>} · {r.grace_used}/{r.grace_allowed} used</div>
    </div>
  );
}

export default function DetailedView({ projectId, asOf, onChanged }: { projectId: string; asOf: string; onChanged?: () => void }) {
  const { can } = useAuth();
  const [d, setD] = useState<Detailed | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [stage, setStage] = useState("");
  const [state, setState] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => { api<Detailed>(`/projects/${projectId}/detailed${qs({ as_of: asOf })}`).then((x) => { setD(x); setErr(null); }).catch((e) => setErr(e instanceof Error ? e.message : "Failed")); }, [projectId, asOf, tick]);
  const rows = useMemo(() => (d?.rows ?? []).filter((r) => (!stage || r.stage === stage) && (!state || r.grace_state === state)), [d, stage, state]);
  if (err) return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{err}</p>;
  if (!d) return <Skeleton className="h-64" />;
  if (!d.rows.length) return <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600">No plan tasks yet. Import a workbook or build the plan, and each task appears here with its grace days.</p>;

  async function saveGrace(r: Row, v: string) {
    const n = v.trim() === "" ? null : Number(v);
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > 60)) return;
    try { await api(`/projects/${projectId}/grace`, { method: "PUT", body: { work_item_id: r.id, grace_days: n } }); setTick((t) => t + 1); onChanged?.(); } catch (e) { setErr(e instanceof Error ? e.message : "Could not save"); }
  }

  const s = d.summary;
  return (
    <>
      <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        {([["on_track", s.on_track], ["approaching", s.approaching], ["delayed", s.delayed]] as const).map(([k, n]) => (
          <button key={k} onClick={() => setState(state === k ? "" : k)} className={`rounded-xl border p-3 text-left transition-[border-color,box-shadow] hover:shadow-sm ${state === k ? "border-blue-400 ring-1 ring-blue-300" : "border-slate-200"} bg-white`}>
            <GraceChip state={k} /><div className="mt-1 text-2xl font-semibold tabular-nums text-blue-950">{n}</div>
          </button>
        ))}
        <div className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-xs text-slate-500">Project grace days</div><div className="mt-1 text-2xl font-semibold tabular-nums text-blue-950">{d.project_grace_days}</div><div className="text-[11px] text-slate-400">Per-task values override it</div></div>
      </div>
      <p className="mb-3 text-xs text-slate-500">Grace used = days past the current due date (up to the actual finish, or today while open). Delayed = used more than allowed. Approaching = open and past due but inside the grace days, or due within 3 days.</p>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <label className="text-xs text-slate-500">Stage <select value={stage} onChange={(e) => setStage(e.target.value)} className="ml-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800"><option value="">All stages</option>{d.stages.map((x) => <option key={x.stage} value={x.stage}>{x.stage} ({x.done}/{x.total})</option>)}</select></label>
        {(stage || state) && <button onClick={() => { setStage(""); setState(""); }} className="text-xs text-blue-900 underline">Clear filters</button>}
        <span className="ml-auto text-xs text-slate-400">{rows.length} of {d.rows.length} rows</span>
        {can("dashboards:export") && <>
          <button onClick={() => downloadFile(`/projects/${projectId}/view-export${qs({ view: "detailed", stage, state, as_of: asOf })}`, "detailed.xlsx").catch((e) => setErr(e instanceof Error ? e.message : "Export failed"))} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">Export detailed (Excel)</button>
          <button onClick={() => downloadFile(`/projects/${projectId}/view-export${qs({ view: "summary", stage, as_of: asOf })}`, "summary.xlsx").catch((e) => setErr(e instanceof Error ? e.message : "Export failed"))} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">Export summary (Excel)</button></>}
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[1100px] text-left text-sm">
          <thead><tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
            {["Stage", "Task / milestone", "Owner", "Planned", "Revised", "Actual", "Late", "Grace allowed", "Grace used / left", "Status", "Reason / remarks"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-slate-100 align-top transition-colors hover:bg-blue-50/40">
                <td className="px-3 py-2 text-xs text-slate-600">{r.stage}</td>
                <td className="px-3 py-2 font-medium text-slate-900">{r.kind === "milestone" && <span className="mr-1 text-amber-500" title="Milestone">★</span>}{r.title}</td>
                <td className="px-3 py-2 text-xs text-slate-600">{r.owner ?? "–"}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums">{fmt(r.planned_finish)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums">{r.revised_finish ? fmt(r.revised_finish) : "–"}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums">{r.actual_finish ? fmt(r.actual_finish) : "–"}</td>
                <td className={`px-3 py-2 text-xs tabular-nums ${r.days_late > 0 ? "font-medium text-red-700" : "text-slate-500"}`}>{r.days_late > 0 ? `${r.days_late} d` : "–"}</td>
                <td className="px-3 py-2">{can("projects:write") ? <input aria-label="Grace days for this task" defaultValue={r.grace_own ?? ""} placeholder={String(d.project_grace_days)} onBlur={(e) => { if (e.target.value !== String(r.grace_own ?? "")) void saveGrace(r, e.target.value); }} className="w-14 rounded border border-slate-300 px-1.5 py-0.5 text-xs" title="Leave empty to use the stage / project value" /> : <span className="text-xs">{r.grace_allowed}</span>}</td>
                <td className="px-3 py-2"><GraceBar r={r} /></td>
                <td className="px-3 py-2"><GraceChip state={r.grace_state} /></td>
                <td className="max-w-[260px] px-3 py-2 text-xs text-slate-600">{r.reason && <div><b className="font-medium text-slate-700">Reason:</b> {r.reason}</div>}{r.remarks && <div className="truncate" title={r.remarks}>{r.remarks}</div>}{!r.reason && !r.remarks && "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
