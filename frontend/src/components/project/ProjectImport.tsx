"use client";

import { Download, FileUp, History, Layers, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ImportReview, { type Decisions, type Review } from "@/components/imports/ImportReview";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { api, apiForm, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";

type Version = { version: number; created_at: string | null; created_by: string | null; source: string | null; tasks: number; milestones: number; detail_lines: number };
type Rep = { review?: Review | null; can_commit: boolean; blocking: string[]; counts: Record<string, number | boolean>; issues: { severity: string; message: string }[] };
type Done = { project?: { code: string; name: string }; tasks?: number; version_saved?: { version: number; rows: Record<string, number> }; warnings: string[]; credentials: { name: string; email: string; password: string }[] };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

/** Import into a project that already exists: add the file's data on to what is there, or overwrite it (the plan it had is kept as the next numbered version). */
export function ProjectImportButton({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"add" | "overwrite">("add");
  const [file, setFile] = useState<File | null>(null);
  const [rep, setRep] = useState<Rep | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [decisions, setDecisions] = useState<Decisions>({});
  const [asDrafts, setAsDrafts] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState<"" | "check" | "import">("");
  const [err, setErr] = useState<string | null>(null);
  const [next, setNext] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) api<{ next: number }>(`/projects/${projectId}/versions`).then((r) => setNext(r.next)).catch(() => {}); }, [open, projectId]);
  if (!can("projects:write")) return null;

  const cfg = (withDecisions: boolean) => ({ project_id: projectId, mode, ...(withDecisions && rep?.review ? { decisions, draft: asDrafts } : {}) });
  const reset = () => { setFile(null); setRep(null); setDone(null); setDecisions({}); setSure(false); setErr(null); };
  async function check() {
    if (!file) return;
    setBusy("check"); setErr(null); setDecisions({});
    try { setRep(await apiForm<Rep>("/setup-workbook/preview", file, cfg(false))); } catch (e) { setErr(e instanceof Error ? e.message : "That file could not be checked."); } finally { setBusy(""); }
  }
  async function run() {
    if (!file) return;
    setBusy("import"); setErr(null);
    try { setDone(await apiForm<Done>("/setup-workbook/commit", file, cfg(true))); setRep(null); toast.success(mode === "overwrite" ? "The plan was replaced." : "The data was added."); }
    catch (e) { setErr(e instanceof Error ? e.message : "The import did not finish."); } finally { setBusy(""); }
  }
  const choice = (m: "add" | "overwrite", icon: React.ReactNode, title: string, text: string) => (
    <button type="button" role="radio" aria-checked={mode === m} onClick={() => { setMode(m); setRep(null); setSure(false); }}
      className={cn("flex flex-1 flex-col items-start gap-1 rounded-card border-[1.5px] p-3 text-left transition-colors", mode === m ? "border-brand bg-brand-soft" : "border-line bg-surface hover:bg-surface-2")}>
      <span className="flex items-center gap-2 text-body font-semibold">{icon}{title}</span><span className="text-small text-fg-muted">{text}</span>
    </button>
  );
  const counts = rep?.counts ?? {};

  return (
    <>
      <Button variant="secondary" onClick={() => { reset(); setOpen(true); }}><FileUp className="size-4" aria-hidden="true" />Import</Button>
      {open && (
        <Dialog open onOpenChange={(o) => { if (!o && !busy) { setOpen(false); if (done) onDone(); } }}>
          <DialogContent title="Import into this project" description="Choose what the file should do to the data this project already has." className="max-h-[92vh] max-w-[min(96vw,60rem)] overflow-y-auto">
            {done ? (
              <div className="space-y-3" role="status">
                <p className="text-body"><b>{mode === "overwrite" ? "The plan was replaced" : "The data was added"}</b>{done.project ? ` in ${done.project.code}` : ""}{typeof done.tasks === "number" ? `, ${done.tasks} tasks now` : ""}.</p>
                {done.version_saved && <p className="rounded-ctl border border-line bg-surface-2 p-3 text-small">The plan it had before is saved as <b>Version {done.version_saved.version}</b> ({done.version_saved.rows.work_items ?? 0} tasks and milestones, {done.version_saved.rows.task_detail_rows ?? 0} detail lines). Open <b>Versions</b> to see it.</p>}
                {done.credentials.length > 0 && <div className="rounded-ctl border border-line p-3 text-small"><b>New users and their first passwords</b><ul className="mt-1">{done.credentials.map((c) => <li key={c.email}>{c.name} · {c.email} · <code>{c.password}</code></li>)}</ul></div>}
                {done.warnings.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-small text-warning">{done.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
                <div className="flex justify-end"><Button onClick={() => { setOpen(false); onDone(); }}>Close</Button></div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-col gap-2 sm:flex-row" role="radiogroup" aria-label="What the import does">
                  {choice("add", <Plus className="size-4" aria-hidden="true" />, "Add on to the data", "Keeps everything that is there. New milestones and tasks are added, and tasks with the same name are updated.")}
                  {choice("overwrite", <Layers className="size-4" aria-hidden="true" />, "Overwrite the data", `Replaces the plan with the file. What is there now is saved first as Version ${next}, so nothing is lost.`)}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input ref={input} type="file" accept=".xlsx" className="sr-only" aria-label="Choose the workbook" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRep(null); setErr(null); }} />
                  <Button onClick={() => input.current?.click()}><FileUp className="size-4" aria-hidden="true" />{file ? "Choose another file" : "Choose the workbook"}</Button>
                  <Button variant="ghost" onClick={() => void downloadFile("/setup-workbook/template", "WFX_Import_Template.xlsx").catch((e) => setErr(e instanceof Error ? e.message : "Could not download"))}><Download className="size-4" aria-hidden="true" />Download the template</Button>
                  {file && <span className="text-small text-fg-muted">{file.name}</span>}
                  {file && <Button variant="secondary" loading={busy === "check"} onClick={() => void check()}>Check the file (writes nothing)</Button>}
                </div>
                {err && <p role="alert" className="text-small text-danger">{err}</p>}
                {rep && (
                  <div className="space-y-3">
                    <p className="text-small" role="status">{rep.can_commit ? <Badge tone="success">Ready</Badge> : <Badge tone="danger">Fix these first</Badge>} {Object.entries(counts).filter(([k, v]) => typeof v === "number" && v > 0 && ["tasks", "subtasks", "milestones", "dependencies", "grids", "grid_rows"].includes(k)).map(([k, v]) => `${v} ${k.replace("_", " ")}`).join(" · ")}</p>
                    {rep.blocking.length > 0 && <ul className="list-disc pl-5 text-small text-danger">{rep.blocking.map((b) => <li key={b}>{b}</li>)}</ul>}
                    {rep.issues.filter((i) => i.severity === "error").slice(0, 5).map((i, n) => <p key={n} className="text-small text-danger">{i.message}</p>)}
                    {rep.review && <ImportReview review={rep.review} decisions={decisions} setDecisions={setDecisions} drafts={asDrafts} setDrafts={setAsDrafts} />}
                    {mode === "overwrite" && <label className="flex items-start gap-2 rounded-ctl border border-warning-line bg-warning-soft p-3 text-small"><input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} /><span>I understand this <b>replaces the project&rsquo;s plan</b>. The current plan is kept as Version {next}.</span></label>}
                    <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={busy === "import"} disabled={!rep.can_commit || (mode === "overwrite" && !sure)} onClick={() => void run()}>{mode === "overwrite" ? "Overwrite the plan" : "Add the data"}</Button></div>
                  </div>
                )}
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/** The plans this project has had before an overwrite: Version 0, then 1, 2 ... */
export function ProjectVersionsButton({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Version[] | null>(null);
  const [tasks, setTasks] = useState<Record<number, string[]>>({});
  useEffect(() => { if (open) api<{ items: Version[] }>(`/projects/${projectId}/versions`).then((r) => setItems(r.items)).catch(() => setItems([])); }, [open, projectId]);
  async function show(v: number) { if (!tasks[v]) { const r = await api<{ tasks_list: { title: string }[] }>(`/projects/${projectId}/versions/${v}`).catch(() => null); setTasks((t) => ({ ...t, [v]: (r?.tasks_list ?? []).map((x) => x.title) })); } }
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}><History className="size-4" aria-hidden="true" />Versions</Button>
      {open && (
        <Dialog open onOpenChange={(o) => { if (!o) setOpen(false); }}>
          <DialogContent title="Versions of this project's plan" description="Each time an import overwrites the plan, the plan it had is kept here, numbered from 0." className="max-h-[85vh] max-w-2xl overflow-y-auto">
            {items === null ? <p className="text-small text-fg-muted">Loading…</p> : items.length === 0 ? <p className="rounded-ctl border border-dashed border-line-strong p-4 text-small text-fg-muted">No version yet. The first time an import overwrites this plan, the old plan is saved as Version 0.</p> : (
              <ol className="space-y-2">
                {[...items].reverse().map((v) => (
                  <li key={v.version} className="rounded-card border border-line p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2"><b className="text-body">Version {v.version}</b><span className="text-caption text-fg-muted">{when(v.created_at)}{v.created_by ? ` · replaced by ${v.created_by}` : ""}</span></div>
                    <p className="text-small text-fg-muted">{v.tasks} tasks and milestones · {v.detail_lines} detail lines{v.source ? ` · replaced by file ${v.source}` : ""}</p>
                    <details onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) void show(v.version); }} className="mt-1 text-small"><summary className="cursor-pointer text-primary">See the tasks</summary>
                      <ul className="mt-1 max-h-48 list-disc overflow-y-auto pl-5 text-fg-muted">{(tasks[v.version] ?? ["Loading…"]).map((t, i) => <li key={i}>{t}</li>)}</ul></details>
                  </li>
                ))}
              </ol>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
