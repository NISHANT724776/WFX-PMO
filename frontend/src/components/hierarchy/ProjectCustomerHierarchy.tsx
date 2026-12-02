"use client";

import { Pencil, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { api, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import HierarchyTree from "./HierarchyTree";
import TeamDialog from "./TeamDialog";
import { blankDraft, fromTeam, type Draft, type Person, type Team } from "./team-types";

type Cust = { id: string; name: string; version: number; customer_team_id?: string | null };

/**
 * The customer's side of a project's hierarchy. It is the customer's own team in the Hierarchy master: picking one, or making one here, links it to the
 * customer, so the same tree shows on the customer's Hierarchy tab and under Administration → Hierarchy → Customer.
 */
export default function ProjectCustomerHierarchy({ projectId }: { projectId: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const canEdit = can("users.manage") && can("masters.edit");
  const [cust, setCust] = useState<Cust | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const p = await api<{ customer_id: string }>(`/projects/${projectId}`);
      const [c, t] = await Promise.all([api<Cust>(`/customers/${p.customer_id}`), api<{ items: Team[] }>("/hierarchy/teams?kind=customer")]);
      setCust(c); setTeams(t.items.filter((x) => !x.customer_id || x.customer_id === c.id)); setErr(null);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the customer hierarchy"); }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (canEdit) api<Page<Person>>("/users?size=200").then((r) => setPeople(r.items.filter((p) => p.status !== "DEACTIVATED" && p.status !== "SUSPENDED"))).catch(() => {}); }, [canEdit]);

  async function link(teamId: string | null, quiet = false) {
    if (!cust) return;
    try {
      const c = await api<Cust>(`/customers/${cust.id}`, { method: "PATCH", body: { version: cust.version, customer_team_id: teamId } });
      setCust(c); if (!quiet) toast.success(teamId ? `Linked to ${c.name}.` : "Customer hierarchy removed from the customer.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not link the hierarchy"); }
  }
  async function saved(name: string) {
    setEdit(null);
    const t = await api<{ items: Team[] }>("/hierarchy/teams?kind=customer");
    setTeams(t.items.filter((x) => !x.customer_id || x.customer_id === cust?.id));
    const made = t.items.find((x) => x.name === name);
    if (made && cust && cust.customer_team_id !== made.id) await link(made.id, true);
    toast.success(`${name} saved. It is now the customer's hierarchy, also under the customer's Hierarchy tab and Administration → Hierarchy.`);
  }

  if (err) return <p role="alert" className="text-small text-danger">{err}</p>;
  if (!cust) return null;
  const team = teams.find((t) => t.id === cust.customer_team_id) ?? null;
  return (
    <section aria-labelledby="ph-cust">
      <h2 id="ph-cust" className="text-h3 font-semibold">Customer hierarchy · {cust.name}</h2>
      <div className="mb-3 mt-2 flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface p-3">
        <label className="text-small font-medium" htmlFor="ph-cust-team">Customer team</label>
        <select id="ph-cust-team" disabled={!canEdit} value={team?.id ?? ""} onChange={(e) => void link(e.target.value || null)} className="h-9 min-w-56 rounded-ctl border border-line bg-surface px-2 text-small">
          <option value="">{team ? "No customer team" : "Choose a customer team…"}</option>
          {teams.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.member_count} {t.member_count === 1 ? "person" : "people"})</option>)}
        </select>
        {canEdit && <Button size="sm" variant="secondary" onClick={() => setEdit(blankDraft("customer", cust.id))}><Plus className="size-4" aria-hidden="true" />New customer hierarchy</Button>}
        {canEdit && team && <Button size="sm" variant="secondary" onClick={() => setEdit(fromTeam(team))}><Pencil className="size-4" aria-hidden="true" />Edit</Button>}
      </div>
      <p className="mb-4 text-small text-fg-muted">The customer&apos;s own people, top down. Only people whose designation is Customer contact can be on it. Saved here, it is kept in the Hierarchy master and shown on the customer&apos;s Hierarchy tab.</p>
      {team ? <HierarchyTree levels={team.levels} /> : <p className="rounded-card border border-dashed border-line p-6 text-center text-small text-fg-muted">No customer hierarchy yet.{canEdit ? " Choose one, or press New customer hierarchy." : ""}</p>}
      {edit && <TeamDialog lock draft={edit} people={people} customers={[{ id: cust.id, name: cust.name }]} onClose={() => setEdit(null)} onSaved={saved} />}
    </section>
  );
}
