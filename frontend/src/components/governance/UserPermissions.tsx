"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import type { Catalogue } from "./SetEditor";

type Rule = { id: string; scope_type: string; scope_id: string | null; kind: string; key: string; effect: "allow" | "deny"; value: string };
type Detail = { user: { id: string; full_name: string; email: string; account_type: string; status: string }; version: number; template: { id: string; name: string; cells: string[] }; rules: Rule[]; editable: boolean };
type Effect = "allow" | "deny";

const CELL_KINDS = ["action", "approval", "assign"];
const kindOf = (cell: string) => (cell.endsWith(".approve") ? "approval" : cell.endsWith(".assign") ? "assign" : "action");

/** One person's permissions: their set's matrix (inherited) with personal allow / deny exceptions on top.
 *  Click a box to add or undo an exception; nothing is written until Save. */
export default function UserPermissions({ userId, cat, canManage, onSaved, onDirty }: { userId: string; cat: Catalogue; canManage: boolean; onSaved: () => void; onDirty?: (d: boolean) => void }) {
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<Map<string, Effect | null>>(new Map()); // cell -> new exception (null = remove it)
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setErr(null); setD(await api<Detail>(`/access/users/${userId}`)); setPending(new Map()); }
    catch (e) { setD(null); setErr(e instanceof ApiError && e.status === 403 ? "Viewing one person's permissions needs the “Users and access: Manage” permission." : e instanceof Error ? e.message : "Could not load"); }
  }, [userId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { onDirty?.(pending.size > 0); }, [pending, onDirty]);

  const base = useMemo(() => new Set(d?.template.cells ?? []), [d]);
  const saved = useMemo(() => new Map((d?.rules ?? []).filter((r) => r.scope_type === "global" && CELL_KINDS.includes(r.kind)).map((r) => [r.key, r.effect] as const)), [d]);

  if (err) return <p role="alert" className="rounded-ctl border border-warning bg-warning-soft px-3 py-2 text-small text-warning">{err}</p>;
  if (!d) return <p className="text-small text-fg-muted">Loading…</p>;

  const other = d.rules.filter((r) => !(r.scope_type === "global" && CELL_KINDS.includes(r.kind))).length;
  const ruleFor = (cell: string): Effect | null => (pending.has(cell) ? pending.get(cell)! : saved.get(cell) ?? null);
  const held = (cell: string) => { const r = ruleFor(cell); return r === "deny" ? false : r === "allow" ? true : base.has(cell); };
  const isAdmin = d.user.account_type === "admin";
  const editable = canManage && d.editable && !isAdmin;
  const count = new Set([...saved.keys(), ...pending.keys()].filter((c) => ruleFor(c) !== null)).size;

  function cycle(cell: string) {
    // from the set and on -> removed for this person -> back; not in the set -> allowed for this person -> back
    const next: Effect | null = ruleFor(cell) ? null : base.has(cell) ? "deny" : "allow";
    setPending((p) => { const n = new Map(p); if ((saved.get(cell) ?? null) === next) n.delete(cell); else n.set(cell, next); return n; });
  }

  async function save(confirmDangerous = false): Promise<void> {
    if (!d) return;
    setBusy(true); setErr(null);
    const changes = [...pending.entries()].map(([cell, eff]) => ({ op: eff ? "set" : "clear", rule: { scope_type: "global", kind: kindOf(cell), key: cell, effect: eff ?? saved.get(cell) ?? "allow" } }));
    try {
      await api(`/access/users/${d.user.id}/apply`, { method: "POST", body: { expected_version: d.version, changes, confirm_dangerous: confirmDangerous, reason: "Permission sets: personal exceptions" } });
      toast.success(`Saved ${changes.length} change${changes.length === 1 ? "" : "s"} for ${d.user.full_name}. It applies on their next request.`);
      await load(); onSaved();
    } catch (e) {
      const det = e instanceof ApiError ? (e.detail as { code?: string; warnings?: { message: string }[] } | undefined) : undefined;
      if (det?.code === "confirm_required" && window.confirm(`Please confirm:\n\n${(det.warnings ?? []).map((w) => `• ${w.message}`).join("\n")}`)) { setBusy(false); return save(true); }
      if (e instanceof ApiError && e.status === 409) { toast.error("Someone else changed this person's permissions. Reloaded the latest; please redo your changes."); await load(); }
      else toast.error(e instanceof Error ? e.message : "Save failed");
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-h2 font-semibold">{d.user.full_name}</h2>
          <p className="text-small text-fg-muted">{d.user.email} · inherits <span className="font-medium text-fg">{d.template.name}</span>{count ? ` · ${count} personal exception${count === 1 ? "" : "s"}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {pending.size > 0 && <Button variant="ghost" size="sm" disabled={busy} onClick={() => setPending(new Map())}>Discard</Button>}
          {editable && <Button size="sm" disabled={!pending.size} loading={busy} onClick={() => void save()}>{`Save changes${pending.size ? ` (${pending.size})` : ""}`}</Button>}
        </div>
      </div>
      {isAdmin && <p className="text-caption text-fg-muted">Admins always hold every permission; personal exceptions do not apply to them.</p>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-fg-muted">
        <span className="inline-flex items-center gap-1.5"><Cell on /> From {d.template.name}</span>
        <span className="inline-flex items-center gap-1.5"><Cell on rule="allow" /> Allowed for this person only</span>
        <span className="inline-flex items-center gap-1.5"><Cell on={false} rule="deny" /> Removed for this person only</span>
        {editable && <span>Click a box to add or undo an exception.</span>}
      </div>
      <div className="overflow-x-auto rounded-card border border-line">
        <table className="w-full min-w-[760px] text-left text-small">
          <thead><tr className="border-b border-line bg-surface-2 text-caption uppercase tracking-wide text-fg-subtle"><th className="px-3 py-2 font-medium">Module</th>{cat.actions.map((a) => <th key={a.key} className="px-1 py-2 text-center font-medium">{a.label}</th>)}</tr></thead>
          <tbody>
            {cat.modules.map((m) => (
              <tr key={m.key} className="border-b border-line last:border-0 hover:bg-surface-2/60">
                <td className="px-3 py-2 font-medium">{m.label}</td>
                {cat.actions.map((a) => {
                  const cell = `${m.key}.${a.key}`;
                  if (!m.actions.includes(a.key)) return <td key={a.key} className="px-1 py-2 text-center text-fg-subtle/40">·</td>;
                  const r = isAdmin ? null : ruleFor(cell);
                  const on = isAdmin || held(cell);
                  const label = `${m.label}: ${a.label}: ${r === "allow" ? "allowed for this person" : r === "deny" ? "removed for this person" : on ? `from ${d.template.name}` : "not allowed"}`;
                  return (
                    <td key={a.key} className="px-1 py-2 text-center">
                      <button type="button" aria-label={label} title={label} aria-pressed={on} disabled={!editable} onClick={() => cycle(cell)} className={`rounded p-0.5 focus-visible:outline-none focus-visible:shadow-glow ${editable ? "hover:bg-surface-2" : "cursor-default"} ${pending.has(cell) ? "ring-2 ring-[var(--brand)]" : ""}`}>
                        <Cell on={on} rule={r ?? undefined} />
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {other > 0 && <p className="text-caption text-fg-muted">This person also has {other} older exception{other === 1 ? "" : "s"} for a particular customer, project, field or record. They still apply and are not shown in this grid.</p>}
    </div>
  );
}

function Cell({ on, rule }: { on: boolean; rule?: Effect }) {
  const cls = rule === "allow" ? "border-success bg-success text-white" : rule === "deny" ? "border-danger bg-danger-soft text-danger" : on ? "border-brand bg-brand text-white" : "border-line-strong bg-transparent text-transparent";
  return <span aria-hidden="true" className={`inline-grid size-4 place-items-center rounded border text-[10px] font-bold leading-none ${cls}`}>{rule === "deny" ? "×" : on ? "✓" : ""}</span>;
}
