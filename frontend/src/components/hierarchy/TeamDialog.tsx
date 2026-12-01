"use client";

import { ArrowDown, ArrowRight, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, MultiCombobox, Select } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { SUGGESTED, SUGGESTED_CUSTOMER, type Draft, type Person, type TeamLevel } from "./team-types";

/** The Add team / Edit team pop-up, for a WFX team or a customer's own team. `lock` fixes the type and customer (used from the customer's page). */
export default function TeamDialog({ draft, people: all, customers = [], lock, onClose, onSaved }: { draft: Draft; people: Person[]; customers?: { id: string; name: string }[]; lock?: boolean; onClose: () => void; onSaved: (name: string) => void | Promise<void> }) {
  const [d, setD] = useState<Draft>(draft);
  const [custPeople, setCustPeople] = useState<Person[]>([]);
  useEffect(() => {
    if (d.kind !== "customer" || !d.customer_id) { setCustPeople([]); return; }
    api<{ items: Person[] }>(`/customers/${d.customer_id}/users`).then((r) => setCustPeople(r.items.filter((p) => !p.status || p.status === "ACTIVE"))).catch(() => setCustPeople([]));
  }, [d.kind, d.customer_id]);
  const people = d.kind === "customer" ? custPeople : all.filter((p) => p.account_type !== "customer");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const used = useMemo(() => new Set(d.levels.flatMap((l) => l.members.map((m) => m.id))), [d]);
  const free = people.filter((p) => !used.has(p.id));
  const setLevel = (i: number, p: Partial<TeamLevel>) => setD((x) => ({ ...x, levels: x.levels.map((l, j) => (j === i ? { ...l, ...p } : l)) }));
  const move = (i: number, to: number) => setD((x) => { if (to < 0 || to >= x.levels.length) return x; const n = [...x.levels]; const [a] = n.splice(i, 1); n.splice(to, 0, a); return { ...x, levels: n }; });
  const valid = d.name.trim().length >= 2 && (d.kind !== "customer" || !!d.customer_id) && d.levels.length > 0 && d.levels.every((l) => l.name.trim());

  async function save() {
    setBusy(true); setErr(null);
    const body = { kind: d.kind, customer_id: d.customer_id, name: d.name.trim(), description: d.description.trim() || null, levels: d.levels.map((l) => ({ name: l.name.trim(), user_ids: l.members.map((m) => m.id), reports_to: Object.fromEntries(Object.entries(l.reports ?? {}).filter(([k, v]) => v && l.members.some((m) => m.id === k))) })) };
    try {
      if (d.id) await api(`/hierarchy/teams/${d.id}`, { method: "PUT", body }); else await api("/hierarchy/teams", { method: "POST", body });
      await onSaved(body.name);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save the team"); setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent title={`${d.id ? "Edit" : "Add"} ${d.kind === "customer" ? "customer" : "WFX"} team`} description={d.kind === "customer" ? "The customer's own people, from the top down. Only users of this customer can be added." : "Levels run from the top down. Put one or more people on each level."} className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-small font-medium">Team name *<Input className="mt-1" autoFocus value={d.name} placeholder="For example Tegra delivery team" onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
            <label className="text-small font-medium">Description<Input className="mt-1" value={d.description} placeholder="Optional" onChange={(e) => setD({ ...d, description: e.target.value })} /></label>
          </div>

          {!lock && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-small font-medium">Type<Select className="mt-1" value={d.kind} disabled={!!d.id} onValueChange={(v) => setD({ ...d, kind: v as "wfx" | "customer", customer_id: v === "customer" ? d.customer_id : d.customer_id, levels: d.levels.every((l) => !l.members.length) ? (v === "customer" ? SUGGESTED_CUSTOMER : SUGGESTED).map((name) => ({ name, members: [] })) : d.levels })} options={[{ value: "wfx", label: "WFX team (our people)" }, { value: "customer", label: "Customer team (their people)" }]} /></label>
              <label className="text-small font-medium">Customer{d.kind === "customer" ? " *" : ""}<Select className="mt-1" value={d.customer_id ?? "__none"} disabled={!!d.id && d.kind === "customer"} onValueChange={(v) => setD({ ...d, customer_id: v === "__none" ? null : v, levels: d.kind === "customer" ? d.levels.map((l) => ({ ...l, members: [] })) : d.levels })} placeholder="Choose a customer" options={[...(d.kind === "wfx" ? [{ value: "__none", label: "Not tied to one customer" }] : []), ...customers.map((c) => ({ value: c.id, label: c.name }))]} /></label>
            </div>
          )}
          <ol className="space-y-2">
            {d.levels.map((l, i) => {
              const options = free;
              return (
                <li key={i} onDragOver={(e) => { if (e.dataTransfer.types.includes("application/x-level")) e.preventDefault(); }} onDrop={(e) => { const from = Number(e.dataTransfer.getData("application/x-level")); if (Number.isInteger(from) && from !== i) { e.preventDefault(); move(from, i); } }} className="rounded-card border border-line bg-surface-2/40 p-3">
                  <div className="flex items-center gap-2">
                    <span draggable title="Drag to move this level" aria-label="Drag to move this level" onDragStart={(e) => { e.dataTransfer.setData("application/x-level", String(i)); e.dataTransfer.effectAllowed = "move"; const li = e.currentTarget.closest("li"); if (li) e.dataTransfer.setDragImage(li, 12, 12); }} className="grid size-6 shrink-0 cursor-grab place-items-center rounded-full bg-brand-soft text-caption font-semibold text-brand-fg active:cursor-grabbing">{i + 1}</span>
                    <Input aria-label={`Name of level ${i + 1}`} value={l.name} placeholder="Level name" onChange={(e) => setLevel(i, { name: e.target.value })} />
                    <span className="flex shrink-0">
                      <button type="button" aria-label={`Move ${l.name || "level"} up`} disabled={i === 0} onClick={() => move(i, i - 1)} className="rounded p-1 text-fg-muted hover:bg-surface-2 disabled:opacity-30"><ArrowUp className="size-4" /></button>
                      <button type="button" aria-label={`Move ${l.name || "level"} down`} disabled={i === d.levels.length - 1} onClick={() => move(i, i + 1)} className="rounded p-1 text-fg-muted hover:bg-surface-2 disabled:opacity-30"><ArrowDown className="size-4" /></button>
                      <button type="button" aria-label={`Remove level ${l.name || i + 1}`} onClick={() => setD({ ...d, levels: d.levels.filter((_, j) => j !== i) })} className="rounded p-1 text-danger hover:bg-danger-soft"><Trash2 className="size-4" /></button>
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-8">
                    {l.members.map((m) => (
                      <span key={m.id} className="inline-flex flex-wrap items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 text-caption">{m.full_name}{m.designation ? <span className="text-fg-muted">· {m.designation}</span> : null}
                        {i > 0 && (
                          <select aria-label={`Who ${m.full_name} reports to`} value={l.reports?.[m.id] ?? ""} onChange={(e) => setLevel(i, { reports: { ...(l.reports ?? {}), [m.id]: e.target.value || null } })} className="h-6 rounded-full border border-line bg-surface-2 px-2 text-caption text-fg">
                            <option value="">reports to: automatic</option>
                            {d.levels.slice(0, i).flatMap((u) => u.members).map((b) => <option key={b.id} value={b.id}>reports to {b.full_name}</option>)}
                          </select>
                        )}
                        <button type="button" aria-label={`Remove ${m.full_name} from ${l.name}`} onClick={() => setLevel(i, { members: l.members.filter((x) => x.id !== m.id) })} className="rounded-full text-fg-muted hover:text-danger"><X className="size-3" /></button></span>
                    ))}
                    <div className="w-60"><MultiCombobox values={l.members.map((m) => m.id)} placeholder="+ Add people" searchPlaceholder="Search people"
                      options={people.filter((p) => l.members.some((m) => m.id === p.id) || !d.levels.some((o, j) => j !== i && o.members.some((m) => m.id === p.id))).map((p) => ({ value: p.id, label: `${p.full_name}${p.designation ? ` (${p.designation})` : ""}` }))}
                      onValuesChange={(ids) => setLevel(i, { members: ids.map((id) => l.members.find((m) => m.id === id) ?? people.find((p) => p.id === id)!).filter(Boolean) })} /></div>
                  </div>
                </li>
              );
            })}
          </ol>
          <Button type="button" variant="secondary" size="sm" onClick={() => setD({ ...d, levels: [...d.levels, { name: "", members: [] }] })}><Plus className="size-4" aria-hidden="true" />Add level</Button>
          <p className={cn("flex items-center gap-1.5 text-caption text-fg-muted")}><ArrowRight className="size-3.5" aria-hidden="true" />A person sits on one level of a team. Work is handed down; delays go up.</p>
          {err && <p role="alert" className="rounded-ctl border border-danger bg-danger-soft px-3 py-1.5 text-small text-danger">{err}</p>}
          <div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!valid} onClick={() => void save()}>{d.id ? "Save team" : "Create team"}</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
