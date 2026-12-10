"use client";

import { Paperclip, UploadCloud, X } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { rawFetch } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { SupportTask } from "@/lib/support";

const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Completing a support task takes its proof (one or more files) and optional remarks. The actual finish date is set to today by the server. */
export default function CompleteDialog({ task, onCancel, onDone }: { task: SupportTask; onCancel: () => void; onDone: (t: SupportTask) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const add = (list: FileList | File[]) => { const picked = Array.from(list); setFiles((f) => [...f, ...picked].slice(0, 20)); };

  async function complete() {
    setBusy(true); setErr(null);
    try {
      const form = new FormData();
      files.forEach((f) => form.append("files", f));
      form.append("remarks", remarks.trim());
      const res = await rawFetch(`/support/tasks/${task.id}/complete`, { method: "POST", body: form });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(typeof data?.detail === "string" ? data.detail : "Could not complete the task");
      onDone(data as SupportTask);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not complete the task"); setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onCancel(); }}>
      <DialogContent title="Complete this task" description={`${task.external_ref ?? task.ref} · ${task.title}`} className="max-w-xl">
        <div className="space-y-4">
          <div>
            <div className="text-small font-medium">Proof <span className="text-danger">*</span></div>
            <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
              className={cn("mt-1 flex flex-col items-center gap-2 rounded-ctl border-2 border-dashed px-4 py-6 text-center transition-colors", over ? "border-brand bg-brand-soft" : "border-line-strong bg-surface-2")}>
              <UploadCloud className="size-6 text-fg-muted" aria-hidden="true" />
              <p className="text-small text-fg-muted">Drop the proof here: a screenshot, the customer&rsquo;s confirmation e-mail, a report, a file.</p>
              <input ref={input} type="file" multiple className="hidden" onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
              <Button size="sm" variant="secondary" onClick={() => input.current?.click()}><Paperclip className="size-4" aria-hidden="true" />Choose files</Button>
            </div>
            {files.length > 0 && (
              <ul className="mt-2 space-y-1">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-md bg-surface-2 px-3 py-1.5 text-small">
                    <Paperclip className="size-3.5 text-fg-muted" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="text-caption text-fg-muted">{size(f.size)}</span>
                    <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, k) => k !== i))} className="rounded p-0.5 text-fg-muted hover:text-danger"><X className="size-3.5" /></button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <label className="block text-small font-medium">Remarks
            <Textarea rows={3} maxLength={1500} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="What was done? Added to the task's Remarks." className="mt-1" />
          </label>
          <p className="text-caption text-fg-muted">The actual finish date is set to today when you complete it.</p>
          {err && <p role="alert" className="text-small text-danger">{err}</p>}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button loading={busy} disabled={files.length === 0} onClick={() => void complete()}>Complete task</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
