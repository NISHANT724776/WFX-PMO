"use client";

import { Download, FileText } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api, downloadFile } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Row = { id: string; code: string; name: string; customer: string | null; status: string; owner: string | null; go_live: string | null; health: "green" | "amber" | "red"; progress: number; total: number; done: number; late: number; due_soon: number; open_risks: number; reasons: string[] };
type Res = { as_of: string; items: Row[]; totals: { projects: number; red: number; amber: number; green: number; late_tasks: number } };
const H = { green: ["On track", "bg-success-soft text-success"], amber: ["At risk", "bg-warning-soft text-warning"], red: ["Late", "bg-danger-soft text-danger"] } as const;
const STATUSES = ["ACTIVE", "DRAFT", "ON_HOLD", "CLOSED"];

/** How every project is doing, in one table: filter it, download it, or open a printable status report for any one project. */
export default function ReportsPage() {
  const toast = useToast();
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [health, setHealth] = useState("");
  const [status, setStatus] = useState("");
  const qs = useMemo(() => new URLSearchParams({ ...(health ? { health } : {}), ...(status ? { status } : {}) }).toString(), [health, status]);
  const load = useCallback(async () => { try { setErr(null); setRes(await api<Res>(`/reports/portfolio${qs ? `?${qs}` : ""}`)); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the report"); } }, [qs]);
  useEffect(() => { void load(); }, [load]);

  const chip = (k: string, label: string, n: number, tone: string) => (
    <button type="button" key={k} onClick={() => setHealth(health === k ? "" : k)} aria-pressed={health === k} className={cn("wfx-tile flex items-center gap-2 rounded-full px-4 py-2 text-small font-medium transition-shadow", tone, health === k && "shadow-glow ring-2 ring-primary")}>{label}<b className="text-body">{n}</b></button>
  );
  return (
    <PageContainer title="Reports" description="How every project you can open is doing, as of today. Filter it, download it, or open a status report to print."
      actions={<Button variant="secondary" onClick={() => void downloadFile(`/reports/portfolio.xlsx${qs ? `?${qs}` : ""}`, "portfolio.xlsx").catch((e) => toast.error(e instanceof Error ? e.message : "Export failed"))}><Download className="size-4" aria-hidden />Download Excel</Button>}>
      {err ? <ErrorState description={err} onRetry={() => void load()} /> : !res ? <Skeleton className="h-64 w-full" /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {chip("red", "Late", res.totals.red, "bg-danger-soft text-danger")}{chip("amber", "At risk", res.totals.amber, "bg-warning-soft text-warning")}{chip("green", "On track", res.totals.green, "bg-success-soft text-success")}
            <select aria-label="Project status" value={status} onChange={(e) => setStatus(e.target.value)} className="ml-auto h-10 rounded-ctl border-[1.5px] border-line-strong bg-surface px-3 text-body"><option value="">Any status</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase())}</option>)}</select>
          </div>
          {res.items.length === 0 ? <EmptyState title="No projects match" description="Clear a filter to see more." /> : (
            <div className="overflow-x-auto rounded-card border-[1.5px] border-card-edge bg-surface shadow-card">
              <table className="w-full min-w-[56rem] text-left">
                <thead><tr className="border-b border-line text-small text-fg-muted"><th className="p-3 font-medium">Project</th><th className="p-3 font-medium">Health</th><th className="p-3 font-medium">Progress</th><th className="p-3 text-right font-medium">Late</th><th className="p-3 text-right font-medium">Due in 14 d</th><th className="p-3 text-right font-medium">Risks</th><th className="p-3 font-medium">Go-live</th><th className="p-3" /></tr></thead>
                <tbody className="divide-y divide-line">
                  {res.items.map((r) => (
                    <tr key={r.id} className="align-top transition-colors hover:bg-surface-2">
                      <td className="p-3"><Link href={`/projects/${r.id}`} className="font-medium text-primary hover:underline">{r.code} · {r.name}</Link><div className="text-small text-fg-muted">{r.customer ?? "—"}{r.owner ? ` · ${r.owner}` : " · no owner"}</div></td>
                      <td className="p-3"><span className={cn("inline-block rounded-full px-3 py-1 text-small font-medium", H[r.health][1])}>{H[r.health][0]}</span><div className="mt-1 max-w-56 text-caption text-fg-subtle">{r.reasons[0]}</div></td>
                      <td className="p-3"><div className="flex items-center gap-2"><div className="h-2 w-24 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-primary" style={{ width: `${r.progress}%` }} /></div><span className="text-small tabular-nums">{r.progress}%</span></div><div className="text-caption text-fg-subtle">{r.done} of {r.total} tasks</div></td>
                      <td className={cn("p-3 text-right tabular-nums", r.late && "font-semibold text-danger")}>{r.late}</td>
                      <td className="p-3 text-right tabular-nums">{r.due_soon}</td>
                      <td className="p-3 text-right tabular-nums">{r.open_risks}</td>
                      <td className="p-3 text-small">{r.go_live ? fmt(r.go_live) : <Badge tone="neutral">not set</Badge>}</td>
                      <td className="p-3 text-right"><Link href={`/reports/${r.id}`} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-3 py-1.5 text-small font-medium hover:bg-surface-3"><FileText className="size-3.5" aria-hidden />Status report</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </PageContainer>
  );
}
