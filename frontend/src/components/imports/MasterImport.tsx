"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, ErrorBox, Loading, Select } from "@/components/ui";
import { api, apiForm, downloadFile } from "@/lib/api";

type Mapping = { index: number; letter: string; header: string; field: string | null; level: string; samples: string[] };
type Row = { row: number; key: string; action: "create" | "update" | "skip" | "rejected"; values: Record<string, unknown>; messages: string[] };
type Sheet = {
  name: string; entity: string | null; entity_label: string | null; confidence: number; mappings: Mapping[] | null;
  fields: { key: string; label: string; required: boolean }[]; problems: string[]; note?: string;
  rows: Row[]; summary: { create: number; update: number; skip: number; rejected: number }; total_rows: number;
};
type Issue = { sheet: string; row: number | null; field: string; severity: "error" | "warning" | "info"; code: string; message: string };
type Report = {
  mode: "masters" | "derive"; sheets: Sheet[]; issues: Issue[]; issue_counts: Record<string, number>; blocking: string[]; rejected: number;
  can_commit: boolean; entities: { key: string; label: string }[];
};
type Batch = { id: string; filename: string; mode: string; status: string; created_at: string; summary: { counts?: Record<string, number>; skipped?: number; rejected?: number } | null };
type SheetCfg = { entity?: string | null; enabled?: boolean; mapping?: Record<string, string> };
type Cfg = { mode: "masters" | "derive"; duplicates: "skip" | "update"; auto_departments: boolean; draft: boolean; confirm_rejected: boolean; sheets: Record<string, SheetCfg>; exclude: Record<string, string[]> };

const ACTION: Record<Row["action"], { tone: "green" | "blue" | "slate" | "red"; label: string }> = {
  create: { tone: "green", label: "create" }, update: { tone: "blue", label: "update" }, skip: { tone: "slate", label: "skip" }, rejected: { tone: "red", label: "rejected" },
};
const LEVEL_TONE: Record<string, "green" | "amber" | "slate" | "blue"> = { high: "green", medium: "amber", manual: "blue", none: "slate" };

