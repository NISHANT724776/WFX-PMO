"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import HierarchyTree from "@/components/hierarchy/HierarchyTree";
import type { Team } from "@/components/hierarchy/team-types";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { Customer } from "@/lib/masters";

type Kind = "customer" | "wfx";
const LABEL: Record<Kind, string> = { customer: "Customer", wfx: "WFX" };
type Cust = Customer & { wfx_team_id?: string | null; customer_team_id?: string | null };

/**
 * The customer's Hierarchy tab: the customer's own team and the WFX team, each picked by name from the Hierarchy master (Administration → Hierarchy).
 * The tree comes from the master; nothing is built here. The team can be changed only while the customer is being edited.
 */
export default function CustomerHierarchy({ customer, editing, onSaved }: { customer: Cust; editing: boolean; onSaved: (c: Customer) => void }) {
  const toast = useToast();
  const [kind, setKind] = useState<Kind>("customer");
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ items: Team[] }>("/hierarchy/teams").then((r) => setTeams(r.items)).catch(() => setTeams([])); }, []);

  const field = kind === "wfx" ? "wfx_team_id" : "customer_team_id";
  const chosen = customer[field] ?? null;
  const options = (teams ?? []).filter((t) => (t.kind ?? "wfx") === kind && (kind === "wfx" || !t.customer_id || t.customer_id === customer.id));
  const team = (teams ?? []).find((t) => t.id === chosen) ?? null;

  async function pick(id: string) {
    setBusy(true);
    try { onSaved(await api<Customer>(`/customers/${customer.id}`, { method: "PATCH", body: { version: customer.version, [field]: id || null } })); toast.success(id ? "Team linked." : "Team removed."); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not change the team"); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Hierarchy of" className="inline-flex gap-1 rounded-ctl border border-line bg-surface-2 p-1">
          {(["customer", "wfx"] as Kind[]).map((k) => <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={cn("rounded-md px-3.5 py-1.5 text-small font-medium transition-colors", kind === k ? "bg-brand text-brand-on shadow-soft" : "text-fg-muted hover:text-fg")}>{LABEL[k]}</button>)}
        </div>
        <label className="flex items-center gap-2 text-small text-fg-muted">Team
          <select aria-label={`${LABEL[kind]} team`} disabled={!editing || busy} value={chosen ?? ""} onChange={(e) => void pick(e.target.value)} className="h-9 min-w-56 rounded-ctl border border-line bg-surface px-2 text-small text-fg outline-none focus:border-brand disabled:cursor-not-allowed disabled:bg-surface-2">
            <option value="">{editing ? "Choose a team" : "No team chosen"}</option>
            {options.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
      </div>
      {!teams ? <Skeleton className="h-40 w-full" /> : team ? (
        <section aria-label={team.name} className="rounded-card border-[1.5px] border-card-edge bg-elevated p-5 shadow-raised">
          <header className="mb-1"><h3 className="text-h4 font-semibold">{team.name}</h3>{team.description && <p className="text-small text-fg-muted">{team.description}</p>}</header>
          <HierarchyTree levels={team.levels} />
        </section>
      ) : (
        <p className="rounded-card border border-dashed border-line p-6 text-center text-small text-fg-muted">
          {options.length === 0 ? <>No {LABEL[kind]} team in the Hierarchy master yet. Make one in <Link href="/admin/hierarchy" className="font-medium text-brand-fg hover:underline">Administration → Hierarchy</Link>.</> : editing ? `Choose the ${LABEL[kind]} team above; its tree shows here.` : `No ${LABEL[kind]} team is linked. Press Edit to choose one.`}
        </p>
      )}
    </div>
  );
}
