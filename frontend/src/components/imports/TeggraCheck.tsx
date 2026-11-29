"use client";

import { useRef, useState } from "react";
import { downloadFile } from "@/lib/api";
import { checkTeggra, uploadWorkbook, type TeggraReport } from "@/lib/imports";

/** The frozen Teggra plan layout: download it, or check a file against it column by column before importing. */
export default function TeggraCheck({ canUpload, onUploaded }: { canUpload: boolean; onUploaded: () => void | Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [rep, setRep] = useState<TeggraReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function pick(f: File | undefined) {
    if (!f) return;
    setFile(f); setRep(null); setErr(null); setBusy(true);
    try { setRep(await checkTeggra(f)); } catch (e) { setErr(e instanceof Error ? e.message : "Check failed"); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  async function upload() {
    if (!file) return;
    setBusy(true); setErr(null);
    try { await uploadWorkbook(file, true); setFile(null); setRep(null); await onUploaded(); } catch (e) { setErr(e instanceof Error ? e.message : "Upload failed"); } finally { setBusy(false); }
  }
  return (
    <section className="mb-5 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-blue-950">Teggra plan template v1</h2>
        <span className="text-xs text-slate-500">Fixed sheet, 15 column headings, dates and allowed words. Check a file before importing it.</span>
        <div className="ml-auto flex gap-2">
          <button onClick={() => downloadFile("/import-templates/teggra", "WFX_Teggra_Plan_Template_v1.xlsx").catch((e) => setErr(e instanceof Error ? e.message : "Download failed"))} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">Download template</button>
          {canUpload && <button disabled={busy} onClick={() => input.current?.click()} className="rounded-md bg-blue-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">{busy ? "Checking…" : "Check a file"}</button>}
          <input ref={input} type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
        </div>
      </div>
      {err && <p role="alert" className="mt-2 text-sm text-red-700">{err}</p>}
      {rep && (
        <div className="wfx-enter mt-3">
          <div className={`rounded-lg border px-3 py-2 text-sm ${rep.ok ? "border-green-200 bg-green-50 text-green-900" : "border-red-200 bg-red-50 text-red-900"}`}>
            {rep.ok ? <>This file follows the template: {rep.checked_rows} task rows checked{rep.warnings ? `, ${rep.warnings} warning(s)` : ""}.</> : <>{rep.errors} error(s) found in {file?.name}. Fix them in Excel and check again. Nothing was imported.</>}
            {rep.ok && canUpload && <button disabled={busy} onClick={() => void upload()} className="ml-3 rounded-md bg-green-700 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50">Upload this file</button>}
          </div>
          {rep.issues.length > 0 && (
            <div className="mt-2 max-h-72 overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr><th className="px-2 py-1.5">Level</th><th className="px-2 py-1.5">Row</th><th className="px-2 py-1.5">Column</th><th className="px-2 py-1.5">Problem</th></tr></thead>
                <tbody>{rep.issues.map((i, k) => <tr key={k} className="border-t border-slate-100"><td className={`px-2 py-1 font-medium ${i.severity === "error" ? "text-red-700" : "text-amber-700"}`}>{i.severity}</td><td className="px-2 py-1 tabular-nums">{i.row ?? "–"}</td><td className="px-2 py-1">{i.column ?? "–"}</td><td className="px-2 py-1 text-slate-700">{i.message}</td></tr>)}</tbody>
              </table>
              {rep.truncated && <p className="px-2 py-1 text-[11px] text-slate-500">Only the first 500 problems are shown.</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
