"use client";

import { ArrowDown, ArrowRight, ArrowUp, Pencil, Plus, Trash2, Users, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Input, MultiCombobox } from "@/components/ui/form";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/overlays";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, PermissionDenied } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api, type Page } from "@/lib/api";
import { projectColor } from "@/lib/project-color";
import HierarchyTree from "./HierarchyTree";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";

type Person = { id: string; full_name: string; email: string; designation: string | null; account_type: string; status?: string; reports_to?: string | null };
type TeamLevel = { id?: string; name: string; members: Person[]; reports?: Record<string, string | null> };
type Team = { id: string; name: string; description: string | null; levels: { id: string; name: string; position: number; members: Person[] }[]; member_count: number; project_count: number };
type Draft = { id: string | null; name: string; description: string; levels: TeamLevel[] };
type Step = { id: string | null; name: string; description: string; response_hours: number | ""; hierarchy_level_id: string | null };
type Admin = { escalation_levels: { id: string; name: string; description: string | null; response_hours: number | null; hierarchy_level_id: string | null }[] };

const SUGGESTED = ["Management", "Project Manager", "Assistant Project Manager", "Team"];
const blankDraft = (): Draft => ({ id: null, name: "", description: "", levels: SUGGESTED.map((name) => ({ name, members: [] })) });
const fromTeam = (t: Team): Draft => ({ id: t.id, name: t.name, description: t.description ?? "", levels: t.levels.map((l) => ({ id: l.id, name: l.name, members: l.members, reports: Object.fromEntries(l.members.map((m) => [m.id, m.reports_to ?? null])) })) });

