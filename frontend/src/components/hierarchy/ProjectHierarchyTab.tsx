"use client";

import { Bell, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import RulesTab from "@/components/project/RulesTab";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import HierarchyTree from "./HierarchyTree";
import ProjectCustomerHierarchy from "./ProjectCustomerHierarchy";
import ProjectOrgBuilder from "./ProjectOrgBuilder";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";

type Person = { id: string; full_name: string; email: string; designation: string | null; is_owner?: boolean };
type Ladder = { levels: { id: string; name: string; rank: number; members: Person[] }[]; unplaced: Person[]; team_size: number; team?: { id: string; name: string } | null };
type HTeam = { id: string; name: string; member_count: number };

/**
 * Project → Hierarchy. One org chart of the project's team, top down. Escalation follows the chart: work that runs late goes to the level directly above,
 * and the people there are told by notification and e-mail. The project's automation rules live here too.
 */
export default function ProjectHierarchyTab({ projectId }: { projectId: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const canEdit = can("raci.assign");
  const [ladder, setLadder] = useState<Ladder | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hteams, setHteams] = useState<HTeam[]>([]);
  useEffect(() => { api<{ items: HTeam[] }>("/hierarchy/teams?kind=wfx").then((r) => setHteams(r.items)).catch(() => {}); }, []);
  const load = useCallback(async () => {
    try { setErr(null); setLadder(await api<Ladder>(`/projects/${projectId}/hierarchy`)); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load the hierarchy"); }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  async function chooseTeam(id: string) {
    try {
      const r = await api<{ granted: string[] }>(`/projects/${projectId}/hierarchy/team`, { method: "PUT", body: { team_id: id || null } });
      toast.success(id ? (r.granted.length ? `Team set. ${r.granted.length} ${r.granted.length === 1 ? "person" : "people"} can now open this project.` : "Team set.") : "Team removed.");
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not set the team"); }
  }

  if (err) return <ErrorState description={err} onRetry={() => void load()} />;
  if (!ladder) return <div className="space-y-3" role="status" aria-label="Loading"><Skeleton className="h-24 w-full" /><Skeleton className="h-64 w-full" /></div>;
  const levels = ladder.levels.map((l) => ({ id: l.id, name: l.name, members: l.members }));

  return (
    <div className="space-y-8">
      <ProjectOrgBuilder projectId={projectId} />

      <section aria-labelledby="ph-ladder">
        <h2 id="ph-ladder" className="text-h3 font-semibold">WFX hierarchy</h2>
        <div className={cn("mb-3 mt-2 flex flex-wrap items-center gap-2 rounded-card border p-3", ladder.team ? "border-line bg-surface" : "border-warning-line bg-warning-soft")}>
          <label className="text-small font-medium" htmlFor="ph-team">Hierarchy team</label>
          <select id="ph-team" disabled={!canEdit} value={ladder.team?.id ?? ""} onChange={(e) => void chooseTeam(e.target.value)} className="h-9 min-w-56 rounded-ctl border border-line bg-surface px-2 text-small">
            <option value="">{ladder.team ? "No team (use designations)" : "Choose a team…"}</option>
            {hteams.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.member_count} {t.member_count === 1 ? "person" : "people"})</option>)}
          </select>
          {!ladder.team && <span className="text-small text-warning">No team yet, so nobody can be given work on this project. Choose one{hteams.length === 0 ? " (add a team under Administration → Hierarchy first)" : ""}.</span>}
        </div>
        <p className="mb-4 text-small text-fg-muted">{ladder.team ? <>The levels of <b>{ladder.team.name}</b> ({ladder.team_size} {ladder.team_size === 1 ? "person" : "people"} on this project). Change the team under Administration → Hierarchy.</> : <>Without a team, people are placed by their designation ({ladder.team_size} on this project).</>}</p>
        <HierarchyTree levels={levels} />
        {ladder.unplaced.length > 0 && (
          <div className="mx-auto mt-4 max-w-3xl rounded-card border border-dashed border-line p-3">
            <h3 className="mb-1 text-small font-semibold">On the project but not on a level</h3>
            <p className="text-small text-fg-muted">{ladder.unplaced.map((p) => p.full_name).join(", ")}. Add them to a level of the team to include them in escalation.</p>
          </div>
        )}
      </section>

      <ProjectCustomerHierarchy projectId={projectId} />

      <section aria-labelledby="ph-esc" className="mx-auto max-w-3xl rounded-card border border-line bg-surface p-4">
        <h2 id="ph-esc" className="flex items-center gap-2 text-h3 font-semibold"><Bell className="size-5 text-primary" aria-hidden="true" />How escalation works</h2>
        <p className="mt-1 text-body text-fg-muted">There is no separate matrix to keep. The chart above is the matrix: when a task runs late, it goes to the level directly above the person holding it. Everyone on that level gets a notification and an e-mail, the first of them takes the task, and the earlier owner stays on it as a helper. If it is still late after the wait, it moves up one more level, until it reaches the top.</p>
      </section>

      <section aria-labelledby="ph-rules">
        <h2 id="ph-rules" className="mb-1 flex items-center gap-2 text-h3 font-semibold"><Zap className="size-5 text-primary" aria-hidden="true" />Automation rules</h2>
        <p className="mb-3 text-small text-fg-muted">&ldquo;When this happens, do that.&rdquo; Rules run by themselves when a task changes and never block the change.</p>
        <RulesTab projectId={projectId} />
      </section>
    </div>
  );
}
