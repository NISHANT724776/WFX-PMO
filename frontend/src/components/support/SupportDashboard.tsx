"use client";

import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { ISSUE_TYPE, TEAM, type Dashboard, type IssueType, type RaisedBy, type Team } from "@/lib/support";

/** What a click on a number filters the task table to. */
export type DashFilter = { label: string; issue_types?: IssueType[]; raised_by?: RaisedBy; pending_with?: "tech" | "support"; assigned_team?: Team; status?: "open"; all?: boolean };
const TECH_BUGS: IssueType[] = ["bug", "performance"];
const TECH_NEW: IssueType[] = ["new_development", "ccr", "product_improvement", "alert_improvement"];

function N({ n, f, tone, onPick }: { n: number; f: DashFilter; tone?: string; onPick: (f: DashFilter) => void }) {
  return <button type="button" disabled={!n} onClick={() => onPick(f)} className={cn("w-full rounded px-2 py-1 text-center tabular font-semibold transition-colors enabled:hover:bg-brand-soft", n ? tone ?? "text-info" : "text-fg-subtle")}>{n}</button>;
}

/** The support dashboard: issues pending with the tech team by who raised them, new client issues, what waits on support, and issues by type per team. */
export default function SupportDashboard({ customerId, tick, onPick }: { customerId?: string; tick: number; onPick: (f: DashFilter) => void }) {
  const [d, setD] = useState<Dashboard | null>(null);
  const [scope, setScope] = useState<"open" | "all">("open");
  useEffect(() => {
    const p = new URLSearchParams({ scope });
    if (customerId) p.set("customer_id", customerId);
    api<Dashboard>(`/support/dashboard?${p}`).then(setD).catch(() => setD(null));
  }, [customerId, scope, tick]);
  if (!d) return <Skeleton className="mb-5 h-40" />;

  const th = "border border-line bg-surface-2 px-3 py-2 text-caption font-semibold text-fg-muted";
  const td = "border border-line px-1 py-1";
  const lbl = "border border-line px-3 py-2 text-small font-medium";
  return (
    <section className="mb-5 rounded-card border border-line bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-body font-semibold">Support dashboard</h2>
        <span className="text-small text-fg-muted">{d.total_open} open issue{d.total_open === 1 ? "" : "s"}. Click a number to see those issues below.</span>
        <div role="tablist" aria-label="Count" className="ml-auto inline-flex rounded-ctl border border-line bg-surface-2 p-0.5 text-caption">
          {(["open", "all"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={scope === k} onClick={() => setScope(k)} className={cn("rounded-md px-3 py-1 font-medium", scope === k ? "bg-brand text-brand-on" : "text-fg-muted")}>{k === "open" ? "Open issues" : "All issues"}</button>)}
        </div>
      </div>
      <div className="grid gap-4 2xl:grid-cols-[minmax(0,0.75fr)_minmax(0,1.6fr)]">
        <table className="w-full max-w-3xl border-collapse self-start text-small">
          <thead><tr><th className={cn(th, "text-left")}>Pending</th><th className={th}>Raised by clients</th><th className={th}>Raised by IMPL</th></tr></thead>
          <tbody>
            <tr><td className={lbl}>Bug / performance issues pending with the tech team</td><td className={td}><N onPick={onPick} n={d.tech_bugs.client} f={{ label: "Bug/performance with tech, raised by clients", issue_types: TECH_BUGS, pending_with: "tech", raised_by: "client" }} /></td><td className={td}><N onPick={onPick} n={d.tech_bugs.impl} f={{ label: "Bug/performance with tech, raised by IMPL", issue_types: TECH_BUGS, pending_with: "tech", raised_by: "impl" }} /></td></tr>
            <tr><td className={lbl}>New development / unplanned issues pending with the tech team</td><td className={td}><N onPick={onPick} n={d.tech_new.client} f={{ label: "New dev/unplanned with tech, raised by clients", issue_types: TECH_NEW, pending_with: "tech", raised_by: "client" }} /></td><td className={td}><N onPick={onPick} n={d.tech_new.impl} f={{ label: "New dev/unplanned with tech, raised by IMPL", issue_types: TECH_NEW, pending_with: "tech", raised_by: "impl" }} /></td></tr>
            <tr><td className={lbl}>Client&rsquo;s new issues arrived (not started)</td><td className={td}><N onPick={onPick} n={d.client_new} tone="text-warning" f={{ label: "New client issues", raised_by: "client", status: "open" }} /></td><td className="border border-line bg-surface-2" /></tr>
            <tr><td className={lbl}>Issues pending with the support team</td><td className={td} colSpan={2}><N onPick={onPick} n={d.pending_support} tone="text-danger" f={{ label: "Pending with the support team", pending_with: "support" }} /></td></tr>
          </tbody>
        </table>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-small">
            <thead><tr><th className={cn(th, "text-left")}>Issues assigned to</th>{(Object.keys(ISSUE_TYPE) as IssueType[]).map((k) => <th key={k} className={cn(th, "whitespace-nowrap")}>{ISSUE_TYPE[k]}</th>)}<th className={th}>Total</th></tr></thead>
            <tbody>
              {(["impl", "support"] as Team[]).map((team) => {
                const row = d.matrix[team];
                const total = Object.values(row).reduce((a, b) => a + b, 0);
                return (
                  <tr key={team}>
                    <td className={cn(lbl, "whitespace-nowrap", team === "impl" ? "bg-info-soft" : "bg-success-soft")}>{TEAM[team]}</td>
                    {(Object.keys(ISSUE_TYPE) as IssueType[]).map((k) => <td key={k} className={td}><N onPick={onPick} n={row[k]} f={{ label: `${TEAM[team]} · ${ISSUE_TYPE[k]}`, issue_types: [k], assigned_team: team, all: scope === "all" }} /></td>)}
                    <td className={td}><N onPick={onPick} n={total} f={{ label: `${TEAM[team]} · every type`, assigned_team: team, all: scope === "all" }} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
