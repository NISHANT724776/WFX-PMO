"use client";

import { ArrowRight, Pencil, Plus, Trash2, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/overlays";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, PermissionDenied } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api, type Page } from "@/lib/api";
import { projectColor } from "@/lib/project-color";
import TeamTreeDialog from "./TeamTreeDialog";
import type { Person, Team } from "./team-types";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";

/** Administration → Hierarchy: the teams. A team is a set of levels from the top down, each with one or more people. A project picks a team. */
export default function HierarchyAdmin() {
  const { can } = useAuth();
  const toast = useToast();
  const canRead = can("users:read"), canEdit = can("users.manage");
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ team: Team | null } | null>(null);
  const [del, setDel] = useState<Team | null>(null);
  const [open, setOpen] = useState<Team | null>(null);
  const [kind, setKind] = useState<"wfx" | "customer" | "product">("wfx");
  const [customers, setCustomers] = useState<{ id: string; name: string }[]>([]);

  const load = useCallback(async () => {
    try {
      setErr(null);
      setTeams((await api<{ items: Team[] }>("/hierarchy/teams")).items);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the hierarchy"); }
  }, []);
  useEffect(() => { if (canRead) { void load(); api<Page<{ id: string; name: string }>>("/customers?size=200&status=ACTIVE").then((r) => setCustomers(r.items.map((c) => ({ id: c.id, name: c.name })))).catch(() => {}); api<Page<Person>>("/users?size=200").then((r) => setPeople(r.items.filter((p) => p.status !== "DEACTIVATED" && p.status !== "SUSPENDED"))).catch(() => {}); } }, [canRead, load]);

  async function remove() {
    if (!del) return;
    await api(`/hierarchy/teams/${del.id}`, { method: "DELETE" });
    toast.success(`${del.name} deleted.`); await load();
  }

  const shown = (teams ?? []).filter((t) => (t.kind ?? "wfx") === kind);
  if (!canRead) return <PermissionDenied description="The hierarchy is part of Users and access. Ask an Admin." />;
  if (err) return <ErrorState description={err} onRetry={() => void load()} />;

  return (
    <PageContainer title="Hierarchy" description="Draw the teams projects work with: people and label boxes in a tree, from the top down. The levels are built from the drawing. Work is handed down the levels; delays escalate up them."
      breadcrumbs={[{ label: "Administration", href: "/admin/users" }, { label: "Hierarchy" }]}
      actions={canEdit ? <Button onClick={() => setEdit({ team: null })}><Plus className="size-4" aria-hidden="true" />Add {kind === "customer" ? "customer" : kind === "product" ? "product" : "WFX"} team</Button> : undefined}>
      {!teams ? <div className="space-y-2" role="status" aria-label="Loading"><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /></div> : (
        <div className="space-y-10">
          <div role="tablist" aria-label="Hierarchy type" className="inline-flex gap-1 rounded-ctl border border-line bg-surface-2 p-1">
            {([["wfx", "WFX hierarchy"], ["customer", "Customer hierarchy"], ["product", "Product team"]] as const).map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={cn("rounded-md px-3.5 py-1.5 text-small font-medium transition-colors", kind === k ? "bg-brand text-brand-on shadow-soft" : "text-fg-muted hover:text-fg")}>{label} <span className="ml-1 text-caption opacity-80">{teams.filter((t) => (t.kind ?? "wfx") === k).length}</span></button>)}
          </div>
          {kind === "product" && <p className="max-w-3xl rounded-ctl bg-info-soft px-4 py-2.5 text-small text-info">The product team is central: everyone on it can open every project, every support customer in the Customer Hub and every support task, and can work on them, without being added to each one.</p>}
          <section aria-label="Teams">
            {shown.length === 0 ? (
              <EmptyState title={kind === "customer" ? "No customer teams yet" : kind === "product" ? "No product team yet" : "No WFX teams yet"} description={canEdit ? "Click Add team, give it a name and put people on its levels. A project picks a WFX team; a customer team shows on that customer's Hierarchy tab." : "An Admin has not added a team yet."} actionLabel={canEdit ? "Add team" : undefined} onAction={() => setEdit({ team: null })} />
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {shown.map((t) => {
                  const hue = projectColor(t.id);
                  const people = t.levels.flatMap((l) => l.members);
                  return (
                    <li key={t.id} className="group relative overflow-hidden rounded-card border bg-surface p-5 pt-6 text-center shadow-card transition-[transform,box-shadow] duration-[var(--dur-base)] hover:-translate-y-0.5 hover:shadow-pop" style={{ borderColor: `color-mix(in srgb, ${hue} 38%, var(--line))`, background: `linear-gradient(180deg, color-mix(in srgb, ${hue} 9%, var(--surface)) 0%, var(--surface) 65%)` }}>
                      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1.5" style={{ background: hue }} />
                      <button type="button" onClick={() => (canEdit ? setEdit({ team: t }) : setOpen(t))} aria-label={`Open the ${t.name} tree`} className="flex w-full flex-col items-center gap-2 rounded-ctl focus-visible:outline-none focus-visible:shadow-glow">
                        <span className="flex -space-x-2" aria-hidden="true">{people.slice(0, 5).map((p) => <span key={p.id} className="grid size-9 place-items-center rounded-full text-caption font-semibold text-white ring-2 ring-surface" style={{ background: hue }}>{p.full_name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase()}</span>)}{people.length > 5 && <span className="grid size-9 place-items-center rounded-full bg-surface-2 text-caption font-semibold text-fg-muted ring-2 ring-surface">+{people.length - 5}</span>}</span>
                        <h2 className="max-w-full truncate text-h4 font-semibold" style={{ color: hue }}>{t.name}</h2>
                        {t.customer && <p className="text-caption font-medium text-fg-muted">{t.customer}</p>}
                        {t.description && <p className="line-clamp-2 text-small text-fg-muted">{t.description}</p>}
                        <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-caption text-fg-muted"><span className="inline-flex items-center gap-1"><Users className="size-3.5" aria-hidden="true" />{t.member_count} {t.member_count === 1 ? "person" : "people"}</span><span>{t.levels.length} levels</span><span>{t.project_count} project{t.project_count === 1 ? "" : "s"}</span></p>
                        <span className="inline-flex items-center gap-1 text-small font-medium" style={{ color: hue }}>Open the tree <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" /></span>
                      </button>
                      {canEdit && <div className="mt-3 flex justify-center gap-1 border-t border-line pt-3">
                        <Button variant="secondary" size="sm" aria-label={`Edit ${t.name}`} onClick={() => setEdit({ team: t })}><Pencil className="size-4" aria-hidden="true" />Edit tree</Button>
                        <Button variant="ghost" size="sm" aria-label={`Delete ${t.name}`} className="text-danger" onClick={() => setDel(t)}><Trash2 className="size-4" aria-hidden="true" /></Button>
                      </div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

        </div>
      )}

      {open && <TeamTreeDialog team={open} kind={open.kind ?? "wfx"} people={people} customers={customers} edit={false} onClose={() => setOpen(null)} onSaved={() => setOpen(null)} />}
      {edit && <TeamTreeDialog team={edit.team} kind={kind} people={people} customers={customers} edit onClose={() => setEdit(null)} onSaved={async (name) => { setEdit(null); toast.success(`${name} saved.`); await load(); }} />}
      {del && <ConfirmDialog open onOpenChange={(o) => { if (!o) setDel(null); }} destructive title={`Delete “${del.name}”?`} confirmLabel="Delete team" description={del.project_count ? `This team is used by ${del.project_count} project(s), so it cannot be deleted. Choose another team on those projects first.` : "The team is removed. This cannot be undone."} onConfirm={remove} />}
    </PageContainer>
  );
}

