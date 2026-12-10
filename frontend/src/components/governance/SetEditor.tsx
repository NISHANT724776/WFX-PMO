"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
export type Catalogue = {
  actions: { key: string; label: string }[]; modules: { key: string; label: string; actions: string[] }[];
  /** the simple grid: each tick stands for the detailed cells listed */
  simple_actions?: { key: string; label: string }[]; areas?: { key: string; label: string; hint: string; cells: Record<string, string[]> }[];
};

export type PSet = { id: string; code: string; name: string; description: string | null; is_system: boolean; is_global_scope: boolean; cells: string[]; user_count: number };

/** One permission set's module x action matrix. Everything is off until ticked; a change applies to every person who holds the set. */
export default function SetEditor({ set, cat, onSaved, onDeleted, onDirty }: { set: PSet; cat: Catalogue; onSaved: () => void; onDeleted: () => void; onDirty?: (d: boolean) => void }) {
  const { can, me } = useAuth();
  const toast = useToast();
  const canManage = can("users.manage");
  const [draft, setDraft] = useState<Set<string>>(new Set(set.cells));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [del, setDel] = useState(false);
  const [detailed, setDetailed] = useState(false);
  useEffect(() => { setDraft(new Set(set.cells)); setErr(null); }, [set]);

  const dirty = useMemo(() => set.cells.length !== draft.size || set.cells.some((c) => !draft.has(c)), [set, draft]);
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  const mine = new Set(me?.permissions ?? []);
  const isAdmin = me?.is_admin ?? me?.account_type === "admin";
  const mayGrant = (c: string) => isAdmin || mine.has(c);
  const toggle = (cell: string) => setDraft((d) => { const n = new Set(d); if (n.has(cell)) n.delete(cell); else n.add(cell); return n; });
  const setCells = (cells: string[], on: boolean) => setDraft((d) => { const n = new Set(d); cells.forEach((c) => { if (on) { if (mayGrant(c)) n.add(c); } else n.delete(c); }); return n; });
  const setRow = (mod: string, acts: string[], on: boolean) => setDraft((d) => { const n = new Set(d); acts.forEach((a) => { const c = `${mod}.${a}`; if (on) { if (mayGrant(c)) n.add(c); } else n.delete(c); }); return n; });

  async function save() {
    setBusy(true); setErr(null);
    try { await api(`/access/sets/${set.id}`, { method: "PUT", body: { cells: [...draft] } }); toast.success(`${set.name} saved. It applies to its ${set.user_count} user${set.user_count === 1 ? "" : "s"} on their next request.`); onSaved(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Save failed"); } finally { setBusy(false); }
  }
  async function remove() {
    try { await api(`/access/sets/${set.id}`, { method: "DELETE" }); toast.success(`${set.name} deleted.`); onDeleted(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not delete"); }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 truncate text-h2 font-semibold">{set.name}{set.is_system && <Badge tone="neutral">Built-in</Badge>}</h2>
          <p className="text-small text-fg-muted">Permission set · {set.user_count} user{set.user_count === 1 ? "" : "s"} · {draft.size} permissions{set.is_global_scope ? " · sees all projects" : ""}. Open a person under it on the left to give them their own exceptions.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && !set.is_system && <Button variant="ghost" size="sm" className="text-danger" onClick={() => setDel(true)}>Delete set</Button>}
          {dirty && <Button variant="ghost" size="sm" onClick={() => setDraft(new Set(set.cells))}>Discard</Button>}
          {canManage && <Button size="sm" disabled={!dirty} loading={busy} onClick={() => void save()}>Save changes</Button>}
        </div>
      </div>
      {set.is_system && <p className="text-caption text-fg-muted">Built-in: you can change its permissions, not its name. Make a copy for a different version.</p>}
      {err && <p role="alert" className="rounded-ctl border border-danger bg-danger-soft px-3 py-1.5 text-small text-danger">{err}</p>}
      {cat.areas && cat.simple_actions && !detailed ? (
        <div className="overflow-x-auto rounded-card border border-line">
          <table className="w-full min-w-[720px] text-left text-small">
            <thead><tr className="border-b border-line bg-surface-2 text-caption uppercase tracking-wide text-fg-subtle"><th className="px-3 py-2 font-medium">Area</th>{cat.simple_actions.map((a) => <th key={a.key} className="px-1 py-2 text-center font-medium">{a.label}</th>)}<th className="px-2 py-2" /></tr></thead>
            <tbody>
              {cat.areas.map((ar) => {
                const acts = cat.simple_actions!.filter((a) => ar.cells[a.key]?.length);
                const all = acts.every((a) => ar.cells[a.key].every((c) => draft.has(c)));
                return (
                  <tr key={ar.key} className="border-b border-line last:border-0 hover:bg-surface-2/60">
                    <td className="px-3 py-2"><div className="font-medium">{ar.label}</div><div className="text-caption text-fg-muted">{ar.hint}</div></td>
                    {cat.simple_actions!.map((a) => {
                      const cells = ar.cells[a.key];
                      if (!cells?.length) return <td key={a.key} className="px-1 py-2 text-center text-fg-subtle/40">·</td>;
                      const n = cells.filter((c) => draft.has(c)).length;
                      const ok = cells.some(mayGrant);
                      return (
                        <td key={a.key} className="px-1 py-2 text-center">
                          <input type="checkbox" aria-label={`${set.name}: ${ar.label}: ${a.label}`} checked={n === cells.length} ref={(el) => { if (el) el.indeterminate = n > 0 && n < cells.length; }}
                            disabled={!canManage || (!ok && n === 0)} title={n > 0 && n < cells.length ? "Partly on: open Detailed permissions to see which" : undefined}
                            onChange={() => setCells(cells, n !== cells.length)} className="size-4 accent-[var(--brand)]" />
                        </td>
                      );
                    })}
                    <td className="px-2 py-2 text-center">{canManage && <button type="button" onClick={() => setCells(acts.flatMap((a) => ar.cells[a.key]), !all)} className="text-caption text-brand hover:underline">{all ? "None" : "All"}</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
      <div className="overflow-x-auto rounded-card border border-line">
        <table className="w-full min-w-[760px] text-left text-small">
          <thead><tr className="border-b border-line bg-surface-2 text-caption uppercase tracking-wide text-fg-subtle"><th className="px-3 py-2 font-medium">Module</th>{cat.actions.map((a) => <th key={a.key} className="px-1 py-2 text-center font-medium">{a.label}</th>)}<th className="px-2 py-2 text-center font-medium">All</th></tr></thead>
          <tbody>
            {cat.modules.map((m) => {
              const all = m.actions.every((a) => draft.has(`${m.key}.${a}`));
              return (
                <tr key={m.key} className="border-b border-line last:border-0 hover:bg-surface-2/60">
                  <td className="px-3 py-2 font-medium">{m.label}</td>
                  {cat.actions.map((a) => {
                    const cell = `${m.key}.${a.key}`;
                    if (!m.actions.includes(a.key)) return <td key={a.key} className="px-1 py-2 text-center text-fg-subtle/40">·</td>;
                    const ok = mayGrant(cell);
                    return <td key={a.key} className="px-1 py-2 text-center"><input type="checkbox" aria-label={`${set.name}: ${m.label}: ${a.label}`} checked={draft.has(cell)} disabled={!canManage || (!ok && !draft.has(cell))} title={!ok ? "You cannot grant a permission you do not hold" : undefined} onChange={() => toggle(cell)} className="size-4 accent-[var(--brand)]" /></td>;
                  })}
                  <td className="px-2 py-2 text-center">{canManage && <button type="button" onClick={() => setRow(m.key, m.actions, !all)} className="text-caption text-brand hover:underline">{all ? "None" : "All"}</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
      {cat.areas && <button type="button" onClick={() => setDetailed((d) => !d)} className="text-caption text-brand hover:underline">{detailed ? "Back to the simple view" : "Detailed permissions (module by module)"}</button>}
      <p className="text-caption text-fg-muted">Default is no access. Admin accounts, the product team and the full-access designations (COO, VP, AVP, AM, Dev and QA VP/AVP/AM, Management / Executive, Product specialist) always hold everything. Which projects a person sees also needs a customer or project grant (Users → Choose customer and projects).</p>
      <ConfirmDialog open={del} onOpenChange={setDel} destructive title={`Delete the permission set “${set.name}”?`} confirmLabel="Delete" description="Only a set nobody holds can be deleted. This cannot be undone." onConfirm={remove} />
    </div>
  );
}
