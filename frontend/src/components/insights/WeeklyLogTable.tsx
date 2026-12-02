"use client";

import Link from "next/link";
import { useState } from "react";
import { downloadFile } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type File = { id: string; name: string; project_id: string };
type Closed = { id: string; title: string; project_id: string; project: string; closed_on: string; on_time: boolean | null; remarks: string | null; by: string; people: string[]; proof: boolean; files_list: File[] };
type Mail = { log_id: string | null; status: string; sent_at: string | null; remarks: string | null; recipients: string[]; attachments: number; reviewed_by?: string | null; reviewed_at?: string | null; decision_open?: boolean };
export type WeeklyRow = {
  customer_id: string; customer: string; projects: { id: string; code: string }[];
  tasks: { milestone: string; count: number; items: Closed[] }[]; closed: number; with_proof: number;
  teams: { name: string; side: "wfx" | "customer"; where: string }[]; management: { name: string; side: "wfx" | "customer" }[]; files: File[];
  team_mail: Mail; management_mail: Mail;
};
export type WeeklyTableData = { week_start: string; week_end: string; rows: WeeklyRow[]; customers: number; update_sent: number; review_sent: number; review_done: number };

const SIDE = { wfx: "bg-brand-soft text-brand", customer: "bg-warning-soft text-warning" } as const;
const chip = (side: "wfx" | "customer") => cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", SIDE[side]);
const getFile = (f: File) => downloadFile(`/projects/${f.project_id}/attachments/${f.id}/download`, f.name);

function Status({ m, review }: { m: Mail; review?: boolean }) {
  const [txt, tone] = m.status === "reviewed" ? ["Reviewed", "bg-success-soft text-success"] : m.sent_at ? [review ? "Sent, waiting for review" : "Sent", review ? "bg-warning-soft text-warning" : "bg-success-soft text-success"] : m.status === "draft" ? ["Draft, not sent", "bg-danger-soft text-danger"] : ["Not made", "bg-danger-soft text-danger"];
  return <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", tone)}>{txt}</span>;
}

function Attachments({ m, files, label }: { m: Mail; files: File[]; label: string }) {
  if (!m.sent_at || !m.log_id) return <p className="text-[11px] text-fg-subtle">No mail sent, so nothing attached.</p>;
  return (
    <div className="space-y-0.5">
      <p className="text-[11px] font-medium text-fg-muted">Mail attachments ({m.attachments})</p>
      <button type="button" onClick={() => downloadFile(`/kpis/weekly-logs/${m.log_id}/csv`, `${label}.csv`)} className="block max-w-full truncate text-left text-xs text-brand hover:underline">📄 {label}.csv</button>
      {files.slice(0, 14).map((f) => <button key={f.id} type="button" onClick={() => getFile(f)} className="block max-w-full truncate text-left text-xs text-brand hover:underline" title={f.name}>📎 {f.name}</button>)}
    </div>
  );
}

