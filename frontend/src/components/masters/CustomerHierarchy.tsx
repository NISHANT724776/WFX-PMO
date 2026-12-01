"use client";

import { Pencil, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import HierarchyTree from "@/components/hierarchy/HierarchyTree";
import TeamDialog from "@/components/hierarchy/TeamDialog";
import { blankDraft, fromTeam, type Draft, type Person, type Team } from "@/components/hierarchy/team-types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";

type Kind = "customer" | "wfx";
const LABEL: Record<Kind, string> = { customer: "Customer", wfx: "WFX" };

/** The customer's Hierarchy tab. Two parts: the customer's own people, and the WFX people who work with them. Teams are set up in Administration → Hierarchy; here they can be added on to. */
export default function CustomerHierarchy({ customer }: { customer: { id: string; name: string } }) {
  const { can } = useAuth();
  const toast = useToast();
  const canEdit = can("users.manage");
  const [kind, setKind] = useState<Kind>("customer");
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setErr(null); setTeams((await api<{ items: Team[] }>(`/hierarchy/teams?customer_id=${customer.id}`)).items); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load the hierarchy"); }
  }, [customer.id]);
  useEffect(() => { setTeams(null); void load(); }, [load]);
  useEffect(() => { if (canEdit) api<Page<Person>>("/users?size=200").then((r) => setPeople(r.items.filter((p) => p.status !== "DEACTIVATED" && p.status !== "SUSPENDED"))).catch(() => {}); }, [canEdit]);

  const shown = (teams ?? []).filter((t) => (t.kind ?? "wfx") === kind);
  const count = (k: Kind) => (teams ?? []).filter((t) => (t.kind ?? "wfx") === k).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Hierarchy of" className="inline-flex gap-1 rounded-ctl border border-line bg-surface-2 p-1">
          {(["customer", "wfx"] as Kind[]).map((k) => <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={cn("rounded-md px-3.5 py-1.5 text-small font-medium transition-colors", kind === k ? "bg-brand text-brand-on shadow-soft" : "text-fg-muted hover:text-fg")}>{LABEL[k]} <span className="ml-1 text-caption opacity-80">{count(k)}</span></button>)}
        </div>
        {canEdit && <Button size="sm" onClick={() => setEdit(blankDraft(kind, customer.id))}><Plus className="size-4" aria-hidden="true" />Add {LABEL[kind]} team</Button>}
      </div>
      {err ? <p role="alert" className="text-small text-danger">{err}</p> : !teams ? <Skeleton className="h-40 w-full" /> : shown.length === 0 ? (
        <EmptyState title={`No ${LABEL[kind]} hierarchy yet`} description={kind === "customer" ? `The people at ${customer.name}, from the top down. Add a team and choose from this customer's users.` : `The WFX people who work with ${customer.name}, from the top down.`} actionLabel={canEdit ? `Add ${LABEL[kind]} team` : undefined} onAction={() => setEdit(blankDraft(kind, customer.id))} />
      ) : shown.map((t) => (
        <section key={t.id} aria-label={t.name} className="rounded-card border-[1.5px] border-card-edge bg-elevated p-5 shadow-raised">
          <header className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0"><h3 className="truncate text-h4 font-semibold">{t.name}</h3>{t.description && <p className="text-small text-fg-muted">{t.description}</p>}<p className="text-caption text-fg-muted">{t.member_count} {t.member_count === 1 ? "person" : "people"}</p></div>
            {canEdit && <Button variant="secondary" size="sm" aria-label={`Edit ${t.name}`} onClick={() => setEdit(fromTeam(t))}><Pencil className="size-4" aria-hidden="true" />Edit</Button>}
          </header>
          <HierarchyTree levels={t.levels} />
        </section>
      ))}
      {edit && <TeamDialog lock draft={edit} people={people} customers={[customer]} onClose={() => setEdit(null)} onSaved={async (name) => { setEdit(null); toast.success(`${name} saved.`); await load(); }} />}
    </div>
  );
}
