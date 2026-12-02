"use client";

import { Paperclip, UploadCloud, X } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { apiUpload } from "@/lib/api";
import { cn } from "@/lib/cn";

const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * Closing a task asks for two things: what was done (Remarks) and the proof (Attachments). The files are attached to the task and the remarks are added to its Remarks column,
 * so both show in the plan. If there is genuinely nothing to attach, say so with the tick. `onConfirm` then closes the task with the remarks.
 */
export default function CloseTaskDialog({ projectId, task, onCancel, onConfirm, entityType = "work_item", heading = "Close this task", also = [] }: { projectId: string; task: { id: string; title: string }; onCancel: () => void; onConfirm: (remarks: string) => Promise<unknown>; entityType?: "work_item" | "detail_row"; heading?: string; also?: string[] }) {
  const [remarks, setRemarks] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [none, setNone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const add = (list: FileList | File[]) => { const picked = Array.from(list); setFiles((f) => [...f, ...picked].slice(0, 20)); }; // copied at once: the browser empties a FileList when the input is reset
  const ready = remarks.trim().length >= 3 && (files.length > 0 || none);

  async function close() {
    setBusy(true); setErr(null);
    try {
      for (const id of [task.id, ...also]) for (const f of files) await apiUpload(`/projects/${projectId}/attachments`, f, { entity_type: entityType, entity_id: id }); // several tasks closed together each keep the proof
      await onConfirm(remarks.trim());
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not close the task"); setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onCancel(); }}>
      <DialogContent title={heading} description={task.title} className="max-w-xl">
        <div className="space-y-4">
          <label className="block text-small font-medium">Remarks <span className="text-danger">*</span>
            <Textarea autoFocus rows={4} maxLength={1500} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="What was done? Anything the next person should know." className="mt-1" aria-describedby="close-hint" />
          </label>
          <div>
            <div className="text-small font-medium">Attachments <span className="text-danger">*</span></div>
            <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) add(e.dataTransfer.files); }}
              className={cn("mt-1 rounded-card border-2 border-dashed p-4 text-center transition-colors", over ? "border-brand bg-brand-soft" : "border-line")}>
              <UploadCloud className="mx-auto size-6 text-fg-subtle" aria-hidden="true" />
              <p className="mt-1 text-small text-fg-muted">Drop the files here, or</p>
              <Button type="button" className="mt-2" variant="secondary" size="sm" onClick={() => input.current?.click()}>Choose files</Button>
              <input ref={input} type="file" multiple hidden aria-label="Choose files to attach" onChange={(e) => { if (e.target.files?.length) add(e.target.files); e.target.value = ""; }} />
            </div>
            {files.length > 0 && (
              <ul className="mt-2 space-y-1" aria-label="Files to attach">
                {files.map((f, i) => <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-ctl border border-line px-2.5 py-1.5 text-small"><Paperclip className="size-4 shrink-0 text-fg-subtle" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="text-caption text-fg-muted">{size(f.size)}</span>
                  <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="rounded p-0.5 text-fg-muted hover:text-danger"><X className="size-4" /></button></li>)}
              </ul>
            )}
            {files.length === 0 && <label className="mt-2 flex items-center gap-2 text-small text-fg-muted"><input type="checkbox" checked={none} onChange={(e) => setNone(e.target.checked)} />There is nothing to attach for this task</label>}
          </div>
          <p id="close-hint" className="text-caption text-fg-muted">Both appear on the task in the plan: the remarks in the Remarks column, the files in Attachments, where anyone can open or download them.</p>
          {err && <p role="alert" className="text-small text-danger">{err}</p>}
          <div className="flex justify-end gap-2"><Button variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button><Button loading={busy} disabled={!ready} onClick={() => void close()}>{also.length ? `Close ${also.length + 1} tasks` : "Close the task"}</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