/** Create master data (customers, products, locations, departments, people, status words) straight from an Excel file, with preview and validation first. */
export default function MasterImport() {
  const [file, setFile] = useState<File | null>(null);
  const [cfg, setCfg] = useState<Cfg>({ mode: "masters", duplicates: "skip", auto_departments: false, draft: true, confirm_rejected: false, sheets: {}, exclude: {} });
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ batch_id: string; counts: Record<string, number>; skipped: number; rejected: number } | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [drag, setDrag] = useState(false);
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});
  const [showIssues, setShowIssues] = useState(false);
  const [undo, setUndo] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  const loadBatches = useCallback(() => { api<{ items: Batch[] }>("/master-import/batches").then((r) => setBatches(r.items)).catch(() => {}); }, []);
  useEffect(() => { loadBatches(); }, [loadBatches]);

  const preview = useCallback(async (f: File, c: Cfg) => {
    const my = ++seq.current;
    setLoading(true); setError(null);
    try {
      const r = await apiForm<Report>("/master-import/preview", f, c);
      if (my === seq.current) setReport(r);
    } catch (e) { if (my === seq.current) { setReport(null); setError(e instanceof Error ? e.message : "Could not read the file"); } }
    finally { if (my === seq.current) setLoading(false); }
  }, []);
  useEffect(() => { if (file) void preview(file, cfg); }, [file, cfg, preview]);

  const pick = (f: File | undefined | null) => { if (f) { setDone(null); setUndo(null); setCfg((c) => ({ ...c, sheets: {}, exclude: {}, confirm_rejected: false })); setFile(f); } };
  const patchSheet = (name: string, p: SheetCfg) => setCfg((c) => ({ ...c, sheets: { ...c.sheets, [name]: { ...c.sheets[name], ...p } } }));
  const setMap = (name: string, mappings: Mapping[], index: number, field: string) => {
    const cur: Record<string, string> = Object.fromEntries(mappings.map((m) => [String(m.index), m.field ?? ""]));
    cur[String(index)] = field;
    patchSheet(name, { mapping: cur });
  };
  const toggleKey = (entity: string, key: string) => setCfg((c) => {
    const cur = new Set(c.exclude[entity] ?? []);
    if (cur.has(key)) cur.delete(key); else cur.add(key);
    return { ...c, exclude: { ...c.exclude, [entity]: [...cur] } };
  });

  async function commit() {
    if (!file) return;
    setBusy(true); setError(null);
    try {
      const r = await apiForm<{ batch_id: string; counts: Record<string, number>; skipped: number; rejected: number }>("/master-import/commit", file, cfg);
      setDone(r); setReport(null); setFile(null); loadBatches(); window.dispatchEvent(new Event("wfx-setup-changed"));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create the masters"); }
    finally { setBusy(false); }
  }
  async function rollback(id: string) {
    setBusy(true); setError(null);
    try {
      const r = await api<{ removed: Record<string, number>; kept_because_in_use: Record<string, number> }>(`/master-import/batches/${id}/rollback`, { method: "POST" });
      const rem = Object.values(r.removed).reduce((a, b) => a + b, 0), kept = Object.values(r.kept_because_in_use).reduce((a, b) => a + b, 0);
      setUndo(`Undone: ${rem} record(s) removed${kept ? `, ${kept} kept because a project or record already uses them` : ""}.`);
      setDone(null); loadBatches(); window.dispatchEvent(new Event("wfx-setup-changed"));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not undo"); }
    finally { setBusy(false); }
  }

  const totals = report ? report.sheets.reduce((a, s) => ({ create: a.create + s.summary.create, update: a.update + s.summary.update, skip: a.skip + s.summary.skip, rejected: a.rejected + s.summary.rejected }), { create: 0, update: 0, skip: 0, rejected: 0 }) : null;
  const needsConfirm = !!report && report.rejected > 0;

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-blue-950">Create masters from Excel</h2>
            <p className="max-w-2xl text-xs text-slate-600">Customers, products, locations, departments, people and status words in one file. Nothing is saved until you have seen the preview. Masters created here are the same records as ones typed in Master Data.</p>
          </div>
          <Button variant="ghost" onClick={() => void downloadFile("/master-import/export", "WFX_PMO_Masters.xlsx").catch((e) => setError(e instanceof Error ? e.message : "Export failed"))}>Export all masters</Button>
          <Button variant="ghost" onClick={() => void downloadFile("/master-import/template", "WFX_PMO_Master_Data_Template.xlsx").catch((e) => setError(e instanceof Error ? e.message : "Download failed"))}>Download template</Button>
        </div>
        <div className="mb-3 inline-flex rounded-lg bg-slate-100 p-0.5 text-sm">
          {([["masters", "A master data file"], ["derive", "Pull masters out of a project workbook"]] as const).map(([m, l]) => (
            <button key={m} onClick={() => setCfg((c) => ({ ...c, mode: m, sheets: {}, exclude: {}, confirm_rejected: false }))} className={`rounded-md px-3 py-1 transition-colors duration-150 ${cfg.mode === m ? "bg-white font-medium text-blue-950 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>{l}</button>
          ))}
        </div>
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]); }}
          className={`flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-6 text-center text-sm transition-colors ${drag ? "border-blue-700 bg-blue-50" : "border-slate-300 bg-white"}`}
        >
          <p className="text-slate-700">{file ? <><b>{file.name}</b> ready. Drop another file to replace it.</> : cfg.mode === "derive" ? "Drop a plan or tracker workbook, and I will list the products, locations, departments and people found in it." : "Drop your master data workbook here, or"}</p>
          <Button onClick={() => input.current?.click()}>{file ? "Choose a different file" : "Choose file"}</Button>
          <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      </div>

      <ErrorBox message={error} />
      {undo && <div role="status" className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900">{undo}</div>}

      {done && (
        <div className="wfx-enter rounded-xl border border-green-200 bg-green-50 p-4">
          <h3 className="mb-2 text-sm font-semibold text-green-900">Masters created</h3>
          <ul className="mb-3 flex flex-wrap gap-2 text-sm">
            {Object.entries(done.counts).map(([k, n]) => <li key={k} className="rounded-full bg-white px-3 py-1 ring-1 ring-green-200"><b>{n}</b> {k.replace("_", " ")}</li>)}
            {!Object.keys(done.counts).length && <li className="text-green-900">Nothing new was needed.</li>}
            {done.skipped > 0 && <li className="rounded-full bg-white px-3 py-1 text-slate-600 ring-1 ring-slate-200"><b>{done.skipped}</b> skipped</li>}
          </ul>
          <p className="mb-3 text-sm text-green-900">They are ready to use right now. Next, create the project and load its workbook.</p>
          <div className="flex flex-wrap gap-2">
            <Link href="/projects" className="rounded-md bg-blue-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800">Create the project</Link>
            <Link href="/master/customers" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">See Master Data</Link>
            <Button variant="danger" disabled={busy} onClick={() => void rollback(done.batch_id)}>Undo this import</Button>
          </div>
        </div>
      )}

      {file && loading && !report && <Loading />}
      {report && totals && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="grid grid-cols-4 gap-2 text-center">
              {([["create", "will create", "text-green-700"], ["update", "will update", "text-blue-800"], ["skip", "skipped", "text-slate-600"], ["rejected", "rejected", "text-red-700"]] as const).map(([k, l, c]) => (
                <div key={k} className="min-w-20 rounded-lg bg-slate-50 px-3 py-1.5"><div className={`text-xl font-semibold tabular-nums ${c}`}>{totals[k]}</div><div className="text-[11px] text-slate-500">{l}</div></div>
              ))}
            </div>
            <div className="ml-auto flex flex-wrap items-end gap-3 text-xs">
              <label className="flex flex-col gap-0.5 text-slate-600">If a record already exists
                <Select value={cfg.duplicates} onChange={(e) => setCfg((c) => ({ ...c, duplicates: e.target.value as Cfg["duplicates"] }))}><option value="skip">Skip it</option><option value="update">Update it with the file&apos;s values</option></Select>
              </label>
              <label className="flex items-center gap-1.5 pb-2 text-slate-700" title="New customers, products, locations and departments wait under Masters, Drafts until someone approves them"><input type="checkbox" checked={cfg.draft} onChange={(e) => setCfg((c) => ({ ...c, draft: e.target.checked }))} /> Save new records as drafts</label>
              <label className="flex items-center gap-1.5 pb-2 text-slate-700"><input type="checkbox" checked={cfg.auto_departments} onChange={(e) => setCfg((c) => ({ ...c, auto_departments: e.target.checked }))} /> Create missing departments</label>
            </div>
          </div>

          {report.blocking.length > 0 && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"><b>Fix before creating:</b><ul className="ml-4 list-disc">{report.blocking.map((b, i) => <li key={i}>{b}</li>)}</ul></div>}

          {report.sheets.map((s) => (
            <section key={s.name} className="wfx-enter overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
              <header className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
                <h3 className="text-sm font-semibold text-blue-950">{s.name}</h3>
                {cfg.mode === "masters" ? (
                  <Select className="max-w-52" value={s.entity ?? ""} onChange={(e) => patchSheet(s.name, { entity: e.target.value, mapping: undefined })}>
                    <option value="">Not master data (leave out)</option>
                    {report.entities.map((en) => <option key={en.key} value={en.key}>{en.label}</option>)}
                  </Select>
                ) : <Badge tone="blue">{s.entity_label}</Badge>}
                {s.entity && cfg.mode === "masters" && <span className="text-[11px] text-slate-500">{Math.round(s.confidence * 100)}% sure</span>}
                <div className="ml-auto flex gap-1.5 text-[11px]">
                  {s.summary.create > 0 && <Badge tone="green">{s.summary.create} create</Badge>}
                  {s.summary.update > 0 && <Badge tone="blue">{s.summary.update} update</Badge>}
                  {s.summary.skip > 0 && <Badge tone="slate">{s.summary.skip} skip</Badge>}
                  {s.summary.rejected > 0 && <Badge tone="red">{s.summary.rejected} rejected</Badge>}
                </div>
              </header>
              <div className="space-y-3 p-4">
                {s.note && <p className="text-sm text-slate-500">{s.note}</p>}
                {s.problems.map((p, i) => <p key={i} className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-800">{p}</p>)}
                {s.mappings && (
                  <div>
                    <button className="text-xs text-blue-900 underline" onClick={() => setOpenMap((o) => ({ ...o, [s.name]: !o[s.name] }))}>{openMap[s.name] ? "Hide" : "Check"} the column mapping ({s.mappings.filter((m) => m.field).length} of {s.mappings.length} columns used)</button>
                    {openMap[s.name] && (
                      <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200">
                        <table className="w-full text-left text-xs"><thead><tr><th className="px-2">Excel column</th><th>Example values</th><th>Goes to</th><th>Match</th></tr></thead>
                          <tbody>{s.mappings.map((m) => (
                            <tr key={m.index}>
                              <td className="px-2 font-medium text-slate-800">{m.header || <span className="text-slate-400">(no heading)</span>} <span className="text-slate-400">col {m.letter}</span></td>
                              <td className="max-w-56 truncate pr-3 text-slate-500">{m.samples.filter(Boolean).join(" | ")}</td>
                              <td className="pr-3"><Select className="max-w-48" value={m.field ?? ""} onChange={(e) => setMap(s.name, s.mappings!, m.index, e.target.value)}><option value="">(not imported)</option>{s.fields.map((f) => <option key={f.key} value={f.key}>{f.label}{f.required ? " *" : ""}</option>)}</Select></td>
                              <td><Badge tone={LEVEL_TONE[m.level] ?? "slate"}>{m.level}</Badge></td>
                            </tr>))}</tbody></table>
                      </div>
                    )}
                  </div>
                )}
                {s.rows.length > 0 && (
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead><tr>{cfg.mode === "derive" && <th className="px-2">Use</th>}<th className="px-2">Row</th><th>Result</th>{s.fields.filter((f) => s.rows.some((r) => r.values[f.key] !== undefined)).map((f) => <th key={f.key}>{f.label}</th>)}<th>Notes</th></tr></thead>
                      <tbody>
                        {s.rows.slice(0, 60).map((r) => (
                          <tr key={r.row + r.key} className={r.action === "rejected" ? "bg-red-50/60" : r.action === "skip" ? "text-slate-400" : ""}>
                            {cfg.mode === "derive" && <td className="px-2"><input type="checkbox" checked={r.action !== "skip" || !(cfg.exclude[s.entity ?? ""] ?? []).includes(r.key)} onChange={() => s.entity && toggleKey(s.entity, r.key)} aria-label={`Include ${r.key}`} /></td>}
                            <td className="px-2 tabular-nums">{r.row}</td>
                            <td><Badge tone={ACTION[r.action].tone}>{ACTION[r.action].label}</Badge></td>
                            {s.fields.filter((f) => s.rows.some((x) => x.values[f.key] !== undefined)).map((f) => <td key={f.key} className="max-w-48 truncate pr-3">{String(r.values[f.key] ?? "")}</td>)}
                            <td className="max-w-72 pr-3 text-slate-500">{r.messages.join(" ")}</td>
                          </tr>))}
                      </tbody>
                    </table>
                    {s.total_rows > 60 && <p className="px-3 py-1.5 text-[11px] text-slate-500">Showing 60 of {s.total_rows} rows. All rows are checked and imported.</p>}
                  </div>
                )}
              </div>
            </section>
          ))}

          {report.issues.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <button className="text-sm font-medium text-blue-950" onClick={() => setShowIssues((v) => !v)}>
                {showIssues ? "Hide" : "Show"} all checks <span className="font-normal text-slate-500">({report.issue_counts.error ?? 0} errors, {report.issue_counts.warning ?? 0} warnings, {report.issue_counts.info ?? 0} notes)</span>
              </button>
              {showIssues && (
                <div className="mt-2 max-h-72 overflow-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs"><thead><tr><th className="px-2">Sheet</th><th>Row</th><th>Level</th><th>Message</th></tr></thead>
                    <tbody>{report.issues.map((i, k) => <tr key={k}><td className="px-2">{i.sheet}</td><td>{i.row ?? ""}</td><td><Badge tone={i.severity === "error" ? "red" : i.severity === "warning" ? "amber" : "slate"}>{i.severity}</Badge></td><td className="pr-3">{i.message}</td></tr>)}</tbody></table>
                </div>
              )}
            </div>
          )}

          <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur">
            {needsConfirm && <label className="flex items-center gap-1.5 text-sm text-red-800"><input type="checkbox" checked={cfg.confirm_rejected} onChange={(e) => setCfg((c) => ({ ...c, confirm_rejected: e.target.checked }))} /> I understand {report.rejected} rejected row(s) will not be created</label>}
            <span className="text-sm text-slate-600">{report.can_commit ? `Ready: ${totals.create} to create, ${totals.update} to update.` : report.blocking.length ? "Fix the problems above first." : "Nothing to create."}</span>
            <Button className="ml-auto" disabled={busy || loading || !report.can_commit || (needsConfirm && !cfg.confirm_rejected)} onClick={commit}>{busy ? "Creating…" : "Create masters"}</Button>
          </div>
        </div>
      )}

      {batches.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-blue-950">Earlier master imports</h3>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-sm">
              <thead><tr><th className="px-3">File</th><th>When</th><th>Result</th><th>Status</th><th /></tr></thead>
              <tbody>{batches.map((b) => (
                <tr key={b.id}>
                  <td className="px-3">{b.filename}</td><td className="whitespace-nowrap">{new Date(b.created_at).toLocaleString()}</td>
                  <td className="text-xs text-slate-600">{Object.entries(b.summary?.counts ?? {}).map(([k, n]) => `${n} ${k}`).join(", ") || "no new records"}</td>
                  <td><Badge tone={b.status === "committed" ? "green" : "slate"}>{b.status.replace("_", " ")}</Badge></td>
                  <td className="px-3 text-right">{b.status === "committed" && <Button variant="ghost" disabled={busy} onClick={() => void rollback(b.id)}>Undo</Button>}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
