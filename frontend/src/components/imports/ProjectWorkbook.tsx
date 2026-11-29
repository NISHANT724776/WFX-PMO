"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { apiForm, downloadFile } from "@/lib/api";
import type { TeggraReport } from "@/lib/imports";

type Issue = { severity: string; code: string; message: string; sheet: string | null; row: number | null; column: string | null };
type Sheet = { name: string; entity_label: string | null; summary: { create: number; update: number; skip: number; rejected: number } };
type Rep = {
  masters: { sheets: Sheet[]; can_commit: boolean; rejected: number; blocking: string[] };
  project: { parsed: { customer: string; code: string; name: string; start: string | null; go_live: string | null; stage: string | null; grace_days: number; products: string[]; sites: string[] } | null; issues: Issue[] };
  plan: TeggraReport; blocking: string[]; can_commit: boolean;
};
type Done = { project: { id: string; code: string }; masters?: { counts: Record<string, number> }; plan?: Record<string, unknown> };

function Step({ n, title, ok, children }: { n: number; title: string; ok: boolean | null; children: React.ReactNode }) {
  return (
    <section className={`wfx-enter rounded-xl border bg-white p-4 ${ok === false ? "border-red-200" : ok ? "border-green-200" : "border-slate-200"}`}>
      <div className="mb-2 flex items-center gap-2"><span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-semibold ${ok === false ? "bg-red-600 text-white" : ok ? "bg-green-600 text-white" : "bg-slate-200 text-slate-600"}`}>{ok ? "✓" : ok === false ? "!" : n}</span><h3 className="text-sm font-semibold text-blue-950">{title}</h3></div>
      {children}
    </section>
  );
}

/** Masters + project + Teggra plan from one workbook: preview everything, then create it all or nothing. */
export default function ProjectWorkbook() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [rep, setRep] = useState<Rep | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  async function pick(f: File | undefined) {
    if (!f) return;
    setFile(f); setRep(null); setDone(null); setErr(null); setBusy(true);
    try { setRep(await apiForm<Rep>("/project-workbook/preview", f, {})); } catch (e) { setErr(e instanceof Error ? e.message : "Preview failed"); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  async function create() {
    if (!file) return;
    setBusy(true); setErr(null);
    try { setDone(await apiForm<Done>("/project-workbook/commit", file, { confirm_rejected: confirm })); setRep(null); window.dispatchEvent(new Event("wfx-setup-changed")); } catch (e) { setErr(e instanceof Error ? e.message : "Create failed"); } finally { setBusy(false); }
  }
  const pi = rep?.project.issues ?? [];
  // the only thing a tick can clear is "rejected master rows"; every other blocker stays
  const onlyRejected = !!rep && !rep.can_commit && rep.blocking.length === 1 && rep.blocking[0].includes("rejected");
  const canCreate = !!rep && (rep.can_commit || (onlyRejected && confirm));
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
        <p className="max-w-xl text-sm text-slate-700">One workbook sets up a whole project: masters (optional), the <b>Project</b> row and the Teggra plan. The preview checks every sheet and writes nothing. Create does it all, or nothing.</p>
        <div className="ml-auto flex gap-2">
          <button onClick={() => downloadFile("/project-workbook/template", "WFX_Project_Workbook_Template.xlsx").catch((e) => setErr(e instanceof Error ? e.message : "Download failed"))} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">Download template</button>
          <button disabled={busy} onClick={() => input.current?.click()} className="rounded-md bg-blue-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">{busy ? "Working…" : "Choose workbook"}</button>
          <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
        </div>
      </div>
      {err && <p role="alert" className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{err}</p>}
      {done && (
        <div className="wfx-enter rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-900">
          <b>Created project {done.project.code}.</b> {done.masters ? `Masters: ${Object.entries(done.masters.counts).map(([k, v]) => `${v} ${k}`).join(", ") || "none new"}. ` : ""}The plan was imported with the normal checks.
          <div className="mt-2"><Link href={`/projects/${done.project.id}`} className="inline-block rounded-md bg-green-700 px-3 py-1.5 text-sm font-medium text-white">Open the project dashboard</Link></div>
        </div>
      )}
      {rep && (
        <div className="space-y-3">
          <Step n={1} title="Masters" ok={rep.masters.sheets.length === 0 ? null : rep.masters.can_commit && rep.masters.rejected === 0}>
            {rep.masters.sheets.length === 0 ? <p className="text-sm text-slate-500">No master sheets in this file: existing masters are used.</p> : (
              <ul className="space-y-1 text-sm">{rep.masters.sheets.map((s) => <li key={s.name}><b className="font-medium">{s.name}</b> <span className="text-slate-500">→ {s.summary.create} new, {s.summary.update} updated, {s.summary.skip} already there{s.summary.rejected ? <b className="text-red-700">, {s.summary.rejected} rejected</b> : ""}</span></li>)}</ul>
            )}
            {rep.masters.rejected > 0 && <label className="mt-2 flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />Leave the {rep.masters.rejected} rejected row(s) out and continue</label>}
            {rep.masters.blocking.length > 0 && <ul className="mt-2 text-xs text-red-700">{rep.masters.blocking.map((b) => <li key={b}>{b}</li>)}</ul>}
          </Step>
          <Step n={2} title="Project" ok={rep.project.parsed ? !pi.some((i) => i.severity === "error") : false}>
            {rep.project.parsed && <p className="text-sm text-slate-700"><b>{rep.project.parsed.code}</b> · {rep.project.parsed.name} · {rep.project.parsed.customer}{rep.project.parsed.stage ? ` · stage ${rep.project.parsed.stage}` : ""} · {rep.project.parsed.products.length} product(s), {rep.project.parsed.sites.length} site(s), grace {rep.project.parsed.grace_days} d</p>}
            {pi.length > 0 && <ul className="mt-1 space-y-0.5 text-xs">{pi.map((i, k) => <li key={k} className={i.severity === "error" ? "text-red-700" : "text-amber-700"}>{i.column ? `${i.column}: ` : ""}{i.message}</li>)}</ul>}
          </Step>
          <Step n={3} title={`Plan (${rep.plan.template})`} ok={rep.plan.ok}>
            <p className="text-sm text-slate-700">{rep.plan.ok ? `${rep.plan.checked_rows} task rows follow the template${rep.plan.warnings ? `, ${rep.plan.warnings} warning(s)` : ""}.` : `${rep.plan.errors} error(s). Fix them in Excel and choose the file again.`}</p>
            {rep.plan.issues.length > 0 && <div className="mt-2 max-h-56 overflow-auto rounded-lg border border-slate-200"><table className="w-full text-left text-xs"><thead className="sticky top-0 bg-slate-50 text-[11px] uppercase text-slate-500"><tr><th className="px-2 py-1">Row</th><th className="px-2 py-1">Column</th><th className="px-2 py-1">Problem</th></tr></thead><tbody>{rep.plan.issues.map((i, k) => <tr key={k} className="border-t border-slate-100"><td className="px-2 py-1 tabular-nums">{i.row ?? "–"}</td><td className="px-2 py-1">{i.column ?? "–"}</td><td className={`px-2 py-1 ${i.severity === "error" ? "text-red-700" : "text-amber-700"}`}>{i.message}</td></tr>)}</tbody></table></div>}
          </Step>
          <div className="flex items-center gap-3">
            <button disabled={busy || !canCreate} onClick={() => void create()} className="rounded-md bg-blue-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40">{busy ? "Creating…" : "Create everything"}</button>
            {!canCreate && <span className="text-xs text-slate-500">{rep.blocking[0]}</span>}
          </div>
        </div>
      )}
    </>
  );
}
