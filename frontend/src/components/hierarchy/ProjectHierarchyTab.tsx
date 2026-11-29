"use client";

import { ArrowDown, ArrowUp, Clock, GripVertical, Search, Sparkles, UserPlus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/overlays";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useDirtyGuard } from "@/components/Unsaved";
import HierarchyTree, { type TreeLevel } from "./HierarchyTree";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";

type Person = { id: string; full_name: string; email: string; designation: string | null; account_type: string; level?: string | null; in_team?: boolean; is_owner?: boolean };
type Step = { id: string; name: string; rank: number; response_hours: number | null; description: string | null; members: Person[] };
type Ladder = { levels: { id: string; name: string; rank: number; members: Person[] }[]; unplaced: Person[]; team_size: number; team?: { id: string; name: string } | null };
type HTeam = { id: string; name: string; member_count: number; levels?: TreeLevel[] };
type Matrix = { steps: Step[]; people: Person[]; access_granted_to?: string[] };
type Draft = Record<string, string[]>; // step id -> ordered user ids
type Drag = { userId: string; from: string | null };

const initials = (n: string) => n.split(/[\s.]+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join("");
const toDraft = (m: Matrix): Draft => Object.fromEntries(m.steps.map((s) => [s.id, s.members.map((x) => x.id)]));

/** Project → Hierarchy. Top: the team's hierarchy, built automatically from designations. Bottom: the escalation matrix, edited by dragging people in, out and up/down. */
export default function ProjectHierarchyTab({ projectId }: { projectId: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const canEdit = can("raci.assign");
  const [ladder, setLadder] = useState<Ladder | null>(null);
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [reset, setReset] = useState(false);
  const [hteams, setHteams] = useState<HTeam[]>([]);
  useEffect(() => { api<{ items: HTeam[] }>("/hierarchy/teams").then((r) => setHteams(r.items)).catch(() => {}); }, []);

  const load = useCallback(async () => {
    try {
      setErr(null);
      const [l, m] = await Promise.all([api<Ladder>(`/projects/${projectId}/hierarchy`), api<Matrix>(`/projects/${projectId}/escalation`)]);
      setLadder(l); setMatrix(m); setDraft(toDraft(m));
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the hierarchy"); }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  const people = useMemo(() => new Map((matrix?.people ?? []).map((p) => [p.id, p])), [matrix]);
  const dirty = useMemo(() => !!matrix && JSON.stringify(draft) !== JSON.stringify(toDraft(matrix)), [draft, matrix]);
  useDirtyGuard(dirty);
  async function chooseTeam(id: string) {
    if (dirty && !window.confirm("You have unsaved matrix changes. Switch the team and discard them?")) return;
    try {
      const r = await api<{ granted: string[] }>(`/projects/${projectId}/hierarchy/team`, { method: "PUT", body: { team_id: id || null } });
      toast.success(id ? (r.granted.length ? `Team set. ${r.granted.length} ${r.granted.length === 1 ? "person" : "people"} can now open this project.` : "Team set.") : "Team removed.");
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not set the team"); }
  }
  const inAnyStep = (id: string) => Object.values(draft).some((ids) => ids.includes(id));

  const place = useCallback((userId: string, to: string, index: number, from: string | null) => {
    setDraft((d) => {
      const n: Draft = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, [...v]]));
      let at = index;
      if (from && n[from]) { const i = n[from].indexOf(userId); if (i >= 0) { n[from].splice(i, 1); if (from === to && i < index) at -= 1; } }
      if (!n[to].includes(userId)) n[to].splice(Math.max(0, Math.min(at, n[to].length)), 0, userId);
      return n;
    });
  }, []);
  const remove = (stepId: string, userId: string) => setDraft((d) => ({ ...d, [stepId]: d[stepId].filter((x) => x !== userId) }));
  const nudge = (stepId: string, i: number, by: number) => setDraft((d) => { const a = [...d[stepId]]; const j = i + by; if (j < 0 || j >= a.length) return d; [a[i], a[j]] = [a[j], a[i]]; return { ...d, [stepId]: a }; });

  async function save() {
    if (!matrix) return;
    setSaving(true);
    try {
      const r = await api<Matrix>(`/projects/${projectId}/escalation`, { method: "PUT", body: { steps: matrix.steps.map((s) => ({ level_id: s.id, user_ids: draft[s.id] ?? [] })) } });
      setMatrix(r); setDraft(toDraft(r));
      toast.success(r.access_granted_to?.length ? `Matrix saved. ${r.access_granted_to.join(", ")} can now open this project.` : "Escalation matrix saved.");
      setLadder(await api<Ladder>(`/projects/${projectId}/hierarchy`));
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save"); } finally { setSaving(false); }
  }
  async function autoFill(replace: boolean) {
    try { const r = await api<Matrix>(`/projects/${projectId}/escalation/auto-fill`, { method: "POST", body: { replace } }); setMatrix(r); setDraft(toDraft(r)); toast.success(replace ? "Matrix reset to the team defaults." : "Added the people missing from each step."); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not auto-fill"); }
  }

  if (err) return <ErrorState description={err} onRetry={() => void load()} />;
  if (!ladder || !matrix) return <div className="space-y-3" role="status" aria-label="Loading"><Skeleton className="h-24 w-full" /><Skeleton className="h-64 w-full" /></div>;

  const needle = q.trim().toLowerCase();
  const palette = matrix.people.filter((p) => !needle || `${p.full_name} ${p.email} ${p.designation ?? ""} ${p.level ?? ""}`.toLowerCase().includes(needle));
  const card = (p: Person, from: string | null, extra?: React.ReactNode) => (
    <div draggable={canEdit} onDragStart={(e) => { e.dataTransfer.effectAllowed = "copyMove"; e.dataTransfer.setData("text/plain", p.id); setDrag({ userId: p.id, from }); }} onDragEnd={() => { setDrag(null); setOver(null); }}
      className={cn("flex items-center gap-2 rounded-ctl border border-line bg-surface px-2 py-1.5 text-small", canEdit && "cursor-grab active:cursor-grabbing", drag?.userId === p.id && "opacity-50")}>
      {canEdit && <GripVertical className="size-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />}
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-caption font-semibold text-brand-fg" aria-hidden="true">{initials(p.full_name)}</span>
      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.full_name}{p.is_owner ? <span className="ml-1 text-caption font-normal text-fg-muted">(owner)</span> : null}</span><span className="block truncate text-caption text-fg-muted">{p.designation ?? p.account_type}</span></span>
      {extra}
    </div>
  );

  return (
    <div className="space-y-8">
      {/* ---------------------------------------------------------------- the hierarchy, built from the team */}
      <section aria-labelledby="ph-ladder">
        <h2 id="ph-ladder" className="text-h3 font-semibold">Project hierarchy</h2>
        <div className={cn("mb-3 mt-2 flex flex-wrap items-center gap-2 rounded-card border p-3", ladder.team ? "border-line bg-surface" : "border-warning-line bg-warning-soft")}>
          <label className="text-small font-medium" htmlFor="ph-team">Hierarchy team</label>
          <select id="ph-team" disabled={!canEdit} value={ladder.team?.id ?? ""} onChange={(e) => void chooseTeam(e.target.value)} className="h-9 min-w-56 rounded-ctl border border-line bg-surface px-2 text-small"><option value="">{ladder.team ? "Remove the team" : "Choose a team…"}</option>{hteams.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.member_count} people)</option>)}</select>
          {!ladder.team && <span className="text-small text-warning">No team yet, so nobody can be given work on this project. Choose one{hteams.length === 0 ? " (add a team under Administration → Hierarchy first)" : ""}.</span>}
        </div>
        <p className="mb-3 text-small text-fg-muted">{ladder.team ? <>The levels of <b>{ladder.team.name}</b> ({ladder.team_size} {ladder.team_size === 1 ? "person" : "people"} on this project). Change the team under Administration → Hierarchy.</> : <>Without a team, people are placed by their designation ({ladder.team_size} on this project).</>}</p>
        {(() => { const t = hteams.find((x) => x.id === ladder.team?.id); return t?.levels && t.levels.some((l) => l.members.length) ? <div className="mb-4 rounded-card border-[1.5px] border-card-edge bg-surface p-4 shadow-card"><HierarchyTree levels={t.levels} /><p className="mt-1 text-caption text-fg-muted">Click a person to open the people who report to them. The number is how many sit under them.</p></div> : null; })()}
        <ol className="space-y-2">
          {ladder.levels.filter((l) => l.members.length > 0).map((l, i) => (
            <li key={l.id} className="rounded-card border border-line bg-surface p-3">
              <div className="mb-2 flex items-center gap-2"><span className="grid size-6 place-items-center rounded-full bg-brand-soft text-caption font-semibold text-brand-fg">{i + 1}</span><h3 className="text-small font-semibold">{l.name}</h3><Badge tone="neutral">{l.members.length}</Badge></div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{l.members.map((m) => <div key={m.id}>{card(m, null)}</div>)}</div>
            </li>
          ))}
          {ladder.levels.every((l) => l.members.length === 0) && ladder.unplaced.length === 0 && <li className="rounded-card border border-dashed border-line p-4 text-small text-fg-muted">No team yet. Give people access to this project, or add them to the matrix below.</li>}
        </ol>
        {ladder.unplaced.length > 0 && <div className="mt-3 rounded-card border border-dashed border-line p-3"><h3 className="mb-2 text-small font-semibold">No level yet <span className="font-normal text-fg-muted">(their designation is empty or not on any level)</span></h3><div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{ladder.unplaced.map((m) => <div key={m.id}>{card(m, null)}</div>)}</div></div>}
      </section>

      {/* ---------------------------------------------------------------- the escalation matrix */}
      <section aria-labelledby="ph-matrix">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div><h2 id="ph-matrix" className="text-h3 font-semibold">Escalation matrix</h2><p className="text-small text-fg-muted">{canEdit ? "Drag people from the list into a step, between steps or up and down inside one. Use × to remove. " : ""}The first person on a step is called first. Anyone you add becomes part of the project team.</p></div>
          {canEdit && <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => (dirty ? toast.error("Save or discard your changes first.") : void autoFill(false))}><Sparkles className="size-4" aria-hidden="true" />Fill from team</Button>
            <Button variant="ghost" size="sm" onClick={() => (dirty ? toast.error("Save or discard your changes first.") : setReset(true))}>Reset to defaults</Button>
            {dirty && <Button variant="ghost" size="sm" onClick={() => setDraft(toDraft(matrix))}>Discard</Button>}
            <Button size="sm" disabled={!dirty} loading={saving} onClick={() => void save()}>Save matrix</Button>
          </div>}
        </div>
        <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <aside aria-label="People" className="min-w-0">
            <div className="relative mb-2"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" /><Input aria-label="Find a person" className="pl-9" placeholder="Find a person" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <ul className="max-h-[28rem] space-y-1.5 overflow-y-auto pr-1">
              {palette.map((p) => (
                <li key={p.id}>{card(p, null, <span className="flex shrink-0 flex-col items-end gap-0.5">{inAnyStep(p.id) && <Badge tone="success">in matrix</Badge>}{!p.in_team && <Badge tone="warning">not on team</Badge>}</span>)}</li>
              ))}
              {palette.length === 0 && <li className="px-1 py-2 text-small text-fg-muted">Nobody matches.</li>}
            </ul>
          </aside>
          <div className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {matrix.steps.map((s) => {
              const ids = draft[s.id] ?? [];
              const addable = matrix.people.filter((p) => !ids.includes(p.id));
              return (
                <section key={s.id} aria-label={s.name} onDragOver={(e) => { if (drag && canEdit) { e.preventDefault(); setOver(s.id); } }} onDragLeave={() => setOver((o) => (o === s.id ? null : o))}
                  onDrop={(e) => { e.preventDefault(); if (drag) place(drag.userId, s.id, ids.length, drag.from); setDrag(null); setOver(null); }}
                  className={cn("flex min-h-48 flex-col rounded-card border bg-surface-2/50 p-3 transition-colors", over === s.id ? "border-brand bg-brand-soft/40" : "border-line")}>
                  <header className="mb-2"><h3 className="text-small font-semibold">{s.name}</h3>{s.response_hours ? <p className="flex items-center gap-1 text-caption text-fg-muted"><Clock className="size-3" aria-hidden="true" />respond within {s.response_hours}h</p> : null}{s.description && <p className="text-caption text-fg-muted">{s.description}</p>}</header>
                  <ol className="flex-1 space-y-1.5">
                    {ids.map((uid, i) => {
                      const p = people.get(uid);
                      if (!p) return null;
                      return (
                        <li key={uid} onDragOver={(e) => { if (drag && canEdit) { e.preventDefault(); e.stopPropagation(); setOver(s.id); } }} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (drag) place(drag.userId, s.id, i, drag.from); setDrag(null); setOver(null); }}>
                          {card(p, s.id, canEdit ? (
                            <span className="flex shrink-0 items-center">
                              <button type="button" aria-label={`Move ${p.full_name} up in ${s.name}`} disabled={i === 0} onClick={() => nudge(s.id, i, -1)} className="rounded p-0.5 text-fg-muted hover:bg-surface-2 disabled:opacity-30"><ArrowUp className="size-3.5" /></button>
                              <button type="button" aria-label={`Move ${p.full_name} down in ${s.name}`} disabled={i === ids.length - 1} onClick={() => nudge(s.id, i, 1)} className="rounded p-0.5 text-fg-muted hover:bg-surface-2 disabled:opacity-30"><ArrowDown className="size-3.5" /></button>
                              <button type="button" aria-label={`Remove ${p.full_name} from ${s.name}`} onClick={() => remove(s.id, uid)} className="rounded p-0.5 text-danger hover:bg-danger-soft"><X className="size-3.5" /></button>
                            </span>) : null)}
                        </li>
                      );
                    })}
                    {ids.length === 0 && <li className="grid h-16 place-items-center rounded-ctl border border-dashed border-line text-caption text-fg-muted">{canEdit ? "Drop a person here" : "Nobody yet"}</li>}
                  </ol>
                  {canEdit && addable.length > 0 && (
                    <label className="mt-2 flex items-center gap-1.5 text-caption text-fg-muted"><UserPlus className="size-3.5 shrink-0" aria-hidden="true" /><span className="sr-only">Add a person to {s.name}</span>
                      <select aria-label={`Add a person to ${s.name}`} value="" onChange={(e) => { if (e.target.value) place(e.target.value, s.id, ids.length, null); }} className="h-8 w-full rounded-ctl border border-line bg-surface px-1.5 text-caption text-fg">
                        <option value="">Add a person…</option>{addable.map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.designation ? ` (${p.designation})` : ""}</option>)}
                      </select></label>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      </section>
      <ConfirmDialog open={reset} onOpenChange={setReset} destructive title="Reset the matrix to the team defaults?" confirmLabel="Reset" description="Everyone is removed from every step and the steps are refilled from the project team by level. Your manual choices are lost." onConfirm={() => autoFill(true)} />
    </div>
  );
}
