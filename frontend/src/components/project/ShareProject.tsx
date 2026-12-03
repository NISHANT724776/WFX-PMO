"use client";

import { Eye, Share2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useToast } from "@/components/Toast";
import { api } from "@/lib/api";

type Grant = { id: string; name: string; designation: string | null; level: "full" | "view" };
type Person = { id: string; name: string; designation?: string | null };

/** Share for viewing: someone who works on the project (a PM, an AM on their own projects) lets another person see it without changing anything. */
export default function ShareProjectButton({ projectId }: { projectId: string }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    api<{ items: Grant[] }>(`/projects/${projectId}/viewers`).then((r) => setGrants(r.items)).catch(() => {});
    api<{ items: Person[] }>("/my/adhoc/people").then((r) => setPeople(r.items)).catch(() => {});
  }, [open, projectId]);
  const run = async (fn: () => Promise<{ items: Grant[] }>, msg: string) => {
    setBusy(true);
    try { setGrants((await fn()).items); toast.success(msg); setPick(""); } catch (e) { toast.err(e instanceof Error ? e.message : "That did not work"); } finally { setBusy(false); }
  };
  const have = new Set(grants.map((g) => g.id));
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex h-10 items-center gap-1.5 rounded-btn border-[1.5px] border-line-strong bg-surface px-4 text-small font-medium text-fg transition-colors hover:bg-surface-2"><Share2 className="size-4" aria-hidden="true" />Share</button>
      {open && (
        <Dialog open onOpenChange={(o) => { if (!o) setOpen(false); }}>
          <DialogContent title="Share for viewing" description="The people you add here can open this project and see everything on it, but cannot change anything." className="max-w-lg">
            <div className="flex gap-2">
              <select aria-label="Person to share with" value={pick} onChange={(e) => setPick(e.target.value)} className="h-9 min-w-0 flex-1 rounded-ctl border border-line bg-surface px-2 text-small text-fg">
                <option value="">Choose a person…</option>
                {people.filter((p) => !have.has(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}{p.designation ? ` · ${p.designation}` : ""}</option>)}
              </select>
              <Button disabled={!pick || busy} onClick={() => void run(() => api(`/projects/${projectId}/viewers`, { method: "POST", body: { user_id: pick } }), "Shared for viewing.")}><Eye className="size-4" />Share</Button>
            </div>
            <ul className="mt-3 max-h-72 divide-y divide-line overflow-y-auto">
              {grants.length === 0 ? <li className="py-3 text-small text-fg-muted">Nobody has been given this project yet.</li> : grants.map((g) => (
                <li key={g.id} className="flex items-center gap-2 py-2 text-small">
                  <span className="min-w-0 flex-1 truncate text-fg">{g.name}{g.designation && <span className="text-fg-muted"> · {g.designation}</span>}</span>
                  <span className={g.level === "view" ? "rounded-full bg-surface-2 px-2 py-0.5 text-xs text-fg-muted" : "rounded-full bg-success-soft px-2 py-0.5 text-xs text-success"}>{g.level === "view" ? "View only" : "Works on it"}</span>
                  {g.level === "view" && <button type="button" aria-label={`Stop sharing with ${g.name}`} disabled={busy} onClick={() => void run(() => api(`/projects/${projectId}/viewers/${g.id}`, { method: "DELETE" }), "No longer shared.")} className="grid size-7 place-items-center rounded-md text-fg-muted hover:bg-danger-soft hover:text-danger"><X className="size-4" /></button>}
                </li>
              ))}
            </ul>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