/** Administration → Hierarchy: the teams. A team is a set of levels from the top down, each with one or more people. A project picks a team. */
export default function HierarchyAdmin() {
  const { can } = useAuth();
  const toast = useToast();
  const canRead = can("users:read"), canEdit = can("users.manage");
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [del, setDel] = useState<Team | null>(null);
  const [open, setOpen] = useState<Team | null>(null);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [stepsBase, setStepsBase] = useState("");
  const [busySteps, setBusySteps] = useState(false);

  const load = useCallback(async () => {
    try {
      setErr(null);
      const [t, a] = await Promise.all([api<{ items: Team[] }>("/hierarchy/teams"), api<Admin>("/hierarchy")]);
      setTeams(t.items);
      const st = a.escalation_levels.map((s) => ({ id: s.id, name: s.name, description: s.description ?? "", response_hours: s.response_hours ?? ("" as const), hierarchy_level_id: s.hierarchy_level_id }));
      setSteps(st); setStepsBase(JSON.stringify(st));
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the hierarchy"); }
  }, []);
  useEffect(() => { if (canRead) { void load(); api<Page<Person>>("/users?size=200").then((r) => setPeople(r.items.filter((p) => p.status !== "DEACTIVATED" && p.status !== "SUSPENDED"))).catch(() => {}); } }, [canRead, load]);

  async function saveSteps() {
    if (!steps) return;
    setBusySteps(true);
    try {
      await api("/hierarchy/escalation-levels", { method: "PUT", body: { levels: steps.map((s) => ({ id: s.id, name: s.name.trim(), description: s.description || null, response_hours: s.response_hours === "" ? null : Number(s.response_hours), hierarchy_level_id: s.hierarchy_level_id })) } });
      toast.success("Escalation levels saved."); await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save"); } finally { setBusySteps(false); }
  }
  async function remove() {
    if (!del) return;
    await api(`/hierarchy/teams/${del.id}`, { method: "DELETE" });
    toast.success(`${del.name} deleted.`); await load();
  }

  if (!canRead) return <PermissionDenied description="The hierarchy is part of Users and access. Ask an Admin." />;
  if (err) return <ErrorState description={err} onRetry={() => void load()} />;

  return (
    <PageContainer title="Hierarchy" description="Build the teams projects work with. A team has levels from the top down, each with one or more people. Work is handed down the levels; delays escalate up them."
      breadcrumbs={[{ label: "Administration", href: "/admin/users" }, { label: "Hierarchy" }]}
      actions={canEdit ? <Button onClick={() => setEdit(blankDraft())}><Plus className="size-4" aria-hidden="true" />Add team</Button> : undefined}>
      {!teams ? <div className="space-y-2" role="status" aria-label="Loading"><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /></div> : (
        <div className="space-y-10">
          <section aria-label="Teams">
            {teams.length === 0 ? (
              <EmptyState title="No teams yet" description={canEdit ? "Click Add team, give it a name and put people on its levels. Then choose the team when you create a project." : "An Admin has not added a team yet."} actionLabel={canEdit ? "Add team" : undefined} onAction={() => setEdit(blankDraft())} />
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {teams.map((t) => {
                  const hue = projectColor(t.id);
                  const people = t.levels.flatMap((l) => l.members);
                  return (
                    <li key={t.id} className="group relative overflow-hidden rounded-card border bg-surface p-5 pt-6 text-center shadow-card transition-[transform,box-shadow] duration-[var(--dur-base)] hover:-translate-y-0.5 hover:shadow-pop" style={{ borderColor: `color-mix(in srgb, ${hue} 38%, var(--line))`, background: `linear-gradient(180deg, color-mix(in srgb, ${hue} 9%, var(--surface)) 0%, var(--surface) 65%)` }}>
                      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1.5" style={{ background: hue }} />
                      <button type="button" onClick={() => setOpen(t)} aria-label={`Open the ${t.name} tree`} className="flex w-full flex-col items-center gap-2 rounded-ctl focus-visible:outline-none focus-visible:shadow-glow">
                        <span className="flex -space-x-2" aria-hidden="true">{people.slice(0, 5).map((p) => <span key={p.id} className="grid size-9 place-items-center rounded-full text-caption font-semibold text-white ring-2 ring-surface" style={{ background: hue }}>{p.full_name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase()}</span>)}{people.length > 5 && <span className="grid size-9 place-items-center rounded-full bg-surface-2 text-caption font-semibold text-fg-muted ring-2 ring-surface">+{people.length - 5}</span>}</span>
                        <h2 className="max-w-full truncate text-h4 font-semibold" style={{ color: hue }}>{t.name}</h2>
                        {t.description && <p className="line-clamp-2 text-small text-fg-muted">{t.description}</p>}
                        <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-caption text-fg-muted"><span className="inline-flex items-center gap-1"><Users className="size-3.5" aria-hidden="true" />{t.member_count} {t.member_count === 1 ? "person" : "people"}</span><span>{t.levels.length} levels</span><span>{t.project_count} project{t.project_count === 1 ? "" : "s"}</span></p>
                        <span className="inline-flex items-center gap-1 text-small font-medium" style={{ color: hue }}>Open the tree <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" /></span>
                      </button>
                      {canEdit && <div className="mt-3 flex justify-center gap-1 border-t border-line pt-3">
                        <Button variant="secondary" size="sm" aria-label={`Edit ${t.name}`} onClick={() => setEdit(fromTeam(t))}><Pencil className="size-4" aria-hidden="true" />Edit</Button>
                        <Button variant="ghost" size="sm" aria-label={`Delete ${t.name}`} className="text-danger" onClick={() => setDel(t)}><Trash2 className="size-4" aria-hidden="true" /></Button>
                      </div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {steps && (
            <section aria-labelledby="h-esc">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div><h2 id="h-esc" className="text-h4 font-semibold">Escalation levels</h2><p className="text-small text-fg-muted">The steps of every project&rsquo;s escalation matrix and how fast each must answer. A new project fills them from its team, from the level just above the bottom upwards.</p></div>
                {canEdit && <div className="flex gap-2"><Button variant="secondary" size="sm" onClick={() => setSteps([...steps, { id: null, name: `L${steps.length + 1}`, description: "", response_hours: 24, hierarchy_level_id: null }])}><Plus className="size-4" aria-hidden="true" />Add step</Button><Button size="sm" disabled={JSON.stringify(steps) === stepsBase} loading={busySteps} onClick={() => void saveSteps()}>Save steps</Button></div>}
              </div>
              <ol className="grid gap-2 md:grid-cols-3">
                {steps.map((s, i) => (
                  <li key={s.id ?? `n${i}`} className="rounded-card border border-line bg-surface p-3">
                    <div className="flex items-center gap-2"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-warning-soft text-caption font-semibold text-warning">{i + 1}</span><Input aria-label={`Name of escalation level ${i + 1}`} disabled={!canEdit} value={s.name} onChange={(e) => setSteps(steps.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                      {canEdit && <button type="button" aria-label={`Remove ${s.name || "step"}`} onClick={() => setSteps(steps.filter((_, j) => j !== i))} className="rounded p-1 text-danger hover:bg-danger-soft"><Trash2 className="size-4" /></button>}</div>
                    <label className="mt-2 block text-caption text-fg-muted">Respond within (hours)<Input type="number" min={1} disabled={!canEdit} value={s.response_hours} onChange={(e) => setSteps(steps.map((x, j) => (j === i ? { ...x, response_hours: e.target.value === "" ? "" : Number(e.target.value) } : x)))} /></label>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      )}

      {open && (
        <Dialog open onOpenChange={(o) => { if (!o) setOpen(null); }}>
          <DialogContent title={open.name} description="The team from the top down. Click a person to fold or unfold the people under them. A late task is escalated to the level directly above." className="max-h-[92vh] max-w-[min(96vw,72rem)] overflow-y-auto">
            <HierarchyTree levels={open.levels} />
          </DialogContent>
        </Dialog>
      )}
      {edit && <TeamDialog draft={edit} people={people} onClose={() => setEdit(null)} onSaved={async (name) => { setEdit(null); toast.success(`${name} saved.`); await load(); }} />}
      {del && <ConfirmDialog open onOpenChange={(o) => { if (!o) setDel(null); }} destructive title={`Delete “${del.name}”?`} confirmLabel="Delete team" description={del.project_count ? `This team is used by ${del.project_count} project(s), so it cannot be deleted. Choose another team on those projects first.` : "The team is removed. This cannot be undone."} onConfirm={remove} />}
    </PageContainer>
  );
}

/** The Add team / Edit team pop-up. */
function TeamDialog({ draft, people, onClose, onSaved }: { draft: Draft; people: Person[]; onClose: () => void; onSaved: (name: string) => void | Promise<void> }) {
  const [d, setD] = useState<Draft>(draft);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const used = useMemo(() => new Set(d.levels.flatMap((l) => l.members.map((m) => m.id))), [d]);
  const free = people.filter((p) => !used.has(p.id));
  const setLevel = (i: number, p: Partial<TeamLevel>) => setD((x) => ({ ...x, levels: x.levels.map((l, j) => (j === i ? { ...l, ...p } : l)) }));
  const move = (i: number, to: number) => setD((x) => { if (to < 0 || to >= x.levels.length) return x; const n = [...x.levels]; const [a] = n.splice(i, 1); n.splice(to, 0, a); return { ...x, levels: n }; });
  const valid = d.name.trim().length >= 2 && d.levels.length > 0 && d.levels.every((l) => l.name.trim());

  async function save() {
    setBusy(true); setErr(null);
    const body = { name: d.name.trim(), description: d.description.trim() || null, levels: d.levels.map((l) => ({ name: l.name.trim(), user_ids: l.members.map((m) => m.id), reports_to: Object.fromEntries(Object.entries(l.reports ?? {}).filter(([k, v]) => v && l.members.some((m) => m.id === k))) })) };
    try {
      if (d.id) await api(`/hierarchy/teams/${d.id}`, { method: "PUT", body }); else await api("/hierarchy/teams", { method: "POST", body });
      await onSaved(body.name);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save the team"); setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent title={d.id ? "Edit team" : "Add team"} description="Levels run from the top down. Put one or more people on each level." className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-small font-medium">Team name *<Input className="mt-1" autoFocus value={d.name} placeholder="For example Tegra delivery team" onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
            <label className="text-small font-medium">Description<Input className="mt-1" value={d.description} placeholder="Optional" onChange={(e) => setD({ ...d, description: e.target.value })} /></label>
          </div>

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
