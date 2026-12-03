"use client";

import { useCallback, useEffect, useState } from "react";
import RecordsTab from "@/components/delivery/RecordsTab";
import ExportButtons from "./ExportButtons";
import UatCycles, { type Cycles } from "./UatCycles";
import UatRunner from "./UatRunner";
import { Kpi } from "@/components/dash/parts";
import { Empty, ErrorBox } from "@/components/ui";
import { api, qs } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { today } from "@/lib/plan";
import { BY_SLUG } from "@/lib/records";

type Group = { name: string; total: number; passed: number; failed: number; blocked: number; retest: number; in_progress: number; not_run: number; pass_rate: number | null };
type Summary = {
  available: boolean; formula: string;
  scenarios: { total: number; by_result: Record<string, number>; pass_rate: number | null; executed_pct: number | null; to_do: number; overdue: number; by_module: Group[]; by_cycle: Group[] };
  defects: { total: number; open: number; closed: number; open_by_severity: Record<string, number>; overdue: number; oldest_open_days: number | null };
};
type Sub = "run" | "uat-scenarios" | "uat-defects" | "cycles";
const RESULTS: [string, string, string][] = [["passed", "Passed", "#3e7a5c"], ["failed", "Failed", "#a8403c"], ["blocked", "Blocked", "#5d5683"], ["retest", "Retest", "#b0843a"], ["in_progress", "In progress", "#2f5a7a"], ["not_run", "Not run", "#64748b"]];
const SUBS: [Sub, string][] = [["run", "Run tests"], ["uat-scenarios", "Scenarios"], ["uat-defects", "Defects"], ["cycles", "Cycles & sign-off"]];

/**
 * UAT the standard way: test cycles with entry and exit criteria and the customer's sign-off; a runner that walks the tester through each
 * scenario's steps and records Pass, Fail or Blocked (a failure raises its defect, every run is kept); scenarios and defects as lists with
 * bulk edit, import and export. The figures follow the cycle picked at the top.
 */
