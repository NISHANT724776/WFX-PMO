"use client";

import { ArrowLeft, ArrowRight, CornerDownRight, Plus, Save, Trash2, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useDirtyGuard } from "@/components/Unsaved";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

type NodeOut = { id: string; parent_id: string | null; designation: string; color: string | null; hierarchy_team_id: string | null; user_id: string | null; user_name: string | null; user_status: string | null };
type Tree = { can_edit: boolean; project: { id: string; code: string; name: string }; nodes: NodeOut[] };
type N = { key: string; parent: string | null; label: string; user_id: string | null; user_name: string | null; color: string | null; team: string | null };
type MTeam = { id: string; name: string; kind: string; customer: string | null; levels: { name: string; members: { id: string; full_name: string; reports_to: string | null }[] }[] };
type Person = { id: string; name: string; designation?: string | null };

// soft fills, like the colours of a spreadsheet: one per branch
const COLORS = ["#c7e5f5", "#fde0cf", "#c8ecd2", "#f3d3ee", "#fff1b8", "#dcdcf7", "#e5e7eb"];
const ROOT = "__root__";
let seq = 0;
const newKey = () => `n-${Date.now().toString(36)}-${seq++}`;
const toN = (n: NodeOut): N => ({ key: n.id, parent: n.parent_id, label: n.designation, user_id: n.user_id, user_name: n.user_name, color: n.color, team: n.hierarchy_team_id });

/**
 * Project → Hierarchy: the project's own tree. The project at the top; under it the branches (Anupam, Hari, Tegra PMO ...), each going down as a chain,
 * and people on the same level side by side. Everything is done on the tree itself: click a box to name it, put a person in it, colour it, add a box
 * under it or beside it, move it or remove it; drag a box onto another box to draw its line to that box instead. Save keeps it.
 */
