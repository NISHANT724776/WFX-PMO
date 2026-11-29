"use client";

import { Check, ShieldCheck, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

export type Approval = { id: string; work_item_id: string; status: "pending" | "approved" | "rejected" | "cancelled"; request_note: string | null; decision_note: string | null; requested_by: string | null; approver: string | null; approver_user_id: string; created_at: string | null; decided_at: string | null; task_title?: string; project?: { id: string; code: string; name: string } };

const PILL: Record<Approval["status"], string> = { pending: "bg-warning-soft text-warning", approved: "bg-success-soft text-success", rejected: "bg-danger-soft text-danger", cancelled: "bg-surface-3 text-fg-muted" };
const LABEL: Record<Approval["status"], string> = { pending: "Waiting", approved: "Approved", rejected: "Rejected", cancelled: "Withdrawn" };

/** Approve or reject: a rejection must say why. Used in the task panel and on My Tasks. */
export function DecideBar({ projectId, approval, onDone }: { projectId: string; approval: Approval; onDone: () => void | Promise<void> }) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  async function decide(decision: "approved" | "rejected") {
    setBusy(true);
    try { await api(`/projects/${projectId}/approvals/${approval.id}/decide`, { method: "POST", body: { decision, note } }); toast.success(decision === "approved" ? "Approved." : "Rejected. The person who asked is told."); await onDone(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not save your decision"); } finally { setBusy(false); }
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Add a note (needed to reject)" aria-label="Note for your decision" className="h-9 min-w-48 flex-1 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-small text-fg outline-none focus:border-brand" />
      <Button size="sm" loading={busy} onClick={() => void decide("approved")}><Check className="size-4" aria-hidden="true" />Approve</Button>
      <Button size="sm" variant="secondary" disabled={busy || note.trim().length < 3} title={note.trim().length < 3 ? "Write why first" : undefined} onClick={() => void decide("rejected")}><X className="size-4" aria-hidden="true" />Reject</Button>
    </div>
  );
}

/** Asks someone to approve this task, and shows every answer so far. */
export default function ApprovalsPanel({ projectId, taskId }: { projectId: string; taskId: string }) {
  const { can, me } = useAuth();
  const toast = useToast();
  const canAsk = can("projects:write");
  const [items, setItems] = useState<Approval[] | null>(null);
  const [team, setTeam] = useState<{ id: string; full_name: string }[]>([]);
  const [asking, setAsking] = useState(false);
  const [who, setWho] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => { try { setItems((await api<{ items: Approval[] }>(`/projects/${projectId}/approvals?work_item_id=${taskId}`)).items); } catch { setItems([]); } }, [projectId, taskId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<{ items: { id: string; full_name: string }[] }>(`/projects/${projectId}/team`).then((r) => setTeam(r.items)).catch(() => {}); }, [projectId]);

  async function ask() {
    setBusy(true);
    try { await api(`/projects/${projectId}/approvals`, { method: "POST", body: { work_item_id: taskId, approver_user_id: who, note } }); toast.success("Sent. They are told by notification and e-mail."); setAsking(false); setWho(""); setNote(""); await load(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not ask"); } finally { setBusy(false); }
  }
  async function withdraw(a: Approval) {
    try { await api(`/projects/${projectId}/approvals/${a.id}/cancel`, { method: "POST" }); await load(); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not withdraw"); }
  }
  if (items === null || (!items.length && !canAsk)) return null;

  return (
    <section className="mb-6" aria-label="Approvals">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-blue-950"><ShieldCheck className="size-4" aria-hidden="true" />Approvals{items.length ? ` (${items.length})` : ""}</h3>
        {canAsk && !asking && <Button size="sm" variant="secondary" className="ml-auto" onClick={() => setAsking(true)}>Ask for approval</Button>}
      </div>
      {asking && (
        <div className="mb-3 space-y-2 rounded-card border-[1.5px] border-card-edge bg-surface-2/60 p-3">
          <select aria-label="Who should approve" value={who} onChange={(e) => setWho(e.target.value)} className="h-10 w-full rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-small text-fg">
            <option value="">Choose who should approve</option>{team.filter((m) => m.id !== me?.id).map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
          </select>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="What should they check? (optional)" aria-label="Note to the approver" className="h-10 w-full rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-small text-fg outline-none focus:border-brand" />
          <div className="flex justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Cancel</Button><Button size="sm" loading={busy} disabled={!who} onClick={() => void ask()}>Send request</Button></div>
        </div>
      )}
      {items.length === 0 ? <p className="text-sm text-slate-500">Nobody has been asked to approve this yet.</p> : (
        <ul className="space-y-2 text-xs">
          {items.map((a) => (
            <li key={a.id} className="rounded-xl border border-line bg-surface p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("rounded-full px-2 py-0.5 font-semibold", PILL[a.status])}>{LABEL[a.status]}</span>
                <span className="text-slate-800"><b>{a.approver ?? "Someone"}</b> was asked by {a.requested_by ?? "someone"}</span>
                <span className="text-slate-400">{a.created_at ? fmt(a.created_at.slice(0, 10)) : ""}</span>
                {a.status === "pending" && canAsk && a.approver_user_id !== me?.id && <button type="button" onClick={() => void withdraw(a)} className="ml-auto text-slate-500 underline">Withdraw</button>}
              </div>
              {a.request_note && <p className="mt-1 text-slate-600">&ldquo;{a.request_note}&rdquo;</p>}
              {a.decision_note && <p className="mt-1 text-slate-700"><b>{a.approver}:</b> {a.decision_note}</p>}
              {a.status === "pending" && a.approver_user_id === me?.id && <DecideBar projectId={projectId} approval={a} onDone={load} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
