"use client";

import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Select, Switch, Textarea } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { downloadFile } from "@/lib/api";
import { cn } from "@/lib/cn";
import { postForm, type Role } from "@/lib/support";

const NONE = "__none";
const TONE = { ok: "success", warning: "warning", error: "danger", skipped: "neutral", new: "info", created: "success" } as const;
const WORD = { ok: "Ready", warning: "Ready, with notes", error: "Not imported", skipped: "Skipped", new: "New", created: "Created" } as const;

function FilePick({ file, onFile, label }: { file: File | null; onFile: (f: File) => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-ctl border border-dashed border-line-strong bg-surface-2 px-4 py-3">
      <FileSpreadsheet className="size-5 text-fg-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-small">{file ? file.name : label}</span>
      <input ref={ref} type="file" accept=".xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
      <Button size="sm" variant="secondary" onClick={() => ref.current?.click()}><Upload className="size-4" aria-hidden="true" />{file ? "Choose another" : "Choose file"}</Button>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ allocation sheet
type AllocRow = { sheet: string; row: number; customer: string; department: string | null; status: keyof typeof TONE; changes: string[]; warnings: string[] };
type AllocRes = {
  committed: boolean; sheets: { name: string; department: { id: string; name: string } | null; rows: number; note: string | null }[]; rows: AllocRow[];
  departments: { id: string; name: string }[];
  summary: { rows: number; customers: number; slots: number; departments_added: number; skipped: number; errors: number; unmatched_people: string[]; unmatched_customers: string[] };
};

/** The allocation sheet (one sheet per department, one row per customer, one column per role). Previewed first, saved on Import. */
export function AllocationImportDialog({ customer, onClose, onDone }: { customer?: { id: string; name: string }; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [res, setRes] = useState<AllocRes | null>(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState(false);

  async function run(f: File, m: Record<string, string>, commit: boolean) {
    setBusy(true);
    try {
      const r = await postForm<AllocRes>("/support/import/allocation", { customer_id: customer?.id, sheet_departments: JSON.stringify(m), commit: String(commit) }, f);
      if (commit) {
        toast.success(`Allocation imported: ${r.summary.customers} customer${r.summary.customers === 1 ? "" : "s"}, ${r.summary.slots} role${r.summary.slots === 1 ? "" : "s"} set.`);
        onDone();
      } else setRes(r);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not read the file"); } finally { setBusy(false); }
  }
  const pick = (f: File) => { setFile(f); setMap({}); setRes(null); void run(f, {}, false); };
  const setDept = (sheet: string, id: string) => { const m = { ...map, [sheet]: id === NONE ? "" : id }; setMap(m); if (file) void run(file, m, false); };
  const rows = (res?.rows ?? []).filter((r) => !problems || r.status === "error" || r.status === "warning");
  const ready = res ? res.rows.filter((r) => r.status === "ok" || r.status === "warning").length : 0;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title={customer ? `Import allocation · ${customer.name}` : "Import the allocation sheet"} className="max-w-5xl"
        description="One sheet per department (named after it, e.g. 'Project Allocation ERP'), one row per customer, one column per role. People are matched to users by name; an empty cell leaves that role as it is.">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-72 flex-1"><FilePick file={file} onFile={pick} label="The allocation sheet (.xlsx)" /></div>
            <Button variant="ghost" size="sm" onClick={() => void downloadFile("/support/import/allocation/template", "Customer_Allocation_Template.xlsx").catch(() => toast.error("Download failed"))}><Download className="size-4" aria-hidden="true" />Template</Button>
          </div>
          {busy && !res && <p className="text-small text-fg-muted">Reading the file…</p>}
          {res && (
            <>
              <div className="rounded-card border border-line">
                <div className="border-b border-line bg-surface-2 px-4 py-2 text-caption font-semibold uppercase tracking-wide text-fg-muted">Sheets and their departments</div>
                <ul className="divide-y divide-line">
                  {res.sheets.map((s) => (
                    <li key={s.name} className="flex flex-wrap items-center gap-3 px-4 py-2">
                      <span className="min-w-48 flex-1 text-small font-medium">{s.name} <span className="font-normal text-fg-muted">· {s.rows} row{s.rows === 1 ? "" : "s"}</span></span>
                      <Select aria-label={`Department for ${s.name}`} className="h-9 w-56" value={map[s.name] || s.department?.id || NONE} onValueChange={(v) => setDept(s.name, v)}
                        options={[{ value: NONE, label: "Pick the department" }, ...res.departments.map((d) => ({ value: d.id, label: d.name }))]} />
                      {s.note && <span className="text-caption text-warning">{s.note}</span>}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {([["Rows", res.summary.rows], ["Customers", res.summary.customers], ["Roles to set", res.summary.slots], ["Departments to add", res.summary.departments_added], ["Not imported", res.summary.errors]] as const).map(([l, n]) => (
                  <div key={l} className="rounded-card border border-line bg-surface px-3 py-2"><div className="text-caption text-fg-muted">{l}</div><div className={cn("text-xl tabular", l === "Not imported" && n > 0 && "text-danger")}>{n}</div></div>
                ))}
              </div>
              {(res.summary.unmatched_customers.length > 0 || res.summary.unmatched_people.length > 0) && (
                <div className="space-y-1 rounded-ctl bg-warning-soft px-3 py-2 text-small text-warning">
                  {res.summary.unmatched_customers.length > 0 && <p><b>{res.summary.unmatched_customers.length} customer{res.summary.unmatched_customers.length === 1 ? " is" : "s are"} not in Masters › Customers:</b> {res.summary.unmatched_customers.slice(0, 12).join(", ")}{res.summary.unmatched_customers.length > 12 ? " …" : ""}</p>}
                  {res.summary.unmatched_people.length > 0 && <p><b>{res.summary.unmatched_people.length} name{res.summary.unmatched_people.length === 1 ? "" : "s"} did not match a user</b> (left unchanged): {res.summary.unmatched_people.slice(0, 15).join(", ")}{res.summary.unmatched_people.length > 15 ? " …" : ""}</p>}
                </div>
              )}
              <div className="flex items-center justify-between"><span className="text-small font-medium">Row by row</span><Switch label="Only rows with problems" checked={problems} onCheckedChange={setProblems} /></div>
              <div className="max-h-[38vh] overflow-auto rounded-card border border-line">
                <table className="w-full text-small">
                  <thead className="sticky top-0 bg-surface-2 text-left text-caption text-fg-muted"><tr><th className="px-3 py-2">Sheet · row</th><th className="px-3 py-2">Customer</th><th className="px-3 py-2">Department</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">What changes</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {rows.map((r) => (
                      <tr key={`${r.sheet}-${r.row}`} className="align-top">
                        <td className="whitespace-nowrap px-3 py-2 text-fg-muted">{r.sheet} · {r.row}</td>
                        <td className="px-3 py-2 font-medium">{r.customer}</td>
                        <td className="px-3 py-2">{r.department ?? "–"}</td>
                        <td className="px-3 py-2"><Badge tone={TONE[r.status]}>{WORD[r.status]}</Badge></td>
                        <td className="px-3 py-2">{r.changes.length ? r.changes.join(" · ") : <span className="text-fg-subtle">Nothing new</span>}{r.warnings.map((w) => <div key={w} className="text-caption text-warning">{w}</div>)}</td>
                      </tr>
                    ))}
                    {rows.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-fg-muted">No rows to show.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
        <div className="mt-5 flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!file || !res || ready === 0} loading={busy && !!res} onClick={() => file && void run(file, map, true)}>Import {ready || ""} row{ready === 1 ? "" : "s"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------------------------------------ issue IDs
type IssueItem = { issue_id: string; title: string; department: string | null; role: string | null; assignee: string | null; priority: string; due_date: string | null; status: keyof typeof TONE; note: string | null; ref: string | null };
type IssueRes = { committed: boolean; items: IssueItem[]; summary: { new: number; skipped: number; errors: number; queued: number } };

/** Support tasks from issue IDs: paste them (one per line, a title after the ID if you have it) or upload the issues sheet. */
export function IssueImportDialog({ customer, departments, roles, onClose, onDone }: {
  customer: { id: string; name: string }; departments: { id: string; name: string }[]; roles: Role[]; onClose: () => void; onDone: () => void;
}) {
  const toast = useToast();
  const [mode, setMode] = useState<"paste" | "excel">("paste");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [dept, setDept] = useState(departments[0]?.id ?? NONE);
  const [role, setRole] = useState(roles.find((r) => r.code === "support_exec_1")?.id ?? NONE);
  const [res, setRes] = useState<IssueRes | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(commit: boolean) {
    if (mode === "paste" && !text.trim()) { toast.error("Paste at least one issue ID."); return; }
    if (mode === "excel" && !file) { toast.error("Choose the issues sheet."); return; }
    setBusy(true);
    try {
      const r = await postForm<IssueRes>("/support/import/tasks", {
        customer_id: customer.id, text: mode === "paste" ? text : undefined, department_id: dept === NONE ? undefined : dept, role_id: role === NONE ? undefined : role, commit: String(commit),
      }, mode === "excel" ? file : null);
      if (commit) { toast.success(`${r.summary.new} support task${r.summary.new === 1 ? "" : "s"} created${r.summary.queued ? `, ${r.summary.queued} waiting in a queue` : ""}.`); onDone(); }
      else setRes(r);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not read the issues"); } finally { setBusy(false); }
  }
  const reset = () => setRes(null);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title={`Import issues · ${customer.name}`} className="max-w-4xl"
        description="Each new issue ID becomes a support task, given to whoever holds its role for that department. An ID already imported for this customer is skipped.">
        <div className="space-y-4">
          <div role="tablist" className="inline-flex rounded-ctl border border-line bg-surface-2 p-1">
            {([["paste", "Paste issue IDs"], ["excel", "Excel file"]] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => { setMode(k); reset(); }} className={cn("rounded-md px-4 py-1.5 text-small font-medium", mode === k ? "bg-brand text-brand-on shadow-soft" : "text-fg-muted hover:text-fg")}>{l}</button>)}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-small font-medium">Department (unless the row says)
              <Select aria-label="Department" className="mt-1" value={dept} onValueChange={(v) => { setDept(v); reset(); }} options={[{ value: NONE, label: "Whole customer" }, ...departments.map((d) => ({ value: d.id, label: d.name }))]} />
            </label>
            <label className="text-small font-medium">Role (unless the row says)
              <Select aria-label="Role" className="mt-1" value={role} onValueChange={(v) => { setRole(v); reset(); }} options={[{ value: NONE, label: "No role" }, ...roles.map((r) => ({ value: r.id, label: r.name }))]} />
            </label>
          </div>
          {mode === "paste" ? (
            <div>
              <Textarea aria-label="Issue IDs" rows={6} value={text} onChange={(e) => { setText(e.target.value); reset(); }} placeholder={"HD-1001 GRN report shows wrong totals\nHD-1002: Invoice print cuts the footer\nHD-1003"} className="font-mono text-small" />
              <p className="mt-1 text-caption text-fg-muted">One per line: the issue ID, then the title if you have it. Rows copied straight from Excel work too, in the template&rsquo;s order: Issue ID, Issue Description, Issue Type, Raised By, Department, Role, Priority, Due date, Estimate, Remarks.</p>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-72 flex-1"><FilePick file={file} onFile={(f) => { setFile(f); reset(); }} label="The issues sheet (.xlsx)" /></div>
              <Button variant="ghost" size="sm" onClick={() => void downloadFile("/support/import/tasks/template", "Support_Issues_Template.xlsx").catch(() => toast.error("Download failed"))}><Download className="size-4" aria-hidden="true" />Template</Button>
            </div>
          )}
          {res && (
            <>
              <p className="text-small"><b>{res.summary.new}</b> new · {res.summary.skipped} already imported · {res.summary.errors} with problems{res.summary.queued ? ` · ${res.summary.queued} will wait in a queue (nobody holds the role)` : ""}</p>
              <div className="max-h-[36vh] overflow-auto rounded-card border border-line">
                <table className="w-full text-small">
                  <thead className="sticky top-0 bg-surface-2 text-left text-caption text-fg-muted"><tr><th className="px-3 py-2">Issue</th><th className="px-3 py-2">Title</th><th className="px-3 py-2">Department · role</th><th className="px-3 py-2">Goes to</th><th className="px-3 py-2">Result</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {res.items.map((i, k) => (
                      <tr key={`${i.issue_id}-${k}`} className="align-top">
                        <td className="px-3 py-2 font-mono text-caption">{i.issue_id}</td>
                        <td className="px-3 py-2">{i.title}</td>
                        <td className="px-3 py-2 text-fg-muted">{[i.department ?? "Whole customer", i.role].filter(Boolean).join(" · ")}</td>
                        <td className="px-3 py-2">{i.status === "new" ? i.assignee ?? <span className="italic text-fg-muted">Queue</span> : "–"}</td>
                        <td className="px-3 py-2"><Badge tone={TONE[i.status]}>{WORD[i.status]}</Badge>{i.note && <div className="text-caption text-fg-muted">{i.note}</div>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          {!res ? <Button loading={busy} onClick={() => void run(false)}>Preview</Button>
            : <Button loading={busy} disabled={res.summary.new === 0} onClick={() => void run(true)}>Create {res.summary.new} task{res.summary.new === 1 ? "" : "s"}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
