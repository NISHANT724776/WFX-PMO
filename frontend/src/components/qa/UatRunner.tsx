"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/Toast";
import { Badge, Button, Empty, ErrorBox, Input, Label, Loading, Select } from "@/components/ui";
import { api, qs } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { fmt, today } from "@/lib/plan";

export type Scenario = {
  id: string; scenario_id: string | null; title: string; module: string | null; functionality: string | null; cycle: string | null; tester: string | null;
  planned_date: string | null; executed_date: string | null; result: string; actual_result: string | null; pre_condition: string | null; test_data: string | null;
  steps: string | null; expected_result: string | null; business_objective: string | null; uat_role: string | null; is_overdue?: boolean; open_defects?: number;
};
type Run = { id: string; cycle: string | null; tester: string | null; executed_date: string | null; result: string; actual_result: string | null; defect_ref: string | null; recorded_by: string | null };
type Defect = { id: string; defect_ref: string | null; title: string; severity: string; status: string };

export const RESULT_TONE: Record<string, "green" | "red" | "amber" | "blue" | "slate"> = { passed: "green", failed: "red", blocked: "amber", retest: "amber", in_progress: "blue", not_run: "slate" };
export const RESULT_LABEL: Record<string, string> = { passed: "Passed", failed: "Failed", blocked: "Blocked", retest: "Retest", in_progress: "In progress", not_run: "Not run" };

/** "1. Open X\n2. Click Y" or plain lines: one numbered step per line. */
function stepsOf(s: string | null): string[] {
  return (s ?? "").split(/\r?\n/).map((x) => x.replace(/^\s*(step\s*)?\d+[.):-]?\s*/i, "").trim()).filter(Boolean);
}

/**
 * Run tests: the tester's queue (overdue and retests first) beside the scenario being run. Read the steps, tick them off, write what
 * happened, then Pass, Fail or Block it. A failure raises its defect in the same step; every run is kept in the history.
 */
export default function UatRunner({ projectId, cycle, canWrite, onChanged }: { projectId: string; cycle: string; canWrite: boolean; onChanged: () => void }) {
  const { me } = useAuth();
  const toast = useToast();
  const [mine, setMine] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Scenario[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setError(null); const r = await api<{ items: Scenario[] }>(`/projects/${projectId}/uat/queue${qs({ cycle: cycle || undefined, mine, include_done: showDone, as_of: today() })}`); setItems(r.items); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load the queue"); }
  }, [projectId, cycle, mine, showDone]);
  useEffect(() => { void load(); }, [load]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (items ?? []).filter((u) => !t || `${u.scenario_id ?? ""} ${u.title} ${u.module ?? ""} ${u.tester ?? ""}`.toLowerCase().includes(t));
  }, [items, q]);
  useEffect(() => { if (items && (!sel || !items.some((u) => u.id === sel))) setSel(shown[0]?.id ?? null); }, [items, shown, sel]);
  const cur = shown.find((u) => u.id === sel) ?? null;
  const next = () => { const i = shown.findIndex((u) => u.id === sel); const n = shown[i + 1] ?? shown.find((u) => u.id !== sel); setSel(n?.id ?? null); };

  return (
    <div>
      <ErrorBox message={error} />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Label text="Search"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ID, title, module, tester" /></Label>
        <label className="flex items-center gap-1.5 pb-2 text-sm text-fg"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only mine{me?.full_name ? ` (${me.full_name})` : ""}</label>
        <label className="flex items-center gap-1.5 pb-2 text-sm text-fg"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Include passed and failed</label>
        <span className="pb-2 text-xs text-fg-muted">{items ? `${shown.length} to show${cycle ? ` in ${cycle}` : ""}` : ""}</span>
      </div>
      {!items ? <Loading /> : shown.length === 0 ? <Empty>{showDone ? "No scenarios match." : "Nothing left to test here. Tick “Include passed and failed” to see the rest."}</Empty> : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <ul className="max-h-[70vh] divide-y divide-line overflow-y-auto rounded-card border border-line bg-surface">
            {shown.map((u) => (
              <li key={u.id}><button type="button" onClick={() => setSel(u.id)} className={cn("flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-surface-2", sel === u.id && "bg-brand-soft")}>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm text-fg">{u.scenario_id ? <b className="mr-1 font-semibold">{u.scenario_id}</b> : null}{u.title}</span>
                  <span className="block truncate text-[11px] text-fg-muted">{[u.module, u.tester ?? "no tester", u.planned_date ? `planned ${fmt(u.planned_date)}` : null].filter(Boolean).join(" · ")}</span></span>
                <span className="flex shrink-0 flex-col items-end gap-1"><Badge tone={RESULT_TONE[u.result] ?? "slate"}>{RESULT_LABEL[u.result] ?? u.result}</Badge>
                  {u.is_overdue && <span className="text-[10px] font-medium text-danger">overdue</span>}{!!u.open_defects && <span className="text-[10px] text-danger">{u.open_defects} open defect{u.open_defects === 1 ? "" : "s"}</span>}</span>
              </button></li>
            ))}
          </ul>
          {cur ? <RunPanel key={cur.id} projectId={projectId} u={cur} canWrite={canWrite} defaultTester={cur.tester || me?.full_name || ""}
            onDone={async (msg) => { toast.ok(msg); await load(); onChanged(); next(); }} onNext={next} /> : <Empty>Pick a scenario on the left.</Empty>}
        </div>
      )}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return <div><h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">{title}</h4><div className="whitespace-pre-wrap text-sm text-fg">{children}</div></div>;
}

