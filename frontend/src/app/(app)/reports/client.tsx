"use client";

import { Download, FileText } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { FormField, Input } from "@/components/ui/form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/navigation";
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

type EffortRow = { project_code: string; project: string; customer: string | null; person: string; month: string; hours: number; man_days: number };
type EffortRes = { from: string; to: string; rows: EffortRow[]; total_hours: number; total_md: number };
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const num = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 1 });
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

/** Time logged per project, person and month over a date range, in hours and man-days; the Excel adds a sheet by project with every effort KPI. */
function EffortReport() {
  const toast = useToast();
  const [from, setFrom] = useState(() => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth() - 2, 1)); });
  const [to, setTo] = useState(() => ymd(new Date()));
  const [res, setRes] = useState<EffortRes | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const bad = !from || !to || from > to;
  const q = useMemo(() => new URLSearchParams({ from, to }).toString(), [from, to]);
  const load = useCallback(async () => { if (bad) return; try { setErr(null); setRes(null); setRes(await api<EffortRes>(`/reports/effort?${q}`)); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the effort report"); } }, [q, bad]);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <FormField label="From" className="w-44"><Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></FormField>
        <FormField label="To" className="w-44" error={bad && from && to ? "The end is before the start." : null}><Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></FormField>
        <div className="ml-auto flex flex-col items-end gap-1">
          <Button variant="secondary" disabled={bad} onClick={() => void downloadFile(`/reports/effort.xlsx?${q}`, "effort.xlsx").catch((e) => toast.error(e instanceof Error ? e.message : "Export failed"))}><Download className="size-4" aria-hidden />Download Excel</Button>
          <span className="text-caption text-fg-subtle">Two sheets: hours by person and month, and by project with every effort KPI.</span>
        </div>
      </div>
      {bad ? null : err ? <ErrorState description={err} onRetry={() => void load()} /> : !res ? <Skeleton className="h-64 w-full" /> : res.rows.length === 0 ? <EmptyState title="No time logged in these dates" description="Pick a wider range, or check that people are logging their time." /> : (
        <div className="overflow-x-auto rounded-card border-[1.5px] border-card-edge bg-surface shadow-card">
          <table className="w-full min-w-[40rem] text-left">
            <thead><tr className="border-b border-line text-small text-fg-muted"><th className="p-3 font-medium">Project</th><th className="p-3 font-medium">Person</th><th className="p-3 font-medium">Month</th><th className="p-3 text-right font-medium">Hours</th><th className="p-3 text-right font-medium">Man-days</th></tr></thead>
            <tbody className="divide-y divide-line">
              {res.rows.map((r, i) => (
                <tr key={`${r.project_code}|${r.person}|${r.month}|${i}`} className="transition-colors hover:bg-surface-2">
                  <td className="p-3"><div className="font-medium text-fg">{r.project_code} · {r.project}</div><div className="text-small text-fg-muted">{r.customer ?? "—"}</div></td>
                  <td className="p-3">{r.person}</td>
                  <td className="p-3 whitespace-nowrap">{monthName(r.month)}</td>
                  <td className="p-3 text-right tabular-nums">{num(r.hours)}</td>
                  <td className="p-3 text-right tabular-nums">{num(r.man_days)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="border-t-2 border-line font-semibold text-fg"><td className="p-3" colSpan={3}>Total, {fmt(res.from)} to {fmt(res.to)}</td><td className="p-3 text-right tabular-nums">{num(res.total_hours)}</td><td className="p-3 text-right tabular-nums">{num(res.total_md)}</td></tr></tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

/** How every project is doing, in one table: filter it, download it, or open a printable status report for any one project. */
export default function ReportsPage() {
  const toast = useToast();
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [health, setHealth] = useState("");
  const [status, setStatus] = useState("");
  const [tab, setTab] = useState("portfolio");
  const qs = useMemo(() => new URLSearchParams({ ...(health ? { health } : {}), ...(status ? { status } : {}) }).toString(), [health, status]);
  const load = useCallback(async () => { try { setErr(null); setRes(await api<Res>(`/reports/portfolio${qs ? `?${qs}` : ""}`)); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the report"); } }, [qs]);
  useEffect(() => { void load(); }, [load]);

  const chip = (k: string, label: string, n: number, tone: string) => (
    <button type="button" key={k} onClick={() => setHealth(health === k ? "" : k)} aria-pressed={health === k} className={cn("wfx-tile flex items-center gap-2 rounded-full px-4 py-2 text-small font-medium transition-shadow", tone, health === k && "shadow-glow ring-2 ring-primary")}>{label}<b className="text-body">{n}</b></button>
  );
  return (
    <PageContainer title="Reports" description="How every project you can open is doing, as of today, and the effort logged on them. Filter, download, or open a status report to print."
      actions={tab !== "portfolio" ? undefined : <Button variant="secondary" onClick={() => void downloadFile(`/reports/portfolio.xlsx${qs ? `?${qs}` : ""}`, "portfolio.xlsx").catch((e) => toast.error(e instanceof Error ? e.message : "Export failed"))}><Download className="size-4" aria-hidden />Download Excel</Button>}>
      <Tabs value={tab} onValueChange={setTab}>
      <TabsList aria-label="Reports"><TabsTrigger value="portfolio">Portfolio report</TabsTrigger><TabsTrigger value="effort">Effort report</TabsTrigger></TabsList>
      <TabsContent value="effort"><EffortReport /></TabsContent>
      <TabsContent value="portfolio">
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
      </TabsContent>
      </Tabs>
    </PageContainer>
  );
}