export default function UatTab({ projectId, onChanged, initialSub }: { projectId: string; onChanged: () => void; initialSub?: string }) {
  const { can } = useAuth();
  const canWrite = can("projects:write");
  const [cycle, setCycle] = useState("");
  const [sum, setSum] = useState<Summary | null>(null);
  const [cyc, setCyc] = useState<Cycles | null>(null);
  const [sub, setSub] = useState<Sub>(initialSub === "uat-defects" ? "uat-defects" : initialSub === "uat-scenarios" ? "uat-scenarios" : "run");
  const [preset, setPreset] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const load = useCallback(async () => {
    try {
      setError(null);
      const [s, c] = await Promise.all([api<Summary>(`/projects/${projectId}/uat/summary${qs({ as_of: today(), cycle: cycle || undefined })}`), api<Cycles>(`/projects/${projectId}/uat/cycles`)]);
      setSum(s); setCyc(c);
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to load"); }
  }, [projectId, cycle]);
  useEffect(() => { void load(); }, [load]);
  const changed = () => { void load(); setTick((t) => t + 1); onChanged(); };
  const S = sum?.scenarios, D = sum?.defects;
  const names = [...(cyc?.cycles.map((c) => c.name) ?? []), ...(cyc?.not_set_up ?? [])];
  const status = (n: string) => cyc?.cycles.find((c) => c.name === n);
  const listPreset = { ...preset, ...(cycle && sub === "uat-scenarios" ? { cycle } : {}) };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2"><div><h2 className="text-xl font-semibold text-primary">User acceptance testing</h2>
        <p className="text-xs text-fg-muted">Plan cycles, run the scenarios step by step, raise defects from failures, retest the fixes, and get each cycle signed off. Import a UAT sheet under Smart Import, or add scenarios here.</p></div><ExportButtons projectId={projectId} report="uat" name="uat-status" /></div>
      <ErrorBox message={error} />

      {names.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Test cycle">
          <span className="mr-1 text-xs font-medium text-fg-muted">Cycle</span>
          {["", ...names].map((n) => { const c = n ? status(n) : null; return (
            <button key={n || "all"} type="button" role="tab" aria-selected={cycle === n} onClick={() => setCycle(n)}
              className={cn("rounded-full border px-3 py-1 text-xs transition-colors", cycle === n ? "border-brand bg-brand text-brand-on" : "border-line bg-surface text-fg hover:border-line-strong")}>
              {n || "All cycles"}{c ? <span className={cn("ml-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle", c.signoff_date ? "bg-[#3e7a5c]" : c.status === "active" ? "bg-[#2f5a7a]" : "bg-fg-subtle")} /> : null}
            </button>); })}
        </div>
      )}

      {sum && S && D && (sum.available ? (
        <div className="mb-4">
          <div className="mb-2 grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-10">
            <Kpi value={S.pass_rate === null ? "n/a" : `${S.pass_rate}%`} label="Pass rate" sub={`${S.by_result.passed ?? 0} of ${S.total}`} color="#3e7a5c" />
            <Kpi value={S.executed_pct === null ? "n/a" : `${S.executed_pct}%`} label="Executed" sub="passed or failed" />
            {RESULTS.map(([k, l, c]) => <Kpi key={k} value={S.by_result[k] ?? 0} label={l} color={c} onClick={() => { setSub("uat-scenarios"); setPreset({ result: k }); }} active={sub === "uat-scenarios" && preset.result === k} />)}
            <Kpi value={S.overdue} label="Overdue to run" color={S.overdue ? "#a8403c" : "#3e7a5c"} sub="planned date passed" onClick={() => setSub("run")} />
            <Kpi value={D.open} label="Open defects" color={D.open ? "#a8403c" : "#3e7a5c"} onClick={() => { setSub("uat-defects"); setPreset({}); }} sub={D.open ? `${D.open_by_severity.critical} critical · ${D.open_by_severity.high} high` : undefined} />
          </div>
          {S.by_module.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-primary">Results by module{cycle ? "" : " and cycle"}</summary>
              <div className="mt-2 grid gap-4 md:grid-cols-2">
                {([["Module", S.by_module], ...(cycle ? [] : [["UAT cycle", S.by_cycle]])] as [string, Group[]][]).map(([title, rows]) => (
                  <table key={title} className="w-full text-left"><thead className="border-b border-line-strong uppercase text-fg-muted"><tr><th className="py-1">{title}</th><th>Total</th><th>Passed</th><th>Failed</th><th>Blocked</th><th>Retest</th><th>Pass %</th></tr></thead>
                    <tbody>{rows.map((g) => <tr key={g.name} className="border-b border-line"><td className="py-1 pr-2">{g.name}</td><td>{g.total}</td><td>{g.passed}</td><td>{g.failed}</td><td>{g.blocked}</td><td>{g.retest}</td><td>{g.pass_rate ?? "n/a"}</td></tr>)}</tbody></table>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-fg-muted">{sum.formula}</p>
            </details>
          )}
        </div>
      ) : <div className="mb-4"><Empty>No UAT scenarios or defects yet{cycle ? ` in ${cycle}` : ""}. Add a scenario under Scenarios, or import a UAT sheet under Smart Import.</Empty></div>)}

      <div className="mb-3 inline-flex max-w-full overflow-x-auto rounded-lg bg-surface-2 p-0.5" role="tablist" aria-label="UAT">
        {SUBS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={sub === k} onClick={() => { setSub(k); setPreset({}); }} className={`whitespace-nowrap px-3 py-1 text-sm transition-colors duration-150 ${sub === k ? "rounded-ctl bg-surface font-medium text-primary shadow-sm" : "rounded-ctl text-fg-muted hover:text-fg"}`}>
            {l} <span className="text-fg-subtle">{k === "run" ? S?.to_do ?? "" : k === "uat-scenarios" ? S?.total ?? "" : k === "uat-defects" ? D?.open ?? "" : cyc?.cycles.length ?? ""}</span>
          </button>
        ))}
      </div>
      {sub === "run" && <UatRunner key={`${cycle}-${tick}`} projectId={projectId} cycle={cycle} canWrite={canWrite} onChanged={changed} />}
      {(sub === "uat-scenarios" || sub === "uat-defects") && <RecordsTab key={`${sub}-${cycle}-${JSON.stringify(preset)}`} projectId={projectId} cfg={BY_SLUG_UAT[sub]} preset={listPreset} onChanged={changed} />}
      {sub === "cycles" && cyc && <UatCycles projectId={projectId} data={cyc} canWrite={canWrite} onChanged={changed} onOpen={(n) => { setCycle(n); setSub("run"); }} />}
    </div>
  );
}

const BY_SLUG_UAT = { "uat-scenarios": BY_SLUG["uat-scenarios"], "uat-defects": BY_SLUG["uat-defects"] };