function RunPanel({ projectId, u, canWrite, defaultTester, onDone, onNext }: { projectId: string; u: Scenario; canWrite: boolean; defaultTester: string; onDone: (msg: string) => Promise<void>; onNext: () => void }) {
  const steps = stepsOf(u.steps);
  const [ticks, setTicks] = useState<boolean[]>(() => steps.map(() => false));
  const [tester, setTester] = useState(defaultTester);
  const [when, setWhen] = useState(today());
  const [actual, setActual] = useState("");
  const [failing, setFailing] = useState(false);
  const [raise, setRaise] = useState(true);
  const [def, setDef] = useState({ title: `${u.scenario_id ? `${u.scenario_id}: ` : ""}${u.title}`.slice(0, 200), severity: "medium", owner_name: "", target_date: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hist, setHist] = useState<{ runs: Run[]; defects: Defect[] } | null>(null);
  useEffect(() => { api<{ runs: Run[]; defects: Defect[] }>(`/projects/${projectId}/uat/scenarios/${u.id}/runs`).then(setHist).catch(() => setHist({ runs: [], defects: [] })); }, [projectId, u.id]);
  const openDefects = (hist?.defects ?? []).filter((d) => ["open", "in_fix", "retest"].includes(d.status));

  async function record(result: string) {
    setError(null); setBusy(true);
    try {
      const body: Record<string, unknown> = { result, tester, executed_date: when, actual_result: actual || null };
      if (result === "failed" && raise) body.defect = { title: def.title, severity: def.severity, owner_name: def.owner_name || null, target_date: def.target_date || null, description: actual || null };
      const r = await api<{ defect: { defect_ref: string } | null }>(`/projects/${projectId}/uat/scenarios/${u.id}/run`, { method: "POST", body });
      await onDone(`${u.scenario_id ?? "Scenario"} ${RESULT_LABEL[result].toLowerCase()}${r.defect ? `; defect ${r.defect.defect_ref} raised` : ""}`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not record the run"); }
    finally { setBusy(false); }
  }

  return (
    <section className="rounded-card border border-line bg-surface p-4 shadow-card" aria-label="Run the scenario">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0"><h3 className="text-base font-semibold text-primary">{u.scenario_id ? `${u.scenario_id} · ` : ""}{u.title}</h3>
          <p className="text-xs text-fg-muted">{[u.module, u.functionality, u.cycle, u.uat_role ? `run by ${u.uat_role}` : null, u.planned_date ? `planned ${fmt(u.planned_date)}` : null].filter(Boolean).join(" · ")}</p></div>
        <Badge tone={RESULT_TONE[u.result] ?? "slate"}>{RESULT_LABEL[u.result] ?? u.result}</Badge>
      </div>
      <ErrorBox message={error} />
      {openDefects.length > 0 && <p className="mb-3 rounded-ctl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">Open defect{openDefects.length === 1 ? "" : "s"}: {openDefects.map((d) => `${d.defect_ref ?? ""} ${d.title} (${d.severity}, ${d.status.replace("_", " ")})`).join("; ")}. It can pass once they are closed.</p>}
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        {u.business_objective && <Block title="Objective">{u.business_objective}</Block>}
        {u.pre_condition && <Block title="Pre-condition">{u.pre_condition}</Block>}
        {u.test_data && <Block title="Test data">{u.test_data}</Block>}
      </div>
      <div className="mb-4">
        <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">Steps {steps.length > 0 && <span className="font-normal normal-case">({ticks.filter(Boolean).length} of {steps.length} done)</span>}</h4>
        {steps.length === 0 ? <p className="text-sm text-fg-muted">No steps written for this scenario. Add them under Scenarios.</p> : (
          <ol className="space-y-1">{steps.map((s, i) => (
            <li key={i}><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={ticks[i] ?? false} onChange={(e) => setTicks((t) => t.map((x, j) => (j === i ? e.target.checked : x)))} />
              <span className={cn("text-fg", ticks[i] && "text-fg-muted line-through")}><b className="mr-1 tabular">{i + 1}.</b>{s}</span></label></li>))}</ol>
        )}
      </div>
      {u.expected_result && <div className="mb-4 rounded-ctl border border-line bg-surface-2 p-3"><Block title="Expected result">{u.expected_result}</Block></div>}
      {canWrite && (
        <div className="space-y-3 border-t border-line pt-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Label text="Tester *"><Input value={tester} onChange={(e) => setTester(e.target.value)} /></Label>
            <Label text="Executed on *"><Input type="date" max={today()} value={when} onChange={(e) => setWhen(e.target.value)} /></Label>
          </div>
          <Label text="Actual result (needed for Fail and Blocked)"><textarea className="w-full rounded-ctl border border-line-strong px-2.5 py-1.5 text-sm" rows={3} value={actual} onChange={(e) => setActual(e.target.value)} placeholder="What happened when you ran it" /></Label>
          {failing && (
            <div className="space-y-2 rounded-ctl border border-danger/30 bg-danger-soft/40 p-3">
              <label className="flex items-center gap-2 text-sm font-medium text-fg"><input type="checkbox" checked={raise} onChange={(e) => setRaise(e.target.checked)} /> Raise a defect for this failure</label>
              {raise && <div className="grid gap-2 sm:grid-cols-2">
                <div className="sm:col-span-2"><Label text="Defect title *"><Input value={def.title} onChange={(e) => setDef({ ...def, title: e.target.value })} /></Label></div>
                <Label text="Severity"><Select value={def.severity} onChange={(e) => setDef({ ...def, severity: e.target.value })}>{["critical", "high", "medium", "low"].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</Select></Label>
                <Label text="Fix owner"><Input value={def.owner_name} onChange={(e) => setDef({ ...def, owner_name: e.target.value })} /></Label>
                <Label text="Fix by"><Input type="date" value={def.target_date} onChange={(e) => setDef({ ...def, target_date: e.target.value })} /></Label>
              </div>}
              <div className="flex gap-2"><Button variant="danger" disabled={busy || !tester.trim() || !actual.trim() || (raise && def.title.trim().length < 3)} onClick={() => record("failed")}>Record the failure{raise ? " and raise the defect" : ""}</Button><Button variant="ghost" onClick={() => setFailing(false)}>Back</Button></div>
            </div>
          )}
          {!failing && (
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !tester.trim() || openDefects.length > 0} title={openDefects.length ? "Close its open defects first" : undefined} onClick={() => record("passed")} className="!bg-[#3e7a5c]">Pass</Button>
              <Button variant="danger" disabled={busy} onClick={() => setFailing(true)}>Fail…</Button>
              <Button variant="ghost" disabled={busy || !tester.trim() || !actual.trim()} title={!actual.trim() ? "Say what blocks it under Actual result" : undefined} onClick={() => record("blocked")}>Blocked</Button>
              <Button variant="ghost" disabled={busy || !tester.trim()} onClick={() => record("in_progress")}>Started, not finished</Button>
              <Button variant="ghost" onClick={onNext} className="ml-auto">Skip ›</Button>
            </div>
          )}
        </div>
      )}
      <details className="mt-4 text-xs" open={!!hist?.runs.length}>
        <summary className="cursor-pointer text-primary">Run history ({hist?.runs.length ?? 0})</summary>
        {!hist ? <p className="mt-1 text-fg-muted">Loading…</p> : hist.runs.length === 0 ? <p className="mt-1 text-fg-muted">Not run yet.</p> : (
          <table className="mt-2 w-full text-left"><thead className="border-b border-line-strong text-fg-muted"><tr><th className="py-1">Date</th><th>Cycle</th><th>Tester</th><th>Result</th><th>Defect</th><th>What happened</th></tr></thead>
            <tbody>{hist.runs.map((r) => <tr key={r.id} className="border-b border-line align-top"><td className="py-1 pr-2">{fmt(r.executed_date)}</td><td className="pr-2">{r.cycle ?? "—"}</td><td className="pr-2">{r.tester}</td>
              <td className="pr-2"><Badge tone={RESULT_TONE[r.result] ?? "slate"}>{RESULT_LABEL[r.result] ?? r.result}</Badge></td><td className="pr-2">{r.defect_ref ?? ""}</td><td className="whitespace-pre-wrap">{r.actual_result ?? ""}</td></tr>)}</tbody></table>
        )}
      </details>
    </section>
  );
}
