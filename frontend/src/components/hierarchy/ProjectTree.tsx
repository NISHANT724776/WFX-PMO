"use client";

import { Save, Undo2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useDirtyGuard } from "@/components/Unsaved";
import { api } from "@/lib/api";
import TreeEditor, { type MasterTeam, type TreeNode, type TreePerson } from "./TreeEditor";

type NodeOut = { id: string; parent_id: string | null; designation: string; color: string | null; hierarchy_team_id: string | null; user_id: string | null; user_name: string | null; user_status: string | null };
type Tree = { can_edit: boolean; project: { id: string; code: string; name: string }; nodes: NodeOut[] };
const toN = (n: NodeOut): TreeNode => ({ key: n.id, parent: n.parent_id, label: n.designation, user_id: n.user_id, user_name: n.user_name, color: n.color, team: n.hierarchy_team_id });

/**
 * Project → Hierarchy: the project's own tree. The project at the top; under it the branches (Anupam, Hari, Tegra PMO ...), each going down, people on
 * the same level side by side. A box can become a team of the Hierarchy master, which brings that team's tree; the people can then be changed here.
 */
export default function ProjectTree({ projectId }: { projectId: string }) {
  const toast = useToast();
  const [tree, setTree] = useState<Tree | null>(null);
  const [nodes, setNodes] = useState<TreeNode[]>([]);
  const [saved, setSaved] = useState("[]");
  const [people, setPeople] = useState<TreePerson[]>([]);
  const [busy, setBusy] = useState(false);
  const [teams, setTeams] = useState<MasterTeam[]>([]);

  const take = useCallback((t: Tree) => { const ns = t.nodes.map(toN); setTree(t); setNodes(ns); setSaved(JSON.stringify(ns)); }, []);
  const load = useCallback(() => api<Tree>(`/projects/${projectId}/org/tree`).then(take).catch((e) => toast.error(e instanceof Error ? e.message : "Could not load the tree")), [projectId, take, toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<{ items: TreePerson[] }>("/my/adhoc/people").then((r) => setPeople(r.items)).catch(() => {}); }, []);
  useEffect(() => { api<{ items: (MasterTeam & { kind?: string })[] }>("/hierarchy/teams").then((r) => setTeams(r.items.filter((t) => t.kind !== "product"))).catch(() => {}); }, []);
  const dirty = JSON.stringify(nodes) !== saved;
  useDirtyGuard(dirty);
  const edit = !!tree?.can_edit;

  async function save() {
    if (nodes.some((n) => !n.label.trim() && !n.user_id)) { toast.error("Give every box a name or a person."); return; }
    setBusy(true);
    try {
      const t = await api<Tree>(`/projects/${projectId}/org/tree`, { method: "PUT", body: { nodes: nodes.map((n) => ({ key: n.key, parent_key: n.parent, designation: n.label.trim(), user_id: n.user_id, color: n.color, hierarchy_team_id: n.team })) } });
      take(t); toast.success("Tree saved.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save the tree"); } finally { setBusy(false); }
  }

  if (!tree) return <Skeleton className="h-64 w-full" />;
  return (
    <section aria-labelledby="pt-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="pt-title" className="text-h3 font-semibold">Project hierarchy</h2>
          <p className="text-small text-fg-muted">{edit ? "Click a box to edit it, add a box under or beside it, or pick a team from the Hierarchy master. Drag a box onto another box to hang it there." : "Only a Super Admin can change this tree."}</p>
        </div>
        {edit && (
          <div className="flex items-center gap-2">
            {dirty && <span className="text-xs text-warning">Not saved</span>}
            <Button size="sm" variant="ghost" disabled={!dirty || busy} onClick={() => setNodes(JSON.parse(saved))}><Undo2 className="size-4" />Discard</Button>
            <Button size="sm" disabled={!dirty || busy} onClick={() => void save()}><Save className="size-4" />{busy ? "Saving…" : "Save"}</Button>
          </div>
        )}
      </div>
      <TreeEditor nodes={nodes} setNodes={setNodes} edit={edit} rootLabel={tree.project.name} rootHint={tree.project.code} people={people} teams={teams}
        empty={edit ? "No branches yet. Add one under the project, e.g. Anupam, Hari or Tegra PMO." : "No tree yet."} />
    </section>
  );
}
