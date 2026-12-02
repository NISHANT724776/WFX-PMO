"use client";

import Link from "next/link";
import { ChevronLeft, ChevronRight, Mail, Paperclip, RefreshCw, Send, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { Skeleton } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { api, qs } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Item = { id: string; project_id: string | null; title: string; sub: string };
type Kpi = { key: string; group: string; label: string; value: number | null; total: number | null; pct: number | null; unit: "pct" | "count" | "pct_value"; hint: string; items: Item[]; note: string | null };
type PmRow = {
  project_id: string; project: string; project_name: string; status: string; customer: string; pm: string | null; pm_active: boolean; score: number;
  update: { status: string; sent_at: string | null; on_time: boolean; sent_by: string | null; files: number; closed: number; with_proof: number };
  review: { status: string; sent_at: string | null; reviewed_at: string | null; reviewed_by: string | null; in_time: boolean; comment: string | null; decision_open: boolean };
};
type Data = { week_start: string; week_end: string; logs_week: string; projects: number; statuses: Record<string, number>; pm_evaluation: PmRow[]; groups: Record<"team" | "mail" | "management" | "overall", Kpi[]> };
type Log = {
  id: string; kind: "customer_update" | "management_review"; customer: string; status: "draft" | "sent" | "reviewed"; note: string | null; sent_at: string | null; sent_by: string | null;
  recipients: string[]; attachments: number; reviewed_at: string | null; reviewed_by: string | null; review_comment: string | null; decision_open: boolean;
  summary: { totals: { closed: number; with_proof: number; slipped: number; next_week: number } } | null; mails: { total: number; sent: number; failed: number; not_configured: number };
};

const SECTIONS: { key: keyof Data["groups"]; title: string; hint: string; color: string }[] = [
  { key: "team", title: "Team is doing the work", hint: "Closures with proof, on time, and what is overdue", color: "#3e6b5c" },
  { key: "mail", title: "Mails are going out, with proof", hint: "The weekly customer update: sent on time, delivered, with files", color: "#2f5a7a" },
  { key: "management", title: "Management is doing its part", hint: "Reviews, escalations, notices read, decisions", color: "#5d5683" },
  { key: "overall", title: "Overall", hint: "Health, progress, milestones and escalations across the projects", color: "#4a6488" },
];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const shift = (s: string, days: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return iso(d); };
// green, amber or red for a share: below 60% red, below 90% amber
const tone = (k: Kpi) => k.unit !== "pct" || k.pct === null ? "" : k.key === "overdue" ? (k.pct <= 10 ? "text-success" : k.pct <= 25 ? "text-warning" : "text-danger") : k.pct >= 90 ? "text-success" : k.pct >= 60 ? "text-warning" : "text-danger";

/** Dashboard → KPIs: the project manager evaluation (the weekly customer update log and the management project review), the KPIs as a table, the delivery figures, and the weekly logs (send the customer update, review as management). */
export default function KpiBoard({ customer, extra }: { customer: string; extra?: React.ReactNode }) {
  const toast = useToast();
  const [week, setWeek] = useState(() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [logs, setLogs] = useState<{ week_start: string; items: Log[]; can_send: boolean; can_review: boolean } | null>(null);
  const [act, setAct] = useState<{ log: Log; mode: "send" | "review" } | null>(null);
  const [text, setText] = useState("");
  const [decision, setDecision] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setData(null); setErr(null);
    api<Data>(`/kpis${qs({ customer_id: customer || undefined, week })}`).then(setData).catch((e) => setErr(e instanceof Error ? e.message : "Could not load the KPIs"));
    api<NonNullable<typeof logs>>(`/kpis/weekly-logs${qs({ customer_id: customer || undefined, week: shift(week, -7) })}`).then(setLogs).catch(() => setLogs(null));
  }, [customer, week]);
  useEffect(() => { load(); }, [load]);

  async function draftNow() {
    setBusy(true);
    try { await api("/kpis/weekly-logs/draft", { method: "POST", body: { week: shift(week, -7), customer_id: customer || null } }); toast.success("Drafts ready. Check them, then send."); load(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not draft them"); } finally { setBusy(false); }
  }
  async function confirm() {
    if (!act) return;
    setBusy(true);
    try {
      if (act.mode === "send") { const r = await api<Log>(`/kpis/weekly-logs/${act.log.id}/send`, { method: "POST", body: { note: text.trim() || null } }); toast.success(`Sent to ${r.recipients.length} with ${r.attachments} file(s).`); }
      else { await api(`/kpis/weekly-logs/${act.log.id}/review`, { method: "POST", body: { comment: text.trim() || null, decision_open: decision } }); toast.success("Marked reviewed."); }
      setAct(null); setText(""); setDecision(false); load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "That did not work"); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-fg-muted">Week</span>
        <div className="inline-flex items-center rounded-ctl border border-line bg-surface">
          <button type="button" aria-label="Previous week" onClick={() => setWeek(shift(week, -7))} className="p-2 text-fg-muted hover:text-fg"><ChevronLeft className="size-4" /></button>
          <span className="min-w-44 text-center text-sm font-medium tabular">{fmt(week)} – {fmt(shift(week, 6))}</span>
          <button type="button" aria-label="Next week" onClick={() => setWeek(shift(week, 7))} className="p-2 text-fg-muted hover:text-fg"><ChevronRight className="size-4" /></button>
        </div>
        <button type="button" onClick={load} aria-label="Refresh" className="rounded-ctl p-2 text-fg-muted hover:bg-surface-2"><RefreshCw className="size-4" /></button>
        {data && <span className="text-xs text-fg-subtle">{data.projects} active project{data.projects === 1 ? "" : "s"} · mails and reviews are for the week of {fmt(data.logs_week)}, reported this week</span>}
      </div>

      {err ? <p role="alert" className="text-sm text-danger">{err}</p> : !data ? <Skeleton className="h-64" /> : <>
        {(data.statuses.DRAFT ?? 0) + (data.statuses.ON_HOLD ?? 0) > 0 && <p role="status" className="rounded-ctl border border-warning-line bg-warning-soft px-3 py-2 text-small text-warning">{Object.entries(data.statuses).map(([k, n]) => `${n} ${k.toLowerCase().replace("_", " ")}`).join(", ")}. All of them are counted here, but escalations and delay notices only run for Active projects: set a project to Active (Edit project) when its work starts.</p>}

        <section aria-label="Project manager evaluation">
          <h3 className="mb-0.5 text-h4 font-semibold text-fg">Project manager evaluation</h3>
          <p className="mb-2 text-xs text-fg-muted">Two criteria for the week of {fmt(data.logs_week)}, reported this week: 1. the weekly customer update log, sent by Tuesday with the proof; 2. the management project review, marked reviewed within 2 days.</p>
          <div className="overflow-x-auto rounded-card border border-line bg-surface">
            <table className="w-full min-w-[900px] text-sm">
              <thead><tr><th className="text-left">Project manager</th><th className="text-left">Project</th><th className="text-left">1. Weekly customer update log</th><th className="text-left">2. Management project review</th><th className="text-center">Score</th></tr></thead>
              <tbody>
                {data.pm_evaluation.length === 0 ? <tr><td colSpan={5} className="py-6 text-center text-fg-muted">No projects.</td></tr> : data.pm_evaluation.map((r) => (
                  <tr key={r.project_id} className="align-top">
                    <td>{r.pm ? <span className={cn("font-medium", !r.pm_active && "text-fg-muted line-through")} title={r.pm_active ? undefined : "This user is deactivated"}>{r.pm}</span> : <span className="text-warning">No owner set</span>}</td>
                    <td><Link href={`/projects/${r.project_id}`} className="font-medium text-fg hover:underline">{r.project}</Link><span className="block text-xs text-fg-muted">{r.customer} · {r.status.toLowerCase().replace("_", " ")}</span></td>
                    <td>
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", r.update.on_time ? "bg-success-soft text-success" : r.update.sent_at ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger")}>{r.update.on_time ? "Sent on time" : r.update.sent_at ? "Sent late" : r.update.status === "draft" ? "Draft, not sent" : "Not made"}</span>
                      {r.update.sent_at && <span className="block text-xs text-fg-muted">{fmt(r.update.sent_at.slice(0, 10))}{r.update.sent_by ? ` by ${r.update.sent_by}` : ""} · {r.update.files} proof file{r.update.files === 1 ? "" : "s"}</span>}
                      <span className="block text-xs text-fg-muted">{r.update.closed} closed, {r.update.with_proof} with proof</span>
                    </td>
                    <td>
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", r.review.in_time ? "bg-success-soft text-success" : r.review.reviewed_at ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger")}>{r.review.in_time ? "Reviewed in time" : r.review.reviewed_at ? "Reviewed late" : r.review.sent_at ? "Waiting for management" : r.review.status === "draft" ? "Draft, not sent" : "Not made"}</span>
                      {r.review.reviewed_at && <span className="block text-xs text-fg-muted">{fmt(r.review.reviewed_at.slice(0, 10))} by {r.review.reviewed_by}{r.review.decision_open ? " · decision open" : ""}</span>}
                      {r.review.comment && <span className="block max-w-72 truncate text-xs text-fg-muted" title={r.review.comment}>“{r.review.comment}”</span>}
                    </td>
                    <td className="text-center"><span className={cn("text-lg font-semibold tabular", r.score === 2 ? "text-success" : r.score === 1 ? "text-warning" : "text-danger")}>{r.score}/2</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-label="KPIs">
          <h3 className="mb-0.5 text-h4 font-semibold text-fg">KPIs</h3>
          <p className="mb-2 text-xs text-fg-muted">Click a row for the tasks, mails or reviews behind it.</p>
          <div className="overflow-x-auto rounded-card border border-line bg-surface">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr><th className="text-left">KPI</th><th className="text-right">Value</th><th className="text-right">Count</th><th className="text-left">How it is worked out</th></tr></thead>
              {SECTIONS.map((sec) => (
                <tbody key={sec.key}>
                  <tr><td colSpan={4} className="bg-surface-2 py-2 text-xs font-semibold uppercase tracking-wider" style={{ color: sec.color }}>{sec.title}</td></tr>
                  {data.groups[sec.key].map((k) => {
                    const main = k.unit === "pct" ? (k.pct === null ? "–" : `${k.pct}%`) : k.unit === "pct_value" ? (k.value === null ? "–" : `${k.value}%`) : String(k.value ?? 0);
                    const open = sel === k.key;
                    return [
                      <tr key={k.key} onClick={() => setSel(open ? null : k.key)} className={cn("cursor-pointer", open && "bg-brand-soft")}>
                        <td className="font-medium">{open ? "▾" : "▸"} {k.label}{k.note && <span className="block text-xs font-normal text-warning">{k.note}</span>}</td>
                        <td className={cn("text-right text-base font-semibold tabular", tone(k))}>{main}</td>
                        <td className="text-right tabular text-fg-muted">{k.unit === "pct" ? (k.total ? `${k.value} of ${k.total}` : "–") : k.unit === "count" ? "now" : ""}</td>
                        <td className="text-xs text-fg-muted">{k.hint}</td>
                      </tr>,
                      open && <tr key={`${k.key}-items`}><td colSpan={4} className="bg-surface-2/50">
                        {k.items.length === 0 ? <p className="py-2 text-sm text-fg-muted">Nothing to list.</p> : (
                          <ul className="max-h-72 divide-y divide-line overflow-y-auto">{k.items.map((i) => (
                            <li key={i.id} className="py-1.5 text-sm">{i.project_id && k.group !== "mail" ? <Link href={`/projects/${i.project_id}${k.key === "on_track" ? "" : `?tab=Plan&task=${i.id}`}`} className="font-medium text-fg hover:underline">{i.title}</Link> : <span className="font-medium text-fg">{i.title}</span>}<span className="block text-xs text-fg-muted">{i.sub}</span></li>
                          ))}</ul>
                        )}
                      </td></tr>,
                    ];
                  })}
                </tbody>
              ))}
            </table>
          </div>
        </section>
      </>}

      {extra && <section aria-label="Delivery and plans"><h3 className="mb-0.5 text-h4 font-semibold text-fg">Delivery and plans</h3><p className="mb-2 text-xs text-fg-muted">Overdue and planned work, broken down by the Group by above</p>{extra}</section>}

      <section aria-label="Weekly logs">
        <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
          <div><h3 className="text-h4 font-semibold text-fg">Weekly logs</h3><p className="text-xs text-fg-muted">Week of {logs ? fmt(logs.week_start) : "…"}: the customer update (sent by the PM, with the proof files) and the management review (marked reviewed by management)</p></div>
          {logs?.can_send && <Button size="sm" variant="secondary" loading={busy} onClick={() => void draftNow()}><RefreshCw className="size-4" aria-hidden="true" />Draft now</Button>}
        </div>
        {!logs ? <Skeleton className="h-20" /> : logs.items.length === 0 ? <p className="rounded-card border border-dashed border-line p-5 text-center text-sm text-fg-muted">No logs for that week yet. They are drafted every Monday at 09:00{logs.can_send ? ", or press Draft now" : ""}.</p> : (
          <ul className="grid gap-3 md:grid-cols-2">{logs.items.map((l) => (
            <li key={l.id} className="rounded-card border border-line bg-surface p-4 shadow-card">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><div className="flex items-center gap-1.5 text-sm font-semibold text-fg">{l.kind === "customer_update" ? <Mail className="size-4" aria-hidden="true" /> : <ShieldCheck className="size-4" aria-hidden="true" />}{l.kind === "customer_update" ? "Customer update" : "Management review"} · {l.customer}</div>
                  <div className="text-xs text-fg-muted">{l.summary ? `${l.summary.totals.closed} closed (${l.summary.totals.with_proof} with proof) · ${l.summary.totals.slipped} slipped · ${l.summary.totals.next_week} next week` : ""}</div></div>
                <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium", l.status === "reviewed" ? "bg-success-soft text-success" : l.status === "sent" ? "bg-info-soft text-info" : "bg-surface-2 text-fg-muted")}>{l.status}</span>
              </div>
              <div className="mt-2 space-y-0.5 text-xs text-fg-muted">
                {l.sent_at && <p>Sent {new Date(l.sent_at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} by {l.sent_by} to {l.recipients.length} · <Paperclip className="inline size-3" aria-hidden="true" /> {l.attachments} file(s) · {l.mails.sent} delivered{l.mails.not_configured ? `, ${l.mails.not_configured} waiting (no mail server)` : ""}{l.mails.failed ? `, ${l.mails.failed} failed` : ""}</p>}
                {l.reviewed_at && <p>Reviewed {fmt(l.reviewed_at.slice(0, 10))} by {l.reviewed_by}{l.review_comment ? `: "${l.review_comment}"` : ""}{l.decision_open ? " · decision open" : ""}</p>}
              </div>
              <div className="mt-3 flex gap-2">
                {l.status === "draft" && logs.can_send && <Button size="sm" onClick={() => { setAct({ log: l, mode: "send" }); setText(l.note ?? ""); }}><Send className="size-4" aria-hidden="true" />Send</Button>}
                {l.status === "sent" && l.kind === "management_review" && logs.can_review && <Button size="sm" onClick={() => { setAct({ log: l, mode: "review" }); setText(""); setDecision(false); }}><ShieldCheck className="size-4" aria-hidden="true" />Mark reviewed</Button>}
              </div>
            </li>
          ))}</ul>
        )}
      </section>

      {act && (
        <Dialog open onOpenChange={(o) => { if (!o && !busy) setAct(null); }}>
          <DialogContent title={act.mode === "send" ? `Send the ${act.log.kind === "customer_update" ? "customer update" : "management review"}` : "Mark the review done"} description={act.log.customer} className="max-w-lg">
            <div className="space-y-3">
              <label className="block text-small font-medium">{act.mode === "send" ? "A note at the top (optional)" : "Comment or decision"}<textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} className="mt-1 w-full rounded-ctl border border-line bg-surface px-2.5 py-1.5 text-small outline-none focus:border-brand" /></label>
              {act.mode === "send" ? <p className="text-xs text-fg-muted">{act.log.kind === "customer_update" ? "Goes to the customer's hierarchy team and the project owners, with a CSV of the closed tasks and their proof files (up to 15 files, 15 MB)." : "Goes to management on both sides, with a CSV of the closed tasks. Management is asked to mark it reviewed."}</p>
                : <label className="flex items-center gap-2 text-small"><input type="checkbox" checked={decision} onChange={(e) => setDecision(e.target.checked)} className="size-4 accent-[var(--brand)]" />A decision is still open (it is counted until it is taken)</label>}
              <div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={() => setAct(null)}>Cancel</Button><Button loading={busy} onClick={() => void confirm()}>{act.mode === "send" ? "Send" : "Mark reviewed"}</Button></div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
