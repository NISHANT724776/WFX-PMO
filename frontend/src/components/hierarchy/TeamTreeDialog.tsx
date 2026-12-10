"use client";

import { Crown, Layers } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import TreeEditor, { type TreeNode } from "./TreeEditor";
import type { Person, Team } from "./team-types";

type TreeIn = { key: string; parent_key: string | null; label: string; user_id: string | null; user_name?: string | null; color: string | null };

/** The levels the server will build from the boxes: a person's level is the number of people above them; the level is named after its most common role. */
function levelsOf(nodes: TreeNode[]) {
  const kids = new Map<string | null, TreeNode[]>();
  nodes.forEach((n) => kids.set(n.parent, [...(kids.get(n.parent) ?? []), n]));
  const rows: { n: TreeNode; d: number }[] = [];
  const walk = (p: string | null, d: number, seen: Set<string>) => (kids.get(p) ?? []).forEach((n) => {
    if (seen.has(n.key)) return;
    if (n.user_id) rows.push({ n, d });
    walk(n.key, d + (n.user_id ? 1 : 0), new Set([...seen, n.key]));
  });
  walk(null, 0, new Set());
  const depth = rows.reduce((m, r) => Math.max(m, r.d + 1), 0);
  const taken = new Set<string>();
  return Array.from({ length: depth }, (_, d) => {
    const here = rows.filter((r) => r.d === d);
    const roles = here.map((r) => r.n.label.trim()).filter(Boolean);
    let name = roles.length ? [...new Set(roles)].sort((a, b) => roles.filter((x) => x === b).length - roles.filter((x) => x === a).length || roles.indexOf(a) - roles.indexOf(b))[0] : `Level ${d + 1}`;
    if (taken.has(name.toLowerCase())) name = `${name} ${d + 1}`;
    taken.add(name.toLowerCase());
    return { name, count: here.length };
  });
}

/**
 * Administration → Hierarchy: add or change a team by drawing it, the same way as a project's tree. Label boxes (a unit, a city, a group) and person
 * boxes; drag to rearrange. The levels (used for handing work down and escalating up) are rebuilt from the drawing when it is saved.
 */