export default function ProjectTree({ projectId }: { projectId: string }) {
  const toast = useToast();
  const [tree, setTree] = useState<Tree | null>(null);
  const [nodes, setNodes] = useState<N[]>([]);
  const [saved, setSaved] = useState("[]");
  const [sel, setSel] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [teams, setTeams] = useState<MTeam[]>([]);

  const take = useCallback((t: Tree) => { const ns = t.nodes.map(toN); setTree(t); setNodes(ns); setSaved(JSON.stringify(ns)); }, []);
  const load = useCallback(() => api<Tree>(`/projects/${projectId}/org/tree`).then(take).catch((e) => toast.error(e instanceof Error ? e.message : "Could not load the tree")), [projectId, take, toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<{ items: Person[] }>("/my/adhoc/people").then((r) => setPeople(r.items)).catch(() => {}); }, []);
  useEffect(() => { api<{ items: MTeam[] }>("/hierarchy/teams").then((r) => setTeams(r.items)).catch(() => {}); }, []);
  const dirty = JSON.stringify(nodes) !== saved;
  useDirtyGuard(dirty);
  const edit = !!tree?.can_edit;
  const names = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  const kids = (p: string | null) => nodes.filter((x) => x.parent === p);
  const below = (key: string) => { const s = new Set<string>(); const go = (k: string) => kids(k).forEach((x) => { s.add(x.key); go(x.key); }); go(key); return s; };
  const branchColor = (n: N): string => { let c: N | undefined = n; while (c) { if (c.color) return c.color; c = nodes.find((x) => x.key === c!.parent); } return "#ffffff"; };
  const title = (n: N) => (n.user_id ? names.get(n.user_id) ?? n.user_name ?? "someone" : "") || n.label || "New box";

  const set = (key: string, patch: Partial<N>) => setNodes((ns) => ns.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  function add(parent: string | null, after?: string) {
    const n: N = { key: newKey(), parent, label: "", user_id: null, user_name: null, team: null, color: parent === null ? COLORS[kids(null).length % COLORS.length] : null };
    setNodes((ns) => { if (!after) return [...ns, n]; const i = ns.findIndex((x) => x.key === after); return [...ns.slice(0, i + 1), n, ...ns.slice(i + 1)]; });
    setSel(n.key);
  }
  /** The box becomes the master team: its name, and under it the team's levels, each person under the one they report to (else the first of the level above). */
  function fromTeam(key: string, teamId: string) {
    if (!teamId) { set(key, { team: null }); return; }
    const t = teams.find((x) => x.id === teamId);
    if (!t) return;
    const old = below(key);
    if (old.size && !window.confirm(`Replace the ${old.size} box${old.size === 1 ? "" : "es"} under this one with the people of ${t.name}?`)) return;
    const add: N[] = [];
    const byUser = new Map<string, string>();
    let prev: string[] = [];
    t.levels.forEach((lv) => {
      const now: string[] = [];
      lv.members.forEach((m) => {
        const parent = (m.reports_to && byUser.get(m.reports_to)) || prev[0] || key;
        const k = newKey();
        add.push({ key: k, parent, label: lv.name, user_id: m.id, user_name: m.full_name, color: null, team: null });
        byUser.set(m.id, k); now.push(k);
      });
      if (now.length) prev = now;
    });
    setNodes((ns) => [...ns.filter((x) => !old.has(x.key)).map((x) => (x.key === key ? { ...x, label: t.name, team: t.id } : x)), ...add]);
    toast.success(add.length ? `${t.name}: ${add.length} ${add.length === 1 ? "person" : "people"} added from the Hierarchy master. Change anyone here; the master stays as it is.` : `${t.name} has nobody on its levels yet.`);
  }
  function remove(key: string) {
    const gone = below(key);
    if (gone.size && !window.confirm(`Remove this box and the ${gone.size} box${gone.size === 1 ? "" : "es"} under it?`)) return;
    gone.add(key); setNodes((ns) => ns.filter((x) => !gone.has(x.key))); setSel(null);
  }
  function move(key: string, by: -1 | 1) {
    setNodes((ns) => {
      const n = ns.find((x) => x.key === key)!; const sib = ns.filter((x) => x.parent === n.parent); const i = sib.indexOf(n); const j = i + by;
      if (j < 0 || j >= sib.length) return ns;
      const a = ns.indexOf(sib[i]), b = ns.indexOf(sib[j]); const out = [...ns]; [out[a], out[b]] = [out[b], out[a]]; return out;
    });
  }
  function connect(key: string, to: string) { // draw the box's line to another box (or to the project)
    const parent = to === ROOT ? null : to;
    if (key === to || (parent && below(key).has(parent))) { toast.error("A box cannot hang under itself or under a box below it."); return; }
    setNodes((ns) => { const n = ns.find((x) => x.key === key)!; return [...ns.filter((x) => x.key !== key), { ...n, parent }]; });
  }
  async function save() {
    const bad = nodes.find((n) => !n.label.trim() && !n.user_id);
    if (bad) { setSel(bad.key); toast.error("Give every box a name or a person."); return; }
    setBusy(true);
    try {
      const t = await api<Tree>(`/projects/${projectId}/org/tree`, { method: "PUT", body: { nodes: nodes.map((n) => ({ key: n.key, parent_key: n.parent, designation: n.label.trim(), user_id: n.user_id, color: n.color, hierarchy_team_id: n.team })) } });
      take(t); setSel(null); toast.success("Tree saved.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save the tree"); } finally { setBusy(false); }
  }

  const dropProps = (key: string) => edit ? {
    onDragOver: (e: React.DragEvent) => { if (drag && drag !== key) { e.preventDefault(); setOver(key); } },
    onDragLeave: () => setOver((o) => (o === key ? null : o)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (drag) connect(drag, key); setDrag(null); setOver(null); },
  } : {};

  const box = (n: N) => {
    const on = sel === n.key;
    const who = n.user_id ? names.get(n.user_id) ?? n.user_name : null;
    return (
      <li key={n.key}>
        <div className={cn("relative flex flex-col items-center", on ? "z-50" : "z-10")}>
          <button type="button" draggable={edit} onDragStart={() => setDrag(n.key)} onDragEnd={() => { setDrag(null); setOver(null); }} {...dropProps(n.key)}
            onClick={() => edit && setSel(on ? null : n.key)} title={edit ? "Click to edit · drag onto another box to connect it there" : undefined}
            className={cn("min-w-32 max-w-48 border border-[#1f2937]/70 px-3 py-1.5 text-left text-small text-[#111827] shadow-sm transition-shadow", edit && "cursor-pointer hover:shadow-md",
              on && "ring-2 ring-brand ring-offset-2", over === n.key && "ring-2 ring-success ring-offset-2", drag === n.key && "opacity-50")}
            style={{ background: branchColor(n) }}>
            {n.team && <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#374151]">Team</span>}
            <span className="block truncate font-medium">{title(n)}</span>
            {who && n.label && <span className="block truncate text-[11px] text-[#374151]">{n.label}</span>}
          </button>
          {on && edit && (
            <div className="absolute top-full z-20 mt-2 w-64 rounded-card border border-line bg-surface p-2.5 text-left shadow-pop" onClick={(e) => e.stopPropagation()}>
              <div className="mb-1.5 flex items-center justify-between"><span className="text-xs font-semibold text-fg">Edit box</span><button type="button" aria-label="Close" onClick={() => setSel(null)} className="text-fg-muted hover:text-fg"><X className="size-3.5" /></button></div>
              <label className="block text-[11px] text-fg-muted">Team (from the Hierarchy master)
                <select value={n.team ?? ""} onChange={(e) => fromTeam(n.key, e.target.value)} className="mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-1.5 text-small text-fg">
                  <option value="">Not a team</option>
                  {(["wfx", "customer"] as const).map((k) => { const list = teams.filter((t) => (k === "customer") === (t.kind === "customer")); return list.length ? (
                    <optgroup key={k} label={k === "wfx" ? "WFX teams" : "Customer teams"}>{list.map((t) => <option key={t.id} value={t.id}>{t.name}{t.customer ? ` · ${t.customer}` : ""}</option>)}</optgroup>) : null; })}
                </select>
              </label>
              {n.team && <button type="button" onClick={() => fromTeam(n.key, n.team!)} className="mt-1 text-[11px] text-brand hover:underline">Fill again from the master</button>}
              <label className="mt-1.5 block text-[11px] text-fg-muted">{n.team ? "Team name" : "Name or role"}
                <input value={n.label} onChange={(e) => set(n.key, { label: e.target.value })} placeholder="e.g. Tegra PMO, Team Hari" className="mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-2 text-small text-fg outline-none focus:border-brand" />
              </label>
              <label className="mt-1.5 block text-[11px] text-fg-muted">Person
                <select value={n.user_id ?? ""} onChange={(e) => set(n.key, { user_id: e.target.value || null, user_name: null })} className="mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-1.5 text-small text-fg">
                  <option value="">Nobody</option>
                  {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.designation ? ` · ${p.designation}` : ""}</option>)}
                </select>
              </label>
              <div className="mt-2 flex flex-wrap items-center gap-1" role="group" aria-label="Colour">
                {COLORS.map((c) => <button key={c} type="button" aria-label={`Colour ${c}`} onClick={() => set(n.key, { color: c })} className={cn("size-5 rounded border border-line", n.color === c && "ring-2 ring-brand")} style={{ background: c }} />)}
                <button type="button" onClick={() => set(n.key, { color: null })} className="ml-1 text-[11px] text-fg-muted hover:underline">branch colour</button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1">
                <Button size="sm" variant="secondary" className="px-2" onClick={() => add(n.key)}><CornerDownRight className="size-3.5" />Box under</Button>
                <Button size="sm" variant="secondary" className="px-2" onClick={() => add(n.parent, n.key)}><Plus className="size-3.5" />Box beside</Button>
                <Button size="sm" variant="ghost" onClick={() => move(n.key, -1)}><ArrowLeft className="size-3.5" />Left</Button>
                <Button size="sm" variant="ghost" onClick={() => move(n.key, 1)}>Right<ArrowRight className="size-3.5" /></Button>
              </div>
              <label className="mt-1.5 block text-[11px] text-fg-muted">Line goes up to
                <select value={n.parent ?? ROOT} onChange={(e) => connect(n.key, e.target.value)} className="mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-1.5 text-small text-fg">
                  <option value={ROOT}>{tree?.project.name ?? "The project"} (top)</option>
                  {nodes.filter((x) => x.key !== n.key && !below(n.key).has(x.key)).map((x) => <option key={x.key} value={x.key}>{title(x)}</option>)}
                </select>
              </label>
              <Button size="sm" variant="ghost" className="mt-1.5 w-full text-danger" onClick={() => remove(n.key)}><Trash2 className="size-3.5" />Remove box</Button>
            </div>
          )}
        </div>
        {kids(n.key).length > 0 && <ul>{kids(n.key).map(box)}</ul>}
      </li>
    );
  };

  if (!tree) return <Skeleton className="h-64 w-full" />;
  return (
    <section aria-labelledby="pt-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="pt-title" className="text-h3 font-semibold">Project hierarchy</h2>
          <p className="text-small text-fg-muted">{edit ? "Click a box to name it, put a person in it, colour it or add a box under or beside it. Drag a box onto another box to draw its line there." : "Only a Super Admin can change this tree."}</p>
        </div>
        {edit && (
          <div className="flex items-center gap-2">
            {dirty && <span className="text-xs text-warning">Not saved</span>}
            <Button size="sm" variant="ghost" disabled={!dirty || busy} onClick={() => { setNodes(JSON.parse(saved)); setSel(null); }}><Undo2 className="size-4" />Discard</Button>
            <Button size="sm" disabled={!dirty || busy} onClick={() => void save()}><Save className="size-4" />{busy ? "Saving…" : "Save"}</Button>
          </div>
        )}
      </div>
      <div className={cn("overflow-x-auto rounded-card border border-line bg-surface p-6", sel ? "pb-80" : "pb-8")} onClick={(e) => { if (e.target === e.currentTarget) setSel(null); }}>
        <div className="org-tree mx-auto w-max min-w-full">
          <ul>
            <li>
              <div className="relative z-10 flex flex-col items-center gap-2">
                <div {...dropProps(ROOT)} className={cn("border border-[#1f2937]/70 bg-[#92d050] px-4 py-2 text-center text-sm font-semibold text-[#111827] shadow-sm", over === ROOT && "ring-2 ring-success ring-offset-2")}>{tree.project.name}</div>
                {edit && <Button size="sm" variant="secondary" onClick={() => add(null)}><Plus className="size-3.5" />Add branch</Button>}
              </div>
              {kids(null).length > 0 && <ul>{kids(null).map(box)}</ul>}
            </li>
          </ul>
        </div>
        {nodes.length === 0 && <p className="mt-4 text-center text-small text-fg-muted">{edit ? "No branches yet. Add one under the project, e.g. Anupam, Hari or Tegra PMO." : "No tree yet."}</p>}
      </div>
    </section>
  );
}
