"use client";

import { useCallback, useEffect, useState } from "react";
import PhaseLegend from "@/components/ui/PhaseLegend";
import { PHASE_STATE, phaseState } from "@/lib/phase-state";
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
    <section className="wfx-enter mb-6 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-primary">Current stage</h2>
        <span className="rounded-full border border-line bg-info-soft px-2.5 py-0.5 text-xs font-medium text-primary">{s.current ?? "Not set"}</span>
        {s.suggested && s.suggested !== s.current && <span className="text-xs text-fg-muted">The plan suggests <b className="text-fg">{s.suggested}</b> (first stage with open work){can("projects:write") && <> · <button className="text-primary underline" onClick={() => void save(s.suggested as string)}>Use it</button></>}</span>}
      </div>
      {s.phases.length > 0 && (
        <>
        <PhaseLegend className="mt-2" />
        <ol className="mt-2 flex gap-1 overflow-x-auto pb-1" aria-label="Stages">
          {s.phases.map((p, i) => {
            const cur = p.name === s.current; const done = p.total > 0 && p.done === p.total; const st = phaseState(p.total, p.done, { current: cur });
            return (
              <li key={p.name} className={`min-w-[120px] flex-1 rounded-lg border border-l-[5px] px-2.5 py-2 text-xs transition-colors ${PHASE_STATE[st].edge} ${picked === p.name ? "ring-2 ring-brand/20 " : ""}${cur ? "border-line-strong bg-info-soft" : done ? "border-success/30 bg-success-soft" : "border-line bg-surface"} ${idx >= 0 && i < idx && !done ? "opacity-70" : ""}`}>
                {onPick ? <button type="button" aria-pressed={picked === p.name} title={`Focus the dashboard on ${p.name}`} onClick={() => onPick(picked === p.name ? null : p.name)} className="block w-full truncate text-left font-medium text-fg hover:text-primary hover:underline">{done ? "✓ " : ""}{p.name}</button> : <div className="truncate font-medium text-fg" title={p.name}>{done ? "✓ " : ""}{p.name}</div>}
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2"><div className="wfx-grow h-full rounded-full" style={{ width: `${p.pct}%`, background: PHASE_STATE[st].color }} /></div>
                <div className="mt-1 flex items-center justify-between gap-1 text-[11px] text-fg-muted"><span>{p.done}/{p.total}</span><span className={`rounded-full px-1.5 py-px font-medium ${PHASE_STATE[st].chip}`}>{PHASE_STATE[st].label}</span>{can("projects:write") && !cur && <button className="text-primary hover:underline" onClick={() => void save(p.name)}>Set current</button>}</div>
              </li>
            );
          })}
        </ol>
        </>
      )}
      {can("projects:write") && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs text-fg-muted">Set a custom stage<input value={pick} onChange={(e) => setPick(e.target.value)} className="mt-0.5 block w-56 rounded-ctl border border-line-strong px-2 py-1 text-sm" placeholder="e.g. UAT round 2" /></label>
          <label className="text-xs text-fg-muted">Note<input value={note} onChange={(e) => setNote(e.target.value)} className="mt-0.5 block w-56 rounded-ctl border border-line-strong px-2 py-1 text-sm" placeholder="optional" /></label>
          <button disabled={!pick.trim()} onClick={() => void save(pick)} className="rounded-ctl bg-primary px-3 py-1.5 text-sm font-medium text-brand-on disabled:opacity-40">Update stage</button>
        </div>
      )}
      {err && <p role="alert" className="mt-2 text-xs text-danger">{err}</p>}
      {s.history.length > 0 && <details className="mt-3 text-xs text-fg-muted"><summary className="cursor-pointer text-fg-muted">Stage history ({s.history.length})</summary><ul className="mt-1 space-y-0.5">{s.history.map((h, i) => <li key={i}><b className="font-medium text-fg">{h.stage}</b> · {fmt(h.at.slice(0, 10))}{h.note ? ` · ${h.note}` : ""}</li>)}</ul></details>}
    </section>
  );
}
