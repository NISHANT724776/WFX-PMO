"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmt } from "@/lib/plan";

type Stage = { current: string | null; suggested: string | null; phases: { name: string; total: number; done: number; pct: number }[]; history: { stage: string; note: string | null; at: string }[] };

/** Where the project is now, stage by stage, and a one-click way to move it. Click a stage to focus the dashboard on it. */
export default function StagePanel({ projectId, onChanged, picked, onPick }: { projectId: string; onChanged?: () => void; picked?: string | null; onPick?: (name: string | null) => void }) {
  const { can } = useAuth();
  const [s, setS] = useState<Stage | null>(null);
  const [pick, setPick] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api<Stage>(`/projects/${projectId}/stage`).then(setS).catch(() => setS(null)), [projectId]);
  useEffect(() => { void load(); }, [load]);
  if (!s) return null;
  async function save(stage: string) {
    if (!stage.trim()) return;
    try { setErr(null); await api(`/projects/${projectId}/stage`, { method: "PUT", body: { stage, note: note || null } }); setPick(""); setNote(""); await load(); onChanged?.(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not change the stage"); }
  }
  const idx = s.phases.findIndex((p) => p.name === s.current);
  return (
    <section className="wfx-enter mb-6 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-blue-950">Current stage</h2>
        <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-900">{s.current ?? "Not set"}</span>
        {s.suggested && s.suggested !== s.current && <span className="text-xs text-slate-500">The plan suggests <b className="text-slate-700">{s.suggested}</b> (first stage with open work){can("projects:write") && <> · <button className="text-blue-900 underline" onClick={() => void save(s.suggested as string)}>Use it</button></>}</span>}
      </div>
      {s.phases.length > 0 && (
        <ol className="mt-3 flex gap-1 overflow-x-auto pb-1" aria-label="Stages">
          {s.phases.map((p, i) => {
            const cur = p.name === s.current; const done = p.total > 0 && p.done === p.total;
            return (
              <li key={p.name} className={`min-w-[120px] flex-1 rounded-lg border px-2.5 py-2 text-xs transition-colors ${picked === p.name ? "ring-2 ring-blue-500 " : ""}${cur ? "border-blue-400 bg-blue-50" : done ? "border-green-200 bg-green-50/50" : "border-slate-200 bg-white"} ${idx >= 0 && i < idx && !done ? "opacity-70" : ""}`}>
                {onPick ? <button type="button" aria-pressed={picked === p.name} title={`Focus the dashboard on ${p.name}`} onClick={() => onPick(picked === p.name ? null : p.name)} className="block w-full truncate text-left font-medium text-slate-800 hover:text-blue-900 hover:underline">{done ? "✓ " : ""}{p.name}</button> : <div className="truncate font-medium text-slate-800" title={p.name}>{done ? "✓ " : ""}{p.name}</div>}
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-100"><div className="wfx-grow h-full rounded-full bg-blue-700" style={{ width: `${p.pct}%` }} /></div>
                <div className="mt-1 flex justify-between text-[11px] text-slate-500"><span>{p.done}/{p.total}</span>{can("projects:write") && !cur && <button className="text-blue-900 hover:underline" onClick={() => void save(p.name)}>Set current</button>}</div>
              </li>
            );
          })}
        </ol>
      )}
      {can("projects:write") && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs text-slate-500">Set a custom stage<input value={pick} onChange={(e) => setPick(e.target.value)} className="mt-0.5 block w-56 rounded-md border border-slate-300 px-2 py-1 text-sm" placeholder="e.g. UAT round 2" /></label>
          <label className="text-xs text-slate-500">Note<input value={note} onChange={(e) => setNote(e.target.value)} className="mt-0.5 block w-56 rounded-md border border-slate-300 px-2 py-1 text-sm" placeholder="optional" /></label>
          <button disabled={!pick.trim()} onClick={() => void save(pick)} className="rounded-md bg-blue-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">Update stage</button>
        </div>
      )}
      {err && <p role="alert" className="mt-2 text-xs text-red-700">{err}</p>}
      {s.history.length > 0 && <details className="mt-3 text-xs text-slate-600"><summary className="cursor-pointer text-slate-500">Stage history ({s.history.length})</summary><ul className="mt-1 space-y-0.5">{s.history.map((h, i) => <li key={i}><b className="font-medium text-slate-700">{h.stage}</b> · {fmt(h.at.slice(0, 10))}{h.note ? ` · ${h.note}` : ""}</li>)}</ul></details>}
    </section>
  );
}
