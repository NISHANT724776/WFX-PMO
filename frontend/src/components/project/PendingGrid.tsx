"use client";

import { Fragment, useState } from "react";
import { useToast } from "@/components/Toast";
import { Badge, Button, Input, Select, Slip } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { PENDING_LABEL, fmt, today, type PendingItem, type Status } from "@/lib/plan";

const OWNERS = ["customer", "wfx", "external", "internal"] as const;
type RowAct = { id: string; mode: "close" | "revise"; date: string; text: string; approve: boolean };

/**
 * The pending list, worked on in place: change the status or who it is pending with from the row, close or reopen it, move its date
 * (a revision with a reason), or tick several rows and act on all of them. Click the description to open the full item.
 */
export default function PendingGrid({ projectId, items, statuses, canWrite, canApprove, onOpen, onChanged }: {
  projectId: string; items: PendingItem[]; statuses: Status[]; canWrite: boolean; canApprove: boolean; onOpen: (id: string) => void; onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [row, setRow] = useState<RowAct | null>(null);
  const [busy, setBusy] = useState(false);
  const [bulk, setBulk] = useState<{ mode: "close" | "with" | "owner" | "status" | "trash"; value: string; note: string } | null>(null);
  const allPicked = items.length > 0 && items.every((p) => picked.has(p.id));
  const pick = (id: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try { await fn(); toast.ok(ok); await onChanged(); return true; }
    catch (e) { toast.err(e instanceof Error ? e.message : "That did not work"); return false; }
    finally { setBusy(false); }
  }
  const act = (ids: string[], body: Record<string, unknown>) => api<{ done: number; skipped: number }>(`/projects/${projectId}/pending-items/actions`, { method: "POST", body: { ids, ...body } });
  const plural = (n: number) => `${n} item${n === 1 ? "" : "s"}`;

  async function doRow() {
    if (!row) return;
    const ok = row.mode === "close"
      ? await run(() => act([row.id], { action: "close", closure_date: row.date, note: row.text || null }), "Closed")
      : await run(() => api(`/projects/${projectId}/pending-items/${row.id}/revisions`, { method: "POST", body: { field: "target_date", new_date: row.date, reason: row.text, approve: row.approve } }), row.approve ? "Date moved" : "Date change proposed for approval");
    if (ok) setRow(null);
  }
  async function doBulk() {
    if (!bulk) return;
    const ids = [...picked];
    const note = bulk.note.trim() || null;
    const ok = bulk.mode === "trash"
      ? await run(() => api(`/projects/${projectId}/lifecycle/dependency_item/bulk`, { method: "POST", body: { ids, action: "delete", confirm: true } }), `${plural(ids.length)} moved to the trash (restore them from Archive)`)
      : await run(() => act(ids, bulk.mode === "close" ? { action: "close", closure_date: bulk.value || today(), note } : bulk.mode === "status" ? { action: "status", status: bulk.value, note }
        : { action: "update", note, ...(bulk.mode === "with" ? { pending_with: bulk.value } : { owner_name: bulk.value }) }), `${plural(ids.length)} updated`);
    if (ok) { setBulk(null); setPicked(new Set()); }
  }

  return (
    <div>
      {canWrite && picked.size > 0 && (
        <div className="sticky top-0 z-10 mb-2 flex flex-wrap items-end gap-2 rounded-ctl border border-brand/40 bg-brand-soft px-3 py-2 text-sm">
          <b className="pb-1.5">{picked.size} selected</b>
          {!bulk && <>
            <Button variant="ghost" onClick={() => setBulk({ mode: "close", value: today(), note: "" })}>Close</Button>
            <Button variant="ghost" onClick={() => setBulk({ mode: "with", value: "customer", note: "" })}>Pending with…</Button>
            <Button variant="ghost" onClick={() => setBulk({ mode: "owner", value: "", note: "" })}>Owner…</Button>
            <Button variant="ghost" onClick={() => setBulk({ mode: "status", value: statuses[0]?.code ?? "", note: "" })}>Status…</Button>
            <Button variant="danger" onClick={() => setBulk({ mode: "trash", value: "", note: "" })}>Move to trash</Button>
            <button type="button" className="pb-1.5 text-xs text-fg-muted underline" onClick={() => setPicked(new Set())}>Clear</button>
          </>}
          {bulk && <>
            {bulk.mode === "close" && <label className="text-xs text-fg-muted">Closed on<Input type="date" max={today()} value={bulk.value} onChange={(e) => setBulk({ ...bulk, value: e.target.value })} /></label>}
            {bulk.mode === "with" && <label className="text-xs text-fg-muted">Pending with<Select value={bulk.value} onChange={(e) => setBulk({ ...bulk, value: e.target.value })}>{OWNERS.map((o) => <option key={o} value={o}>{PENDING_LABEL[o]}</option>)}</Select></label>}
            {bulk.mode === "owner" && <label className="text-xs text-fg-muted">Owner<Input autoFocus value={bulk.value} onChange={(e) => setBulk({ ...bulk, value: e.target.value })} /></label>}
            {bulk.mode === "status" && <label className="text-xs text-fg-muted">Status<Select value={bulk.value} onChange={(e) => setBulk({ ...bulk, value: e.target.value })}>{statuses.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}</Select></label>}
            {bulk.mode === "trash" ? <span className="pb-1.5 text-danger">Move {plural(picked.size)} to the trash? They can be restored from Archive.</span>
              : <label className="min-w-56 flex-1 text-xs text-fg-muted">Note (added to remarks)<Input value={bulk.note} onChange={(e) => setBulk({ ...bulk, note: e.target.value })} placeholder="optional" /></label>}
            <Button variant={bulk.mode === "trash" ? "danger" : "primary"} disabled={busy || (bulk.mode === "owner" && !bulk.value.trim())} onClick={doBulk}>{bulk.mode === "trash" ? "Move to trash" : `Apply to ${plural(picked.size)}`}</Button>
            <Button variant="ghost" onClick={() => setBulk(null)}>Cancel</Button>
          </>}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line-strong uppercase text-fg-muted"><tr>
            {canWrite && <th className="w-6 py-2"><input type="checkbox" aria-label="Select all" checked={allPicked} onChange={(e) => setPicked(e.target.checked ? new Set(items.map((p) => p.id)) : new Set())} /></th>}
            <th className="py-2 pr-3">Item</th><th className="pr-3">With</th><th className="pr-3">Owner</th><th className="pr-3">Target</th><th className="pr-3">Revised</th><th className="pr-3">Closed</th><th className="pr-3">Status</th><th className="pr-3">Flag</th>{canWrite && <th className="text-right">Actions</th>}
          </tr></thead>
          <tbody>
            {items.map((p) => (
              <Fragment key={p.id}>
                <tr className={cn("border-b border-line align-middle hover:bg-surface-2", picked.has(p.id) && "bg-brand-soft/50", p.is_closed && "text-fg-muted")}>
                  {canWrite && <td className="py-1"><input type="checkbox" aria-label={`Select ${p.description.slice(0, 40)}`} checked={picked.has(p.id)} onChange={(e) => pick(p.id, e.target.checked)} /></td>}
                  <td className="max-w-md py-1.5 pr-3"><button type="button" className="text-left hover:text-primary hover:underline" onClick={() => onOpen(p.id)}>{p.category && <span className="mr-1 text-fg-subtle">{p.category} ›</span>}{p.description}</button></td>
                  <td className="pr-3">{canWrite ? (
                    <select aria-label="Pending with" className="rounded-ctl border border-transparent bg-transparent px-1 py-0.5 hover:border-line focus:border-brand" value={p.pending_with} disabled={busy}
                      onChange={(e) => run(() => act([p.id], { action: "update", pending_with: e.target.value }), `Now pending with ${PENDING_LABEL[e.target.value]}`)}>
                      {OWNERS.map((o) => <option key={o} value={o}>{PENDING_LABEL[o]}</option>)}</select>) : PENDING_LABEL[p.pending_with]}</td>
                  <td className="pr-3">{p.owner_name}</td>
                  <td className="whitespace-nowrap pr-3">{fmt(p.original_target_date)}</td>
                  <td className="whitespace-nowrap pr-3">{p.revised_target_date ? <span className="font-medium text-primary">{fmt(p.revised_target_date)}</span> : fmt(p.revised_target_date)}<Slip days={p.slippage_days} /></td>
                  <td className="whitespace-nowrap pr-3">{fmt(p.actual_closure_date)}</td>
                  <td className="pr-3">{canWrite && statuses.length ? (
                    <select aria-label="Status" className="max-w-36 rounded-ctl border border-transparent bg-transparent px-1 py-0.5 hover:border-line focus:border-brand" disabled={busy}
                      value={statuses.find((s) => s.label === p.status_raw)?.code ?? ""} onChange={(e) => e.target.value && run(() => act([p.id], { action: "status", status: e.target.value }), "Status changed")}>
                      {!statuses.some((s) => s.label === p.status_raw) && <option value="">{p.status_raw ?? "—"}</option>}
                      {statuses.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}</select>) : p.status_raw}</td>
                  <td className="pr-3">{p.is_overdue ? <Badge tone="red">{p.days_late}d late</Badge> : p.is_closed ? <Badge tone="green">closed</Badge> : null}</td>
                  {canWrite && <td className="whitespace-nowrap py-1 text-right">
                    {p.is_closed
                      ? <button type="button" disabled={busy} className="rounded-ctl border border-line px-2 py-0.5 hover:bg-surface-2 disabled:opacity-50 text-fg" onClick={() => run(() => act([p.id], { action: "reopen" }), "Reopened")}>Reopen</button>
                      : <>
                        <button type="button" disabled={busy} className="rounded-ctl border border-line px-2 py-0.5 hover:bg-surface-2 disabled:opacity-50 font-medium text-success" onClick={() => setRow({ id: p.id, mode: "close", date: today(), text: "", approve: false })}>Close</button>
                        <button type="button" disabled={busy} className="ml-1 rounded-ctl border border-line px-2 py-0.5 hover:bg-surface-2 disabled:opacity-50 text-fg" onClick={() => setRow({ id: p.id, mode: "revise", date: p.effective_target_date ?? today(), text: "", approve: canApprove })}>Move date</button>
                      </>}
                    <button type="button" className="ml-1 rounded-ctl border border-line px-2 py-0.5 hover:bg-surface-2 disabled:opacity-50 text-fg-muted" onClick={() => onOpen(p.id)}>Open</button>
                  </td>}
                </tr>
                {row?.id === p.id && (
                  <tr className="border-b border-line bg-surface-2"><td colSpan={10} className="px-3 py-2">
                    <div className="flex flex-wrap items-end gap-2">
                      <b className="pb-1.5 text-sm">{row.mode === "close" ? "Close this item" : "Move the target date"}</b>
                      <label className="text-xs text-fg-muted">{row.mode === "close" ? "Closed on" : "New date"}<Input type="date" max={row.mode === "close" ? today() : undefined} value={row.date} onChange={(e) => setRow({ ...row, date: e.target.value })} /></label>
                      <label className="min-w-64 flex-1 text-xs text-fg-muted">{row.mode === "close" ? "Note (added to remarks)" : "Reason *"}<Input autoFocus value={row.text} onChange={(e) => setRow({ ...row, text: e.target.value })} placeholder={row.mode === "close" ? "e.g. received by mail" : "Why the date moves"} /></label>
                      {row.mode === "revise" && canApprove && <label className="flex items-center gap-1 pb-2 text-xs text-fg"><input type="checkbox" checked={row.approve} onChange={(e) => setRow({ ...row, approve: e.target.checked })} /> approve now</label>}
                      <Button disabled={busy || !row.date || (row.mode === "revise" && row.text.trim().length < 3)} onClick={doRow}>{row.mode === "close" ? "Close it" : row.approve ? "Move the date" : "Propose the date"}</Button>
                      <Button variant="ghost" onClick={() => setRow(null)}>Cancel</Button>
                    </div>
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
