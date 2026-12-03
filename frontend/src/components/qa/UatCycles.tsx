"use client";

import { useState } from "react";
import { useToast } from "@/components/Toast";
import { Badge, Button, Empty, ErrorBox, Input, Label, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { fmt, today } from "@/lib/plan";

type Check = { key: string; ok: boolean; text: string; detail: string | null };
export type Cycle = {
  id: string; name: string; status: "planned" | "active" | "closed"; start_date: string | null; end_date: string | null; entry_criteria: string | null; exit_criteria: string | null;
  target_pass_rate: number; signoff_by: string | null; signoff_date: string | null; signoff_note: string | null; snapshot: { total: number; pass_rate: number | null; by_result: Record<string, number> } | null;
  stats: { total: number; by_result: Record<string, number>; pass_rate: number | null; executed_pct: number | null; open_defects: number; open_by_severity: Record<string, number>; overdue: number; checks: Check[]; exit_ok: boolean };
};
export type Cycles = { cycles: Cycle[]; not_set_up: string[]; unassigned: number };

const BAR: [string, string][] = [["passed", "#3e7a5c"], ["failed", "#a8403c"], ["blocked", "#5d5683"], ["retest", "#b0843a"], ["in_progress", "#2f5a7a"], ["not_run", "#cbd5e1"]];
const STATUS_TONE = { planned: "slate", active: "blue", closed: "green" } as const;
const blank = { name: "", status: "planned", start_date: "", end_date: "", entry_criteria: "", exit_criteria: "", target_pass_rate: "95" };

/** Test cycles: each with its dates, entry and exit criteria, progress, the exit check, the customer's sign-off, and carrying what did not pass into the next cycle. */
export default function UatCycles({ projectId, data, canWrite, onChanged, onOpen }: { projectId: string; data: Cycles; canWrite: boolean; onChanged: () => Promise<void> | void; onOpen: (name: string) => void }) {
  const toast = useToast();
  const [edit, setEdit] = useState<{ id: string | null; v: Record<string, string> } | null>(null);
  const [sign, setSign] = useState<{ c: Cycle; by: string; date: string; note: string; exc: boolean } | null>(null);
  const [carry, setCarry] = useState<{ c: Cycle; to: string; which: "not_passed" | "all"; start: string; end: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const call = async (fn: () => Promise<unknown>, ok: string) => { setError(null); try { await fn(); toast.ok(ok); await onChanged(); return true; } catch (e) { setError(e instanceof Error ? e.message : "Failed"); return false; } };
  const nextName = (c: Cycle) => { const m = c.name.match(/^(.*?)(\d+)\s*$/); return m ? `${m[1]}${Number(m[2]) + 1}` : `${c.name} retest`; };

  async function saveCycle() {
    if (!edit) return;
    const v = edit.v;
    const body = { name: v.name, status: v.status, start_date: v.start_date || null, end_date: v.end_date || null, entry_criteria: v.entry_criteria || null, exit_criteria: v.exit_criteria || null, target_pass_rate: Number(v.target_pass_rate) || 95 };
    if (await call(() => api(`/projects/${projectId}/uat/cycles${edit.id ? `/${edit.id}` : ""}`, { method: edit.id ? "PATCH" : "POST", body }), edit.id ? "Cycle saved" : "Cycle added")) setEdit(null);
  }

  return (
    <div className="space-y-4">
      <ErrorBox message={error} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-fg-muted">A cycle is signed off when every scenario has been run, the pass rate reaches its target, and no critical or high defect is open. Otherwise it can only be signed off with exceptions, with a note.</p>
        {canWrite && !edit && <Button onClick={() => setEdit({ id: null, v: { ...blank, name: `Cycle ${data.cycles.length + 1}` } })}>＋ New cycle</Button>}
      </div>
      {data.not_set_up.length > 0 && canWrite && (
        <p className="rounded-ctl border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-fg">Scenarios name {data.not_set_up.length === 1 ? "a cycle" : "cycles"} not set up yet: {data.not_set_up.map((n) => (
          <button key={n} type="button" className="mx-1 font-medium text-primary underline" onClick={() => call(() => api(`/projects/${projectId}/uat/cycles`, { method: "POST", body: { name: n, status: "active" } }), `${n} set up`)}>Set up {n}</button>))}</p>
      )}
      {data.unassigned > 0 && <p className="text-xs text-fg-muted">{data.unassigned} scenario{data.unassigned === 1 ? " is" : "s are"} not in any cycle. Pick them under Scenarios and use “Set field → Cycle”.</p>}
      {edit && (
        <section className="rounded-card border border-brand/40 bg-surface p-4 shadow-card">
          <h3 className="mb-3 text-sm font-semibold text-primary">{edit.id ? "Edit cycle" : "New cycle"}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <Label text="Name *"><Input value={edit.v.name} onChange={(e) => setEdit({ ...edit, v: { ...edit.v, name: e.target.value } })} /></Label>
            <Label text="Status"><Select value={edit.v.status} onChange={(e) => setEdit({ ...edit, v: { ...edit.v, status: e.target.value } })}><option value="planned">Planned</option><option value="active">Active</option><option value="closed">Closed</option></Select></Label>
            <Label text="Target pass rate %"><Input type="number" min={1} max={100} value={edit.v.target_pass_rate} onChange={(e) => setEdit({ ...edit, v: { ...edit.v, target_pass_rate: e.target.value } })} /></Label>
            <Label text="Starts"><Input type="date" value={edit.v.start_date} onChange={(e) => setEdit({ ...edit, v: { ...edit.v, start_date: e.target.value } })} /></Label>
            <Label text="Ends"><Input type="date" value={edit.v.end_date} onChange={(e) => setEdit({ ...edit, v: { ...edit.v, end_date: e.target.value } })} /></Label>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Label text="Entry criteria"><textarea rows={3} className="w-full rounded-ctl border border-line-strong px-2.5 py-1.5 text-sm" placeholder="e.g. Build deployed to UAT, test data loaded, testers trained" value={edit.v.entry_criteria} onChange={(e) => setEdit({ ...edit, v: { ...edit.v, entry_criteria: e.target.value } })} /></Label>
            <Label text="Exit criteria (beyond the checks)"><textarea rows={3} className="w-full rounded-ctl border border-line-strong px-2.5 py-1.5 text-sm" placeholder="e.g. Month-end close tested end to end" value={edit.v.exit_criteria} onChange={(e) => setEdit({ ...edit, v: { ...edit.v, exit_criteria: e.target.value } })} /></Label>
          </div>
          <div className="mt-3 flex gap-2"><Button disabled={!edit.v.name.trim()} onClick={saveCycle}>Save</Button><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button></div>
        </section>
      )}
      {data.cycles.length === 0 && !edit ? <Empty>No test cycles yet. Add Cycle 1, put the scenarios in it, and run them under Run tests.</Empty> : (
        <div className="grid gap-4 xl:grid-cols-2">
          {data.cycles.map((c) => {
            const s = c.stats;
            return (
              <article key={c.id} className="rounded-card border border-line bg-surface p-4 shadow-card">
                <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                  <div><button type="button" className="text-base font-semibold text-primary hover:underline" onClick={() => onOpen(c.name)}>{c.name}</button>
                    <p className="text-xs text-fg-muted">{c.start_date || c.end_date ? `${fmt(c.start_date)} → ${fmt(c.end_date)}` : "No dates set"} · target {c.target_pass_rate}%</p></div>
                  <span className="flex items-center gap-2"><Badge tone={STATUS_TONE[c.status]}>{c.signoff_date ? "Signed off" : c.status[0].toUpperCase() + c.status.slice(1)}</Badge></span>
                </div>
                <div className="mb-1 flex h-2.5 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${s.by_result.passed ?? 0} of ${s.total} passed`}>
                  {s.total > 0 && BAR.map(([k, col]) => (s.by_result[k] ? <span key={k} title={`${k.replace("_", " ")}: ${s.by_result[k]}`} style={{ width: `${(s.by_result[k] / s.total) * 100}%`, background: col }} /> : null))}
                </div>
                <p className="mb-3 text-xs text-fg-muted">{s.total} scenario{s.total === 1 ? "" : "s"} · {s.by_result.passed ?? 0} passed · {s.by_result.failed ?? 0} failed · {(s.by_result.not_run ?? 0) + (s.by_result.in_progress ?? 0)} to run · pass rate {s.pass_rate ?? "n/a"}%{s.overdue ? ` · ${s.overdue} overdue` : ""}{s.open_defects ? ` · ${s.open_defects} open defects` : ""}</p>
                {c.snapshot && c.signoff_date == null && c.status === "closed" && <p className="mb-2 text-xs text-fg-muted">When it closed: {c.snapshot.total} scenarios, pass rate {c.snapshot.pass_rate ?? "n/a"}%.</p>}
                <ul className="mb-3 space-y-1 text-xs">
                  {s.checks.map((x) => <li key={x.key} className="flex items-start gap-1.5"><span aria-hidden="true" className={x.ok ? "text-[#3e7a5c]" : "text-danger"}>{x.ok ? "✓" : "✗"}</span><span className={x.ok ? "text-fg" : "text-fg"}>{x.text}{x.detail ? <span className="text-fg-muted"> · {x.detail}</span> : null}</span></li>)}
                </ul>
                {(c.entry_criteria || c.exit_criteria) && <details className="mb-3 text-xs"><summary className="cursor-pointer text-primary">Entry and exit criteria</summary>
                  {c.entry_criteria && <p className="mt-1 whitespace-pre-wrap"><b>Entry:</b> {c.entry_criteria}</p>}{c.exit_criteria && <p className="mt-1 whitespace-pre-wrap"><b>Exit:</b> {c.exit_criteria}</p>}</details>}
                {c.signoff_date && <p className="mb-3 rounded-ctl bg-surface-2 px-3 py-2 text-xs">Signed off by <b>{c.signoff_by}</b> on {fmt(c.signoff_date)}{c.signoff_note ? `. ${c.signoff_note}` : ""}</p>}
                {canWrite && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="ghost" onClick={() => onOpen(c.name)}>Run tests</Button>
                    {!c.signoff_date && <Button onClick={() => setSign({ c, by: "", date: today(), note: "", exc: !s.exit_ok })}>Sign off…</Button>}
                    <Button variant="ghost" onClick={() => setCarry({ c, to: nextName(c), which: "not_passed", start: "", end: "" })}>Next cycle…</Button>
                    <Button variant="ghost" onClick={() => setEdit({ id: c.id, v: { name: c.name, status: c.status, start_date: c.start_date ?? "", end_date: c.end_date ?? "", entry_criteria: c.entry_criteria ?? "", exit_criteria: c.exit_criteria ?? "", target_pass_rate: String(c.target_pass_rate) } })}>Edit</Button>
                    {s.total === 0 && <Button variant="danger" onClick={() => call(() => api(`/projects/${projectId}/uat/cycles/${c.id}`, { method: "DELETE" }), "Cycle removed")}>Remove</Button>}
                  </div>
                )}
                {sign?.c.id === c.id && (
                  <div className="mt-3 space-y-2 rounded-ctl border border-line bg-surface-2 p-3">
                    {!s.exit_ok && <p className="text-xs text-danger">The exit criteria are not met. Signing off accepts the gaps above; say what was accepted and why.</p>}
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Label text="Signed off by (customer) *"><Input value={sign.by} onChange={(e) => setSign({ ...sign, by: e.target.value })} /></Label>
                      <Label text="Date *"><Input type="date" max={today()} value={sign.date} onChange={(e) => setSign({ ...sign, date: e.target.value })} /></Label>
                    </div>
                    <Label text={s.exit_ok ? "Note" : "Note (required) *"}><textarea rows={2} className="w-full rounded-ctl border border-line-strong px-2.5 py-1.5 text-sm" value={sign.note} onChange={(e) => setSign({ ...sign, note: e.target.value })} /></Label>
                    <div className="flex gap-2">
                      <Button disabled={sign.by.trim().length < 2 || (!s.exit_ok && !sign.note.trim())} onClick={async () => { if (await call(() => api(`/projects/${projectId}/uat/cycles/${c.id}/signoff`, { method: "POST", body: { signoff_by: sign.by, signoff_date: sign.date, note: sign.note || null, with_exceptions: !s.exit_ok } }), `${c.name} signed off`)) setSign(null); }}>{s.exit_ok ? "Sign off" : "Sign off with exceptions"}</Button>
                      <Button variant="ghost" onClick={() => setSign(null)}>Cancel</Button>
                    </div>
                  </div>
                )}
                {carry?.c.id === c.id && (
                  <div className="mt-3 space-y-2 rounded-ctl border border-line bg-surface-2 p-3">
                    <p className="text-xs text-fg-muted">The scenarios move to the next cycle as Not run. What they did in {c.name} stays in each one&apos;s run history, and {c.name} is closed with a snapshot of its results.</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Label text="Next cycle *"><Input value={carry.to} onChange={(e) => setCarry({ ...carry, to: e.target.value })} list={`cycles-${c.id}`} /><datalist id={`cycles-${c.id}`}>{data.cycles.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.name} />)}</datalist></Label>
                      <Label text="Which scenarios"><Select value={carry.which} onChange={(e) => setCarry({ ...carry, which: e.target.value as "not_passed" | "all" })}><option value="not_passed">Those that did not pass ({s.total - (s.by_result.passed ?? 0)})</option><option value="all">All of them, for a regression round ({s.total})</option></Select></Label>
                      <Label text="Starts"><Input type="date" value={carry.start} onChange={(e) => setCarry({ ...carry, start: e.target.value })} /></Label>
                      <Label text="Ends"><Input type="date" value={carry.end} onChange={(e) => setCarry({ ...carry, end: e.target.value })} /></Label>
                    </div>
                    <div className="flex gap-2">
                      <Button disabled={!carry.to.trim()} onClick={async () => { if (await call(() => api(`/projects/${projectId}/uat/cycles/${c.id}/carry`, { method: "POST", body: { to_name: carry.to, which: carry.which, start_date: carry.start || null, end_date: carry.end || null } }), `Moved to ${carry.to}`)) { setCarry(null); onOpen(carry.to); } }}>Start {carry.to || "the next cycle"}</Button>
                      <Button variant="ghost" onClick={() => setCarry(null)}>Cancel</Button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
