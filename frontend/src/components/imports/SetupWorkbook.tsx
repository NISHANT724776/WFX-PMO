"use client";

import { CheckCircle2, Download, FileSpreadsheet, KeyRound, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { api, ApiError, apiForm, downloadFile, rawFetch, saveBlob } from "@/lib/api";
import { cn } from "@/lib/cn";

type Issue = { severity: string; sheet: string | null; row: number | null; column: string | null; message: string };
type Counts = { users_new: number; users_existing: number; team: boolean; team_people: number; calendar: boolean; holidays: number; project: boolean; milestones: number; tasks: number; subtasks: number; dependencies: number; assigned: number; unassigned: number; teggra_rows: number; details: number; register: number; rules: number; approvals: number; updating: boolean };
type Rep = { masters: { sheets: { name: string; entity_label: string | null; summary: { create: number; update: number; skip: number; rejected: number } }[]; can_commit: boolean; rejected: number }; counts: Counts; issues: Issue[]; blocking: string[]; can_commit: boolean };
type Done = {
  mode?: "created" | "updated"; project?: { id: string; code: string; name: string }; tasks?: number; users: number; team: string | null; calendar: string | null; warnings: string[]; credentials: { name: string; email: string; password: string }[];
  drafts?: Record<string, number>; matched?: Record<string, number>; draft_people?: { name: string; email: string }[];
  calculated?: { tasks_created?: number; tasks_updated?: number; dates_revised?: number; rules?: number; approvals?: number; detail_lines?: number; register_items?: number; from_duration: number; after_predecessor: number; pushed: number; snapped: number; project_start?: string; project_go_live?: string }; setup_health?: { done: number; total: number; missing: string[] };
};

/** Everything from one Excel file: masters, people, team, calendar, the project, milestones, tasks and dependencies. Preview first; nothing is written until you create. */
export default function SetupWorkbook() {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [pname, setPname] = useState("");
  const [customer, setCustomer] = useState("");
  const [customers, setCustomers] = useState<{ id: string; code: string; name: string }[]>([]);
  useEffect(() => { api<{ items: { id: string; code: string; name: string }[] }>("/customers?size=200").then((r) => setCustomers(r.items)).catch(() => {}); }, []);
  const cfg = () => ({ project_name: pname.trim() || undefined, customer: customer || undefined });
  const [rep, setRep] = useState<Rep | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState<"" | "preview" | "commit">("");
  const [err, setErr] = useState<string | null>(null);
  const trackerInput = useRef<HTMLInputElement>(null);
  const [conv, setConv] = useState<{ customer: string; events: number; tasks: number; users: number; products: number; grids: Record<string, number>; skipped?: string[] } | null>(null);
  const [converting, setConverting] = useState(false);

  /** A tracker-style workbook goes in; a Setup workbook comes out to review (people's e-mails) and then upload below. */
  async function convertTracker(f: File) {
    setConverting(true); setErr(null); setConv(null);
    try {
      const form = new FormData();
      form.append("file", f);
      const res = await rawFetch("/setup-workbook/from-tracker", { method: "POST", body: form });
      if (!res.ok) {
        const j = await res.json().catch(() => null) as { detail?: string } | null;
        throw new ApiError(res.status, typeof j?.detail === "string" ? j.detail : "That file could not be converted.");
      }
      setConv(JSON.parse(decodeURIComponent(res.headers.get("X-Summary") ?? "{}")));
      saveBlob(await res.blob(), `${f.name.replace(/\.[^.]+$/, "")}_setup.xlsx`);
      toast.success("The setup workbook was downloaded. Check the Users sheet, then choose it above.");
    } catch (e) { setErr(e instanceof Error ? e.message : "That file could not be converted."); } finally { setConverting(false); }
  }

  async function run(kind: "preview" | "commit") {
    if (!file) return;
    setBusy(kind); setErr(null);
    try {
      if (kind === "preview") { setRep(await apiForm<Rep>("/setup-workbook/preview", file, cfg())); setDone(null); }
      else { setDone(await apiForm<Done>("/setup-workbook/commit", file, cfg())); setRep(null); toast.success("Everything was created."); }
    } catch (e) { setErr(e instanceof Error ? e.message : "Something went wrong"); } finally { setBusy(""); }
  }
  const pick = (f: File | null) => { setFile(f); setRep(null); setDone(null); setErr(null); };
  const stat = (label: string, n: number | string, on = true) => on ? <div className="rounded-ctl bg-surface-2 px-3.5 py-2.5"><div className="text-h3 font-semibold tabular-nums">{n}</div><div className="text-small text-fg-muted">{label}</div></div> : null;

  return (
    <div className="space-y-5">
      <section className="rounded-card border-[1.5px] border-card-edge bg-lavender-soft p-5">
        <h2 className="text-h3 font-semibold text-primary">Set up everything from one Excel file</h2>
        <p className="mt-1 text-body text-fg">Masters, users, the team, the working calendar, the project, milestones, tasks with owners and dates, and dependencies. Dates, notices, access and dashboards are calculated for you.</p>
        <p className="mt-1 text-small text-fg-muted">People must already be in the system. A name or e-mail that is not a user is left unassigned (listed after the check), and the hierarchy and assignments can be set later from the project. A tracker workbook (a master sheet with Planned and Actual dates per product, such as the Tegra tracker) can be chosen as it is: it is converted for you.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-small font-medium">Project name
            <input value={pname} onChange={(e) => setPname(e.target.value)} placeholder="e.g. KS Fashion ERP rollout" className="mt-1 h-10 w-full rounded-ctl border-[1.5px] border-line-strong bg-surface px-3 text-body font-normal outline-none focus:border-brand" />
          </label>
          <label className="text-small font-medium">Customer <span className="font-normal text-fg-muted">(if the file does not name it)</span>
            <select value={customer} onChange={(e) => setCustomer(e.target.value)} className="mt-1 h-10 w-full rounded-ctl border-[1.5px] border-line-strong bg-surface px-3 text-body font-normal">
              <option value="">From the file</option>
              {customers.map((c) => <option key={c.id} value={c.code}>{c.name} ({c.code})</option>)}
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => void downloadFile("/setup-workbook/template", "WFX_Setup_Workbook_Template.xlsx").catch((e) => toast.error(e instanceof Error ? e.message : "Could not download"))}><Download className="size-4" aria-hidden />Download the template</Button>
          <input ref={input} type="file" accept=".xlsx,.xlsm" className="sr-only" aria-label="Choose the filled workbook" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
          <Button onClick={() => input.current?.click()}><Upload className="size-4" aria-hidden />{file ? "Choose another file" : "Choose your workbook"}</Button>
          {file && <span className="inline-flex items-center gap-1.5 text-small text-fg-muted"><FileSpreadsheet className="size-4" aria-hidden />{file.name}</span>}
        </div>
      </section>

      <section className="rounded-card border-[1.5px] border-card-edge bg-surface p-5 shadow-card">
        <h3 className="text-body font-semibold">Have a tracker workbook instead?</h3>
        <p className="mt-1 text-small text-fg-muted">A workbook with a master sheet (events down the side, a Planned and Actual date per product across the top) plus other tabs of lists. It is turned into a setup workbook for you to check; nothing is created yet.</p>
        <input ref={trackerInput} type="file" accept=".xlsx,.xlsm" className="sr-only" aria-label="Choose a tracker workbook" onChange={(e) => { const f = e.target.files?.[0]; if (f) void convertTracker(f); e.target.value = ""; }} />
        <Button variant="secondary" className="mt-3" disabled={converting} onClick={() => trackerInput.current?.click()}><FileSpreadsheet className="size-4" aria-hidden />{converting ? "Converting…" : "Convert a tracker workbook"}</Button>
        {conv && (
          <p className="mt-3 text-small text-fg" role="status">Converted: customer <b>{conv.customer}</b>, {conv.events} events and {conv.tasks} tasks, {conv.products} products, {conv.users} people, {Object.keys(conv.grids).length} detail grids ({Object.values(conv.grids).reduce((a, b) => a + b, 0)} rows).
            {conv.skipped?.length ? ` Not placed (no free task): ${conv.skipped.join(", ")}.` : ""} Open the downloaded file, replace the placeholder e-mails on the Users sheet, then choose it with the button above.</p>
        )}
      </section>

      {file && !done && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={!!busy} onClick={() => void run("preview")}>{busy === "preview" ? "Checking…" : "Check the file (writes nothing)"}</Button>
          <Button disabled={!!busy || !rep?.can_commit} onClick={() => void run("commit")} title={!rep ? "Check the file first" : !rep.can_commit ? "Fix the problems first" : undefined}>{busy === "commit" ? "Creating…" : "Create everything"}</Button>
        </div>
      )}
      {err && <div role="alert" className="rounded-ctl border border-danger/30 bg-danger-soft px-4 py-3 text-body text-danger">{err}</div>}

      {rep && (
        <section aria-label="Check result" className="space-y-3 rounded-card border-[1.5px] border-card-edge bg-surface p-5 shadow-card">
          <div className="flex items-center gap-2"><h3 className="text-h3 font-semibold">{rep.can_commit ? (rep.counts.updating ? "Ready to update the existing project" : "Ready to create") : "Fix these first"}</h3><Badge tone={rep.can_commit ? "success" : "danger"}>{rep.can_commit ? "No problems" : `${rep.blocking.length} blocking`}</Badge></div>
          {rep.blocking.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-body text-danger">{rep.blocking.map((b) => <li key={b}>{b}</li>)}</ul>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {stat("new users", rep.counts.users_new, rep.counts.users_new + rep.counts.users_existing > 0)}{stat("team people", rep.counts.team_people, rep.counts.team)}{stat("holidays", rep.counts.holidays, rep.counts.calendar)}
            {stat("milestones", rep.counts.milestones, rep.counts.milestones > 0)}{stat("tasks", rep.counts.tasks, rep.counts.tasks > 0)}{stat("sub-tasks", rep.counts.subtasks, rep.counts.tasks > 0)}
            {stat("from the Teggra sheet", rep.counts.teggra_rows, rep.counts.teggra_rows > 0)}{stat("automation rules", rep.counts.rules, rep.counts.rules > 0)}{stat("approval requests", rep.counts.approvals, rep.counts.approvals > 0)}{stat("detail lines", rep.counts.details, rep.counts.details > 0)}{stat("register items", rep.counts.register, rep.counts.register > 0)}{stat("dependencies", rep.counts.dependencies, rep.counts.tasks > 0)}{stat("with an owner", rep.counts.assigned, rep.counts.tasks > 0)}{stat("without an owner", rep.counts.unassigned, rep.counts.unassigned > 0)}
            {rep.masters.sheets.map((s) => <div key={s.name} className="rounded-ctl bg-surface-2 px-3.5 py-2.5"><div className="text-h3 font-semibold tabular-nums">{s.summary.create}</div><div className="text-small text-fg-muted">{s.entity_label ?? s.name} to create{s.summary.rejected ? `, ${s.summary.rejected} rejected` : ""}</div></div>)}
          </div>
          {rep.issues.length > 0 && (
            <div className="overflow-x-auto"><table className="w-full min-w-[34rem] text-left text-small"><thead><tr className="border-b border-line text-fg-muted"><th className="py-1.5 pr-3 font-medium">Sheet</th><th className="py-1.5 pr-3 font-medium">Row</th><th className="py-1.5 pr-3 font-medium">Column</th><th className="py-1.5 font-medium">Problem</th></tr></thead>
              <tbody className="divide-y divide-line">{rep.issues.map((i, n) => <tr key={n}><td className="py-1.5 pr-3 font-medium">{i.sheet ?? "—"}</td><td className="py-1.5 pr-3 tabular-nums">{i.row ?? "—"}</td><td className="py-1.5 pr-3">{i.column ?? "—"}</td><td className={cn("py-1.5", i.severity === "error" ? "text-danger" : "text-warning")}>{i.message}</td></tr>)}</tbody></table></div>
          )}
        </section>
      )}

      {done && (
        <section aria-label="Result" className="space-y-4 rounded-card border-[1.5px] border-card-edge bg-success-soft p-5 shadow-card">
          <div className="flex items-center gap-2 text-success"><CheckCircle2 className="size-5" aria-hidden /><h3 className="text-h3 font-semibold">Done</h3></div>
          {done.project && <p className="text-body text-fg">{done.mode === "updated" ? "Updated" : "Created"} <b>{done.project.code} · {done.project.name}</b> with {done.tasks} task{done.tasks === 1 ? "" : "s"}{done.team ? `, team "${done.team}"` : ""}{done.calendar ? `, calendar "${done.calendar}"` : ""}.</p>}
          {done.calculated && <p className="text-small text-fg-muted">Calculated for you: {done.calculated.from_duration} finish/start dates from durations, {done.calculated.after_predecessor} starts from dependencies, {done.calculated.pushed} tasks pushed later to respect a dependency, {done.calculated.snapped} dates moved off weekends and holidays, {done.calculated.detail_lines ?? 0} detail lines, {done.calculated.register_items ?? 0} register items, {done.calculated.rules ?? 0} rules and {done.calculated.approvals ?? 0} approval requests added; {done.calculated.tasks_created ?? 0} tasks created, {done.calculated.tasks_updated ?? 0} updated, {done.calculated.dates_revised ?? 0} dates revised{done.calculated.project_start ? `, project start ${done.calculated.project_start}` : ""}{done.calculated.project_go_live ? `, go-live ${done.calculated.project_go_live}` : ""}.</p>}
          {(done.drafts || done.matched) && (
            <div className="rounded-ctl border border-line bg-surface p-3 text-small" role="status">
              {done.matched && Object.values(done.matched).some((n) => n > 0) && <p><b>Matched to what you already have:</b> {Object.entries(done.matched).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(", ")}.</p>}
              {done.drafts && <p><b>Created as drafts:</b> {Object.entries(done.drafts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(", ") || "nothing new"}{done.draft_people?.length ? `, ${done.draft_people.length} people` : ""}. <Link href="/masters/drafts" className="font-medium text-primary underline">Review and approve them</Link>. Then create the team and hierarchy; the tasks already carry their people.</p>}
            </div>
          )}
          {done.warnings.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-small text-warning">{done.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          {done.setup_health && done.setup_health.missing.length > 0 && <p className="text-small text-fg-muted">Still to finish: {done.setup_health.missing.join(", ")}. The project Summary has a one-click checklist.</p>}
          {done.credentials.length > 0 && (
            <div className="rounded-ctl border border-warning/40 bg-surface p-4">
              <div className="flex items-center gap-2 font-semibold text-warning"><KeyRound className="size-4" aria-hidden />New sign-ins: shown only once</div>
              <p className="text-small text-fg-muted">Give each person their temporary password. They must change it the first time they sign in. Copy this now; it is not stored anywhere readable.</p>
              <table className="mt-2 w-full text-left text-small"><tbody className="divide-y divide-line">{done.credentials.map((c) => <tr key={c.email}><td className="py-1.5 pr-3 font-medium">{c.name}</td><td className="py-1.5 pr-3">{c.email}</td><td className="py-1.5 font-mono">{c.password}</td></tr>)}</tbody></table>
            </div>
          )}
          {done.project && <div className="flex flex-wrap gap-2">
            <Link href={`/projects/${done.project.id}`} className="inline-flex h-10 items-center rounded-btn bg-primary px-5 text-body font-medium text-brand-on">Open the project</Link>
            <Link href={`/projects/${done.project.id}?tab=Plan`} className="inline-flex h-10 items-center rounded-btn border-[1.5px] border-line-strong bg-surface px-5 text-body font-medium">Open the plan</Link>
            <Link href="/reports" className="inline-flex h-10 items-center rounded-btn border-[1.5px] border-line-strong bg-surface px-5 text-body font-medium">Open reports</Link></div>}
        </section>
      )}
    </div>
  );
}