/** Customer | Tasks | Team | Management for one week: what was closed, which teams sent the customer update (with its remarks and attachments) and whether management reviewed it. */
export default function WeeklyLogTable({ data, focus, onWeek }: { data: WeeklyTableData; focus: "update" | "review"; onWeek: (d: number) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="rounded-card border border-line bg-surface p-4 shadow-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-primary">
          {focus === "update" ? `Weekly customer update log · sent for ${data.update_sent} of ${data.customers} customers` : `Management project review · ${data.review_done} reviewed of ${data.review_sent} sent`}
        </h3>
        <div className="flex items-center gap-1 text-xs">
          <button type="button" onClick={() => onWeek(-7)} className="rounded-ctl border border-line px-2 py-1 hover:bg-surface-2" aria-label="Previous week">‹</button>
          <span className="px-1 font-medium text-fg">Week {fmt(data.week_start)} – {fmt(data.week_end)}</span>
          <button type="button" onClick={() => onWeek(7)} className="rounded-ctl border border-line px-2 py-1 hover:bg-surface-2" aria-label="Next week">›</button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1000px] text-sm">
          <thead><tr>
            <th className="w-[16%] text-left">Customer</th><th className="w-[28%] text-left">Tasks</th>
            <th className={cn("w-[28%] text-left", focus === "update" && "text-brand")}>Team</th><th className={cn("w-[28%] text-left", focus === "review" && "text-brand")}>Management</th>
          </tr></thead>
          <tbody>
            {data.rows.length === 0 ? <tr><td colSpan={4} className="py-6 text-center text-fg-muted">No customers with open projects.</td></tr> : data.rows.map((r) => (
              <tr key={r.customer_id} className="align-top">
                <td>
                  <span className="block font-semibold text-fg">{r.customer}</span>
                  <span className="mt-0.5 flex flex-wrap gap-1">{r.projects.map((p) => <Link key={p.id} href={`/projects/${p.id}`} className="text-[11px] text-fg-muted hover:underline">{p.code}</Link>)}</span>
                </td>
                <td>
                  <span className="block text-xs text-fg-muted">{r.closed} closed · {r.with_proof} with remarks and files</span>
                  {r.tasks.length === 0 ? <p className="mt-1 text-xs text-fg-subtle">Nothing closed that week.</p> : r.tasks.map((g) => {
                    const k = `${r.customer_id}:${g.milestone}`;
                    return (
                      <div key={k} className="mt-1">
                        <button type="button" onClick={() => setOpen(open === k ? null : k)} className="text-left text-sm font-medium text-fg hover:underline">{open === k ? "▾" : "▸"} {g.milestone} <span className="text-fg-muted">({g.count})</span></button>
                        {open === k && <ul className="ml-3 mt-1 space-y-1.5 border-l border-line pl-2">{g.items.map((t) => (
                          <li key={t.id} className="text-xs">
                            <Link href={`/projects/${t.project_id}?tab=Plan&task=${t.id}`} className="font-medium text-fg hover:underline">{t.title}</Link>
                            <span className="block text-fg-muted">{t.project} · closed {fmt(t.closed_on)} by {t.by}{t.on_time === false ? " · late" : ""}</span>
                            {t.remarks && <span className="block text-fg-muted">“{t.remarks}”</span>}
                            {t.files_list.map((f) => <button key={f.id} type="button" onClick={() => getFile(f)} className="block truncate text-brand hover:underline">📎 {f.name}</button>)}
                          </li>
                        ))}</ul>}
                      </div>
                    );
                  })}
                </td>
                <td className={cn(focus === "update" && "bg-brand-soft/30")}>
                  <span className="flex flex-wrap gap-1">{r.teams.length === 0 ? <span className="text-xs text-warning">No team set</span> : r.teams.map((t) => <span key={`${t.side}${t.name}`} className={chip(t.side)} title={t.where}>{t.side === "wfx" ? "WFX" : "Client"} · {t.name}</span>)}</span>
                  <div className="mt-2 flex flex-wrap items-center gap-2"><Status m={r.team_mail} />{r.team_mail.sent_at && <span className="text-[11px] text-fg-muted">{fmt(r.team_mail.sent_at.slice(0, 10))} · to {r.team_mail.recipients.length}</span>}</div>
                  <p className="mt-1 text-xs"><span className="font-medium text-fg-muted">Remarks: </span>{r.team_mail.remarks || <span className="text-fg-subtle">none</span>}</p>
                  <div className="mt-1"><Attachments m={r.team_mail} files={r.files} label={`update-${r.customer}`} /></div>
                </td>
                <td className={cn(focus === "review" && "bg-brand-soft/30")}>
                  <span className="flex flex-wrap gap-1">{r.management.length === 0 ? <span className="text-xs text-warning">No management set</span> : r.management.map((m) => <span key={`${m.side}${m.name}`} className={chip(m.side)}>{m.side === "wfx" ? "WFX" : "Client"} · {m.name}</span>)}</span>
                  <div className="mt-2 flex flex-wrap items-center gap-2"><Status m={r.management_mail} review />{r.management_mail.reviewed_at && <span className="text-[11px] text-fg-muted">{fmt(r.management_mail.reviewed_at.slice(0, 10))} by {r.management_mail.reviewed_by}{r.management_mail.decision_open ? " · decision open" : ""}</span>}</div>
                  <p className="mt-1 text-xs"><span className="font-medium text-fg-muted">Remarks: </span>{r.management_mail.remarks || <span className="text-fg-subtle">none</span>}</p>
                  <div className="mt-1"><Attachments m={r.management_mail} files={r.files} label={`review-${r.customer}`} /></div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-fg-subtle">Weekly logs are drafted, sent and reviewed in the KPIs below (Weekly logs). Blue chips are WFX, amber chips are the client.</p>
    </div>
  );
}