export default function TeamTreeDialog({ team, kind, customerId, people: all, customers, edit, onClose, onSaved }: {
  team: Team | null; kind: "wfx" | "customer" | "product"; customerId?: string | null; people: Person[]; customers: { id: string; name: string }[]; edit: boolean;
  onClose: () => void; onSaved: (name: string) => void | Promise<void>;
}) {
  const k = team?.kind ?? kind;
  const start = useMemo(() => ((team as (Team & { tree?: TreeIn[] }) | null)?.tree ?? []).map((n): TreeNode => ({ key: n.key, parent: n.parent_key, label: n.label, user_id: n.user_id, user_name: n.user_name ?? null, color: n.color, team: null })), [team]);
  const [nodes, setNodes] = useState<TreeNode[]>(start);
  const [name, setName] = useState(team?.name ?? "");
  const [description, setDescription] = useState(team?.description ?? "");
  const [customer, setCustomer] = useState<string | null>(team?.customer_id ?? customerId ?? null);
  const [mgmt, setMgmt] = useState<Record<string, boolean>>(() => Object.fromEntries((team?.levels ?? []).map((l) => [l.name.toLowerCase(), !!l.is_management])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isContact = (p: Person) => /^customer contacts?$/i.test((p.designation ?? "").trim());
  const people = (k === "customer" ? all.filter((p) => isContact(p) && (!customer || !p.customer_id || p.customer_id === customer)) : all.filter((p) => !isContact(p) && p.account_type !== "customer"))
    .map((p) => ({ id: p.id, name: p.full_name, designation: p.designation }));
  const levels = levelsOf(nodes);
  const isMgmt = (n: string, d: number) => mgmt[n.toLowerCase()] ?? d === 0;
  const dirty = JSON.stringify(nodes) !== JSON.stringify(start) || name !== (team?.name ?? "") || description !== (team?.description ?? "");
  const close = () => { if (!busy && (!dirty || window.confirm("Close without saving the changes?"))) onClose(); };

  async function save() {
    if (nodes.some((n) => !n.label.trim() && !n.user_id)) { setErr("Give every box a name or a person."); return; }
    setBusy(true); setErr(null);
    const body = { kind: k, customer_id: customer, name: name.trim(), description: description.trim() || null, tree: nodes.map((n) => ({ key: n.key, parent_key: n.parent, label: n.label.trim(), user_id: n.user_id, color: n.color })), management: levels.filter((l, d) => isMgmt(l.name, d)).map((l) => l.name) };
    try {
      if (team) await api(`/hierarchy/teams/${team.id}`, { method: "PUT", body }); else await api("/hierarchy/teams", { method: "POST", body });
      await onSaved(body.name);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save the team"); setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent title={team ? (edit ? `Edit ${team.name}` : team.name) : `Add ${k === "customer" ? "customer" : k === "product" ? "product" : "WFX"} team`}
        description={edit ? "Draw the team: click a box to name it or put a person in it, add boxes under or beside it, drag a box onto another to hang it there. The levels are built from the drawing." : "The team from the top down."}
        className="max-h-[94vh] max-w-[min(97vw,90rem)] overflow-y-auto">
        <div className="space-y-4">
          {edit && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-small font-medium">Team name *<Input className="mt-1" autoFocus={!team} value={name} placeholder="For example Tegra delivery team" onChange={(e) => setName(e.target.value)} /></label>
              <label className="text-small font-medium">Description<Input className="mt-1" value={description} placeholder="Optional" onChange={(e) => setDescription(e.target.value)} /></label>
              {k !== "product" && <label className="text-small font-medium">Customer{k === "customer" ? " *" : ""}
                <select value={customer ?? ""} disabled={!!team && k === "customer"} onChange={(e) => setCustomer(e.target.value || null)} className="mt-1 h-10 w-full rounded-ctl border border-line bg-surface px-2 text-small text-fg disabled:opacity-60">
                  <option value="">{k === "customer" ? "Choose a customer" : "Any customer"}</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>}
            </div>
          )}
          {edit && k === "customer" && people.length === 0 && (
            <p role="status" className="rounded-ctl border border-warning-line bg-warning-soft px-3 py-2 text-small text-warning">Nobody can be put in a box yet: a customer team holds only people whose designation is <b>Customer contact</b>{customer ? " (and who belong to this customer)" : ""}. You can still draw label boxes.</p>
          )}

          <TreeEditor nodes={nodes} setNodes={setNodes} edit={edit} unique rootLabel={name.trim() || "New team"} rootHint={k === "customer" ? "Customer team" : k === "product" ? "Product team" : "WFX team"} people={people}
            empty={edit ? "Nothing drawn yet. Click Add branch, then put a person or a label (a unit, a city) in the box." : "Nobody in this team yet."} />

          <div className="rounded-card border border-line bg-surface-2/40 p-3">
            <p className="mb-2 flex items-center gap-1.5 text-small font-semibold"><Layers className="size-4 text-fg-muted" aria-hidden="true" />Levels built from the drawing</p>
            {levels.length === 0 ? <p className="text-small text-fg-muted">Put people in the boxes to make levels. Work is handed down the levels; delays escalate up them.</p> : (
              <ol className="flex flex-wrap gap-2">
                {levels.map((l, d) => (
                  <li key={l.name} className={cn("inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-caption", isMgmt(l.name, d) ? "border-[#f2b84b] bg-[#fdf1d8] text-[#7a4f06]" : "border-line bg-surface")}>
                    <span className="font-semibold tabular-nums">{d + 1}</span><span>{l.name}</span><span className="text-fg-muted">· {l.count}</span>
                    {edit ? <label className="flex items-center gap-1" title="This level gets the weekly management review and counts as management in the dashboard KPIs"><input type="checkbox" checked={isMgmt(l.name, d)} onChange={(e) => setMgmt((m) => ({ ...m, [l.name.toLowerCase()]: e.target.checked }))} /><Crown className="size-3" aria-hidden="true" />Management</label>
                      : isMgmt(l.name, d) && <Crown className="size-3" aria-label="Management" />}
                  </li>
                ))}
              </ol>
            )}
            <p className="mt-2 text-caption text-fg-muted">A person&apos;s level is the number of people above them on their line; label boxes do not count. The level takes the role most of its people carry.</p>
          </div>

          {err && <p role="alert" className="rounded-ctl border border-danger bg-danger-soft px-3 py-1.5 text-small text-danger">{err}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={close}>{edit ? "Cancel" : "Close"}</Button>
            {edit && <Button loading={busy} disabled={name.trim().length < 2 || (k === "customer" && !customer)} onClick={() => void save()}>{team ? "Save team" : "Create team"}</Button>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
