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
type Data = { week_start: string; week_end: string; logs_week: string; projects: number; groups: Record<"team" | "mail" | "management" | "overall", Kpi[]> };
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

function Tile({ k, color, on, onClick }: { k: Kpi; color: string; on: boolean; onClick: () => void }) {
  const main = k.unit === "pct" ? (k.pct === null ? "–" : `${k.pct}%`) : k.unit === "pct_value" ? (k.value === null ? "–" : `${k.value}%`) : String(k.value ?? 0);
  return (
    <button type="button" onClick={onClick} aria-pressed={on} title={k.hint} className={cn("wfx-tile relative overflow-hidden p-4 text-left", on && "ring-2 ring-brand/40")}>
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1" style={{ background: color }} />
      <span className="block text-xs font-medium text-fg-muted">{k.label}</span>
      <span className={cn("mt-1 block text-3xl font-semibold tabular leading-none", tone(k))}>{main}</span>
      <span className="mt-1 block text-[11px] text-fg-subtle">{k.unit === "pct" ? (k.total ? `${k.value} of ${k.total}` : "nothing to count yet") : k.unit === "count" ? "now" : "of 100%"}</span>
      {k.note && <span className="mt-0.5 block truncate text-[11px] text-warning" title={k.note}>{k.note}</span>}
    </button>
  );
}

/** Dashboard → KPIs: four structured groups of key figures for one week, the delivery figures, and the weekly logs (send the customer update, review as management). */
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

  const all = data ? Object.values(data.groups).flat() : [];
  const picked = all.find((k) => k.key === sel) ?? null;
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

      {err ? <p role="alert" className="text-sm text-danger">{err}</p> : !data ? <div className="grid gap-3 md:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div> : SECTIONS.map((s) => (
        <section key={s.key} aria-label={s.title}>
          <h3 className="mb-0.5 text-h4 font-semibold text-fg">{s.title}</h3>
          <p className="mb-2 text-xs text-fg-muted">{s.hint}</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{data.groups[s.key].map((k) => <Tile key={k.key} k={k} color={s.color} on={sel === k.key} onClick={() => setSel(sel === k.key ? null : k.key)} />)}</div>
          {picked && picked.group === s.key && (
            <div className="mt-3 rounded-card border border-line bg-surface p-4 shadow-card">
              <div className="mb-2 flex items-baseline justify-between gap-2"><h4 className="text-sm font-semibold text-primary">{picked.label}</h4><button type="button" onClick={() => setSel(null)} className="text-xs text-fg-muted underline">Close</button></div>
              <p className="mb-2 text-xs text-fg-muted">How it is worked out: {picked.hint}.</p>
              {picked.items.length === 0 ? <p className="text-sm text-fg-muted">Nothing to list.</p> : (
                <ul className="max-h-80 divide-y divide-line overflow-y-auto">{picked.items.map((i) => (
                  <li key={i.id} className="py-1.5 text-sm">{i.project_id && picked.group !== "mail" ? <Link href={`/projects/${i.project_id}${picked.key === "on_track" ? "" : `?tab=Plan&task=${i.id}`}`} className="font-medium text-fg hover:underline">{i.title}</Link> : <span className="font-medium text-fg">{i.title}</span>}<span className="block text-xs text-fg-muted">{i.sub}</span></li>
                ))}</ul>
              )}
            </div>
          )}
        </section>
      ))}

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
