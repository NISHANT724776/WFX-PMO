"use client";

import { Download, FileSpreadsheet, FileText, FileType2, Image as ImageIcon, Paperclip, Presentation } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { api, downloadFile } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Att = { id: string; filename: string; ext: string; size: number; note: string | null; by: string | null; at: string | null; entity_type: string; entity_id: string; where: string; title: string | null };
type Res = { items: Att[]; matched: number; page: number; total: number; bytes: number; by_type: Record<string, number> };
const ICON: Record<string, { i: typeof FileText; c: string }> = {
  xlsx: { i: FileSpreadsheet, c: "bg-success-soft text-success" }, xls: { i: FileSpreadsheet, c: "bg-success-soft text-success" }, csv: { i: FileSpreadsheet, c: "bg-success-soft text-success" },
  docx: { i: FileType2, c: "bg-info-soft text-info" }, doc: { i: FileType2, c: "bg-info-soft text-info" }, pdf: { i: FileText, c: "bg-danger-soft text-danger" },
  pptx: { i: Presentation, c: "bg-warning-soft text-warning" }, ppt: { i: Presentation, c: "bg-warning-soft text-warning" }, png: { i: ImageIcon, c: "bg-lavender-soft text-primary" }, jpg: { i: ImageIcon, c: "bg-lavender-soft text-primary" },
};
const size = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n > 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`);

/** Every file attached anywhere in this project, in one place: search it, filter by type, open the task it belongs to. */
export default function FilesTab({ projectId }: { projectId: string }) {
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [more, setMore] = useState<Att[]>([]); // pages after the first, loaded on request
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setErr(null); setMore([]); setRes(await api<Res>(`/projects/${projectId}/attachment-summary`)); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the files"); } }, [projectId]);
  useEffect(() => { void load(); }, [load]);
  const shown = useMemo(() => [...(res?.items ?? []), ...more].filter((a) => (!kind || (a.ext || "other") === kind) && (!q || `${a.filename} ${a.title ?? ""} ${a.note ?? ""}`.toLowerCase().includes(q.toLowerCase()))), [res, more, q, kind]);
  async function loadMore() { if (!res) return; setBusy(true); try { const r = await api<Res>(`/projects/${projectId}/attachment-summary?page=${Math.floor((res.items.length + more.length) / 60) + 1}`); setMore((m) => [...m, ...r.items]); } finally { setBusy(false); } }

  if (err) return <ErrorState description={err} onRetry={load} />;
  if (!res) return <Skeleton className="h-64" />;
  if (!res.total) return <EmptyState title="No files yet" description="Attach Word, Excel, PDF or PowerPoint files to a task, a delivery item or a UAT scenario and they are listed here." />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files and tasks…" aria-label="Search files" className="h-10 w-72 max-w-full rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-body outline-none focus:border-brand" />
        <button type="button" onClick={() => setKind("")} className={cn("h-9 rounded-full px-3.5 text-small font-medium", !kind ? "bg-primary text-brand-on" : "bg-surface-2 text-fg-muted hover:bg-surface-3")}>All ({res.total})</button>
        {Object.entries(res.by_type).map(([k, n]) => <button key={k} type="button" onClick={() => setKind(kind === k ? "" : k)} className={cn("h-9 rounded-full px-3.5 text-small font-medium uppercase", kind === k ? "bg-primary text-brand-on" : "bg-surface-2 text-fg-muted hover:bg-surface-3")}>{k} ({n})</button>)}
        <span className="ml-auto text-small text-fg-muted">{res.total} files · {size(res.bytes)}</span>
      </div>
      {res.items.length + more.length < res.total && <div className="flex justify-center"><button type="button" disabled={busy} onClick={() => void loadMore()} className="rounded-full bg-surface-2 px-5 py-2 text-small font-medium hover:bg-surface-3">{busy ? "Loading…" : `Show more (${res.total - res.items.length - more.length} left)`}</button></div>}
      {shown.length === 0 ? <p className="py-8 text-center text-body text-fg-muted">No file matches.</p> : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((a) => {
            const ic = ICON[a.ext] ?? { i: Paperclip, c: "bg-surface-3 text-fg-muted" };
            return (
              <li key={a.id} className="flex items-start gap-3 rounded-card border-[1.5px] border-card-edge bg-surface p-4 shadow-card transition-transform hover:-translate-y-0.5">
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-ctl", ic.c)}><ic.i className="size-5" aria-hidden /></span>
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => void downloadFile(`/projects/${projectId}/attachments/${a.id}/download`, a.filename)} className="block max-w-full truncate text-left text-body font-medium text-fg hover:underline" title={a.filename}>{a.filename}</button>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-small text-fg-muted"><Badge tone="neutral">{a.where}</Badge>{a.entity_type === "work_item" && a.title ? <Link className="truncate hover:underline" href={`/projects/${projectId}?tab=Plan&task=${a.entity_id}`}>{a.title}</Link> : null}</div>
                  <div className="mt-1 text-xs text-fg-subtle">{size(a.size)}{a.by ? ` · ${a.by}` : ""}{a.at ? ` · ${fmt(a.at.slice(0, 10))}` : ""}</div>
                  {a.note && <p className="mt-1 text-small text-fg-muted">{a.note}</p>}
                </div>
                <button type="button" aria-label={`Download ${a.filename}`} onClick={() => void downloadFile(`/projects/${projectId}/attachments/${a.id}/download`, a.filename)} className="grid size-9 shrink-0 place-items-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg"><Download className="size-4" aria-hidden /></button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
