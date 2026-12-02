"use client";

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, ChevronRight, GitBranch, GripVertical, Pencil, Plus, Save, Trash2, Undo2, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useDirtyGuard } from "@/components/Unsaved";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

type TeamRow = { id: string; name: string; position: number; nodes: number; people: number };
type Dept = { id: string; name: string; position: number; teams: TeamRow[] };
type Overview = { can_edit: boolean; suggestions: string[]; departments: Dept[] };
type NodeOut = { id: string; parent_id: string | null; position: number; designation: string; user_id: string | null; user_name: string | null; user_status: string | null };
type Tree = { can_edit: boolean; team: { id: string; name: string }; department: { id: string; name: string }; nodes: NodeOut[] };
type N = { key: string; parent: string | null; designation: string; user_id: string | null; user_name?: string | null };
type Person = { id: string; name: string; designation?: string | null };

let seq = 0;
const newKey = () => `new-${Date.now().toString(36)}-${seq++}`;
const field = "h-8 rounded-md border border-line bg-surface px-2 text-small outline-none focus:border-brand disabled:bg-surface-2";

/** Puts the boxes in display order: each parent, then its children in their order (depth first). */
function ordered(nodes: N[]): { n: N; depth: number }[] {
  const out: { n: N; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => nodes.filter((x) => x.parent === parent).forEach((x) => { out.push({ n: x, depth }); walk(x.key, depth + 1); });
  walk(null, 0);
  return out;
}
const descendants = (nodes: N[], key: string): Set<string> => { const s = new Set<string>(); const go = (k: string) => nodes.filter((x) => x.parent === k).forEach((x) => { s.add(x.key); go(x.key); }); go(key); return s; };

/** The org chart preview: boxes with connector lines, each branch under its person. */
function Chart({ nodes, people }: { nodes: N[]; people: Map<string, string> }) {
  const kids = (p: string | null) => nodes.filter((x) => x.parent === p);
  const box = (n: N) => (
    <li key={n.key}>
      <div className="relative z-10 inline-flex min-w-36 max-w-48 flex-col items-center rounded-card border border-line bg-surface px-3 py-2 text-center shadow-card">
        <b className="max-w-full truncate text-small text-fg" title={n.designation}>{n.designation || "–"}</b>
        <span className="max-w-full truncate text-caption text-fg-muted">{n.user_id ? (people.get(n.user_id) ?? n.user_name ?? "someone") : "vacant"}</span>
      </div>
      {kids(n.key).length > 0 && <ul>{kids(n.key).map(box)}</ul>}
    </li>
  );
  if (!nodes.length) return <p className="p-6 text-center text-small text-fg-muted">No boxes yet.</p>;
  return <div className="org-tree overflow-x-auto px-2 pb-4 pt-2"><ul className="mx-auto w-max">{kids(null).map(box)}</ul></div>;
}

/** One team's organisation chart, built freely: any number of branches and levels, people at the same level, moves by drag or buttons. Saved as a whole. */
function TeamEditor({ projectId, teamId, people, onSaved }: { projectId: string; teamId: string; people: Person[]; onSaved: () => void }) {
  const toast = useToast();
  const [tree, setTree] = useState<Tree | null>(null);
  const [nodes, setNodes] = useState<N[]>([]);
  const [saved, setSaved] = useState("[]");
  const [shut, setShut] = useState<Set<string>>(new Set());
  const [view, setView] = useState<"edit" | "chart">("edit");
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const t = await api<Tree>(`/projects/${projectId}/org/teams/${teamId}`);
    const ns = t.nodes.map((n) => ({ key: n.id, parent: n.parent_id, designation: n.designation, user_id: n.user_id, user_name: n.user_name }));
    setTree(t); setNodes(ns); setSaved(JSON.stringify(ns)); setShut(new Set());
  }, [projectId, teamId]);
  useEffect(() => { void load().catch((e) => toast.error(e instanceof Error ? e.message : "Could not load the chart")); }, [load, toast]);
  const dirty = JSON.stringify(nodes) !== saved;
  useDirtyGuard(dirty);
  const can = !!tree?.can_edit;
  const pmap = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);

  const set = (key: string, patch: Partial<N>) => setNodes((ns) => ns.map((n) => (n.key === key ? { ...n, ...patch } : n)));
  const siblings = (ns: N[], parent: string | null) => ns.filter((x) => x.parent === parent);
  function addChild(parent: string | null) { const k = newKey(); setNodes((ns) => [...ns, { key: k, parent, designation: parent ? "New role" : "Project Manager", user_id: null }]); if (parent) setShut((s) => { const n = new Set(s); n.delete(parent); return n; }); }
  function addSibling(n: N) { const k = newKey(); setNodes((ns) => { const i = ns.findIndex((x) => x.key === n.key); const c = [...ns]; c.splice(i + 1, 0, { key: k, parent: n.parent, designation: "New role", user_id: null }); return c; }); }
  function remove(n: N) {
    const gone = descendants(nodes, n.key);
    if (gone.size && !window.confirm(`Delete "${n.designation}" and the ${gone.size} box${gone.size === 1 ? "" : "es"} under it?`)) return;
    setNodes((ns) => ns.filter((x) => x.key !== n.key && !gone.has(x.key)));
  }
  function move(n: N, by: number) { // among its siblings
    setNodes((ns) => { const sib = siblings(ns, n.parent); const i = sib.findIndex((x) => x.key === n.key), j = i + by; if (j < 0 || j >= sib.length) return ns; const a = ns.indexOf(sib[i]), b = ns.indexOf(sib[j]); const c = [...ns]; [c[a], c[b]] = [c[b], c[a]]; return c; });
  }
  function indent(n: N) { // under the sibling just above it
    const sib = siblings(nodes, n.parent); const i = sib.findIndex((x) => x.key === n.key);
    if (i > 0) { set(n.key, { parent: sib[i - 1].key }); setShut((s) => { const x = new Set(s); x.delete(sib[i - 1].key); return x; }); }
  }
  function outdent(n: N) { // up one level: beside the person it reported to
    if (!n.parent) return;
    const p = nodes.find((x) => x.key === n.parent);
    setNodes((ns) => { const c = ns.filter((x) => x.key !== n.key); const i = c.findIndex((x) => x.key === p?.key); c.splice(i + 1, 0, { ...n, parent: p?.parent ?? null }); return c; });
  }
  function dropOn(target: string | null) { // the dragged box (with its whole branch) now reports to the target
    const k = drag; setDrag(null); setOver(null);
    if (!k || k === target) return;
    if (target && descendants(nodes, k).has(target)) { toast.error("A box cannot move under its own branch."); return; }
    setNodes((ns) => { const n = ns.find((x) => x.key === k)!; const c = ns.filter((x) => x.key !== k); c.push({ ...n, parent: target }); return c; });
    if (target) setShut((s) => { const x = new Set(s); x.delete(target); return x; });
  }
  async function save() {
    if (nodes.some((n) => !n.designation.trim())) { toast.error("Every box needs a designation."); return; }
    setBusy(true);
    try {
      const body = { nodes: ordered(nodes).map(({ n }) => ({ key: n.key, parent_key: n.parent, designation: n.designation.trim(), user_id: n.user_id })) };
      const t = await api<Tree>(`/projects/${projectId}/org/teams/${teamId}/tree`, { method: "PUT", body });
      const ns = t.nodes.map((n) => ({ key: n.id, parent: n.parent_id, designation: n.designation, user_id: n.user_id, user_name: n.user_name }));
      setTree(t); setNodes(ns); setSaved(JSON.stringify(ns)); toast.success("Chart saved."); onSaved();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save the chart"); } finally { setBusy(false); }
  }

  if (!tree) return <p className="p-6 text-small text-fg-muted">Loading the chart…</p>;
  const rows = ordered(nodes);
  const hidden = new Set([...shut].flatMap((k) => [...descendants(nodes, k)]));
  const btn = "grid size-7 place-items-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-30";
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-h4 font-semibold text-fg"><span className="text-fg-muted">{tree.department.name} ›</span> {tree.team.name}</h3>
        <div className="inline-flex rounded-ctl border border-line bg-surface p-0.5" role="tablist" aria-label="Chart view">
          {([["edit", "Edit"], ["chart", "Chart"]] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)} className={cn("rounded-md px-3 py-1 text-small", view === k ? "bg-brand font-medium text-brand-on" : "text-fg-muted")}>{l}</button>)}
        </div>
        {view === "edit" && <><Button size="sm" variant="secondary" onClick={() => setShut(new Set())}>Expand all</Button><Button size="sm" variant="secondary" onClick={() => setShut(new Set(nodes.filter((n) => nodes.some((x) => x.parent === n.key)).map((n) => n.key)))}>Collapse all</Button></>}
        {can && <><Button size="sm" variant="ghost" disabled={!dirty || busy} onClick={() => void load()}><Undo2 className="size-4" aria-hidden="true" />Discard</Button><Button size="sm" loading={busy} disabled={!dirty} onClick={() => void save()}><Save className="size-4" aria-hidden="true" />Save</Button></>}
      </div>
      {view === "chart" ? <Chart nodes={nodes} people={pmap} /> : (
        <div onDragOver={(e) => { if (drag) { e.preventDefault(); setOver("__top"); } }} onDrop={(e) => { e.preventDefault(); if (over === "__top") dropOn(null); }}
          className={cn("rounded-card border border-line bg-surface p-2", over === "__top" && "ring-2 ring-brand/40")}>
          {rows.length === 0 ? <p className="p-6 text-center text-small text-fg-muted">This team has no chart yet.{can ? " Start with the top person." : ""}</p> : (
            <ul className="space-y-1" aria-label="Organisation chart">
              {rows.filter(({ n }) => !hidden.has(n.key)).map(({ n, depth }) => {
                const hasKids = nodes.some((x) => x.parent === n.key);
                const sib = siblings(nodes, n.parent); const i = sib.findIndex((x) => x.key === n.key);
                return (
                  <li key={n.key} style={{ marginLeft: depth * 28 }} draggable={can} onDragStart={(e) => { e.stopPropagation(); setDrag(n.key); }} onDragEnd={() => { setDrag(null); setOver(null); }}
                    onDragOver={(e) => { if (drag && drag !== n.key) { e.preventDefault(); e.stopPropagation(); setOver(n.key); } }} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); dropOn(n.key); }}
                    className={cn("relative flex flex-wrap items-center gap-1.5 rounded-ctl border bg-surface px-2 py-1.5", over === n.key ? "border-brand bg-brand-soft" : "border-line", drag === n.key && "opacity-40", depth > 0 && "before:absolute before:-left-4 before:top-1/2 before:h-px before:w-3 before:bg-line-strong")}>
                    {can && <GripVertical className="size-4 shrink-0 cursor-grab text-fg-subtle" aria-label="Drag onto another box to move this branch under it" />}
                    <button type="button" className={btn} disabled={!hasKids} onClick={() => setShut((s) => { const x = new Set(s); if (x.has(n.key)) x.delete(n.key); else x.add(n.key); return x; })} aria-label={shut.has(n.key) ? "Expand" : "Collapse"}>{hasKids ? (shut.has(n.key) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />) : <span className="size-1.5 rounded-full bg-line-strong" />}</button>
                    <input aria-label="Designation" disabled={!can} value={n.designation} onChange={(e) => set(n.key, { designation: e.target.value })} className={cn(field, "w-52 font-medium")} />
                    <select aria-label={`Person in ${n.designation}`} disabled={!can} value={n.user_id ?? ""} onChange={(e) => set(n.key, { user_id: e.target.value || null })} className={cn(field, "w-56")}>
                      <option value="">Vacant</option>
                      {n.user_id && !pmap.has(n.user_id) && <option value={n.user_id}>{n.user_name ?? "someone"} (inactive)</option>}
                      {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.designation ? ` · ${p.designation}` : ""}</option>)}
                    </select>
                    {can && <span className="ml-auto flex flex-wrap items-center">
                      <button type="button" className={btn} onClick={() => addChild(n.key)} title="Add someone reporting to this box" aria-label={`Add a box under ${n.designation}`}><GitBranch className="size-4" /></button>
                      <button type="button" className={btn} onClick={() => addSibling(n)} title="Add a box at the same level" aria-label={`Add a box beside ${n.designation}`}><Plus className="size-4" /></button>
                      <button type="button" className={btn} disabled={i <= 0} onClick={() => move(n, -1)} aria-label="Move up"><ArrowUp className="size-4" /></button>
                      <button type="button" className={btn} disabled={i >= sib.length - 1} onClick={() => move(n, 1)} aria-label="Move down"><ArrowDown className="size-4" /></button>
                      <button type="button" className={btn} disabled={!n.parent} onClick={() => outdent(n)} title="Up one level" aria-label="Up one level"><ArrowLeft className="size-4" /></button>
                      <button type="button" className={btn} disabled={i <= 0} onClick={() => indent(n)} title="Report to the box above" aria-label="Report to the box above"><ArrowRight className="size-4" /></button>
                      <button type="button" className={cn(btn, "hover:text-danger")} onClick={() => remove(n)} aria-label={`Delete ${n.designation}`}><Trash2 className="size-4" /></button>
                    </span>}
                  </li>
                );
              })}
            </ul>
          )}
          {can && <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2"><Button size="sm" variant="secondary" onClick={() => addChild(null)}><Plus className="size-4" aria-hidden="true" />Add a top box</Button>
            <span className="text-caption text-fg-muted">Drag a box onto another to move it with its branch; drop it here, on the background, to make it a top box.</span></div>}
        </div>
      )}
    </div>
  );
}

/** Project → Hierarchy → Departments and teams: Project → Departments → Teams → each team's own organisation chart → people. */
export default function ProjectOrgBuilder({ projectId }: { projectId: string }) {
  const toast = useToast();
  const [ov, setOv] = useState<Overview | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [newDept, setNewDept] = useState("");
  const [teamName, setTeamName] = useState<Record<string, string>>({});
  const load = useCallback(() => api<Overview>(`/projects/${projectId}/org`).then((o) => { setOv(o); setSel((s) => s ?? o.departments.flatMap((d) => d.teams)[0]?.id ?? null); }).catch((e) => toast.error(e instanceof Error ? e.message : "Could not load the departments")), [projectId, toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<{ items: Person[] }>("/my/adhoc/people").then((r) => setPeople(r.items)).catch(() => {}); }, []);
  const run = async (fn: () => Promise<Overview>, ok?: string) => { try { setOv(await fn()); if (ok) toast.success(ok); } catch (e) { toast.error(e instanceof Error ? e.message : "That did not work"); } };
  const base = `/projects/${projectId}/org`;
  const can = !!ov?.can_edit;

  const addDept = (name: string) => name.trim() && run(() => api<Overview>(`${base}/departments`, { method: "POST", body: { name: name.trim() } }), `${name.trim()} added.`).then(() => setNewDept(""));
  const renameDept = (d: Dept) => { const n = window.prompt("Department name", d.name); if (n && n.trim() !== d.name) void run(() => api<Overview>(`${base}/departments/${d.id}`, { method: "PATCH", body: { name: n.trim() } })); };
  const deleteDept = (d: Dept) => { if (window.confirm(`Delete ${d.name}${d.teams.length ? ` with its ${d.teams.length} team(s) and their charts` : ""}?`)) void run(() => api<Overview>(`${base}/departments/${d.id}`, { method: "DELETE" }), `${d.name} deleted.`).then(() => setSel((s) => (d.teams.some((t) => t.id === s) ? null : s))); };
  const moveDept = (i: number, by: number) => { if (!ov) return; const ids = ov.departments.map((d) => d.id); const j = i + by; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; void run(() => api<Overview>(`${base}/departments/order`, { method: "POST", body: { ids } })); };
  const addTeam = (d: Dept) => { const n = (teamName[d.id] ?? "").trim(); if (n) void run(() => api<Overview>(`${base}/departments/${d.id}/teams`, { method: "POST", body: { name: n } }), `${n} added to ${d.name}.`).then(() => setTeamName((t) => ({ ...t, [d.id]: "" }))); };
  const renameTeam = (t: TeamRow) => { const n = window.prompt("Team name", t.name); if (n && n.trim() !== t.name) void run(() => api<Overview>(`${base}/teams/${t.id}`, { method: "PATCH", body: { name: n.trim() } })); };
  const moveTeam = (t: TeamRow, to: string) => void run(() => api<Overview>(`${base}/teams/${t.id}`, { method: "PATCH", body: { department_id: to } }), `${t.name} moved.`);
  const deleteTeam = (t: TeamRow) => { if (window.confirm(`Delete ${t.name} and its chart?`)) void run(() => api<Overview>(`${base}/teams/${t.id}`, { method: "DELETE" }), `${t.name} deleted.`).then(() => setSel((s) => (s === t.id ? null : s))); };
  const orderTeam = (d: Dept, i: number, by: number) => { const ids = d.teams.map((t) => t.id); const j = i + by; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; void run(() => api<Overview>(`${base}/departments/${d.id}/teams/order`, { method: "POST", body: { ids } })); };

  const ib = "grid size-6 place-items-center rounded text-fg-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30";
  if (!ov) return <p className="text-small text-fg-muted">Loading the departments…</p>;
  return (
    <section aria-labelledby="org-h" className="space-y-3">
      <div><h2 id="org-h" className="text-h3 font-semibold">Departments and teams</h2><p className="text-small text-fg-muted">This project&apos;s own structure: departments, the teams in each, and each team&apos;s organisation chart. Nothing here touches another project.{can ? "" : " Only a Super Admin can change it."}</p></div>
      <div className="grid gap-4 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <aside aria-label="Departments" className="space-y-3 rounded-card border border-line bg-surface p-3">
          {ov.departments.length === 0 && <p className="text-small text-fg-muted">No departments yet.</p>}
          {ov.departments.map((d, di) => (
            <div key={d.id} className="rounded-ctl border border-line">
              <div className="flex items-center gap-1 border-b border-line bg-surface-2 px-2 py-1.5">
                <b className="min-w-0 flex-1 truncate text-small text-fg">{d.name}</b><span className="text-caption text-fg-muted">{d.teams.length}</span>
                {can && <><button type="button" className={ib} disabled={di === 0} onClick={() => moveDept(di, -1)} aria-label={`Move ${d.name} up`}><ArrowUp className="size-3.5" /></button><button type="button" className={ib} disabled={di === ov.departments.length - 1} onClick={() => moveDept(di, 1)} aria-label={`Move ${d.name} down`}><ArrowDown className="size-3.5" /></button><button type="button" className={ib} onClick={() => renameDept(d)} aria-label={`Rename ${d.name}`}><Pencil className="size-3.5" /></button><button type="button" className={cn(ib, "hover:text-danger")} onClick={() => deleteDept(d)} aria-label={`Delete ${d.name}`}><Trash2 className="size-3.5" /></button></>}
              </div>
              <ul className="p-1">
                {d.teams.map((t, ti) => (
                  <li key={t.id} className={cn("group flex items-center gap-1 rounded-md px-1.5 py-1", sel === t.id ? "bg-brand-soft" : "hover:bg-surface-2")}>
                    <button type="button" onClick={() => setSel(t.id)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-small"><Users className="size-3.5 shrink-0 text-fg-subtle" aria-hidden="true" /><span className="truncate">{t.name}</span><span className="shrink-0 text-caption text-fg-muted">{t.people}/{t.nodes}</span></button>
                    {can && <span className="flex opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      <button type="button" className={ib} disabled={ti === 0} onClick={() => orderTeam(d, ti, -1)} aria-label={`Move ${t.name} up`}><ArrowUp className="size-3.5" /></button>
                      <button type="button" className={ib} onClick={() => renameTeam(t)} aria-label={`Rename ${t.name}`}><Pencil className="size-3.5" /></button>
                      <select aria-label={`Move ${t.name} to another department`} value="" onChange={(e) => e.target.value && moveTeam(t, e.target.value)} className="h-6 w-6 cursor-pointer appearance-none rounded bg-transparent text-[0px]" title="Move to another department">
                        <option value="">Move to…</option>{ov.departments.filter((x) => x.id !== d.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                      <button type="button" className={cn(ib, "hover:text-danger")} onClick={() => deleteTeam(t)} aria-label={`Delete ${t.name}`}><Trash2 className="size-3.5" /></button>
                    </span>}
                  </li>
                ))}
                {can && <li className="flex gap-1 px-1 pt-1"><input aria-label={`New team in ${d.name}`} value={teamName[d.id] ?? ""} onChange={(e) => setTeamName((x) => ({ ...x, [d.id]: e.target.value }))} onKeyDown={(e) => { if (e.key === "Enter") addTeam(d); }} placeholder="New team name" className={cn(field, "h-7 min-w-0 flex-1 text-caption")} /><button type="button" className={ib} onClick={() => addTeam(d)} aria-label={`Add the team to ${d.name}`}><Plus className="size-4" /></button></li>}
              </ul>
            </div>
          ))}
          {can && <div className="space-y-2 border-t border-line pt-3">
            <div className="flex gap-1"><input aria-label="New department" value={newDept} onChange={(e) => setNewDept(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void addDept(newDept); }} placeholder="New department" className={cn(field, "min-w-0 flex-1")} /><Button size="sm" onClick={() => void addDept(newDept)}><Plus className="size-4" aria-hidden="true" />Add</Button></div>
            {ov.suggestions.length > 0 && <div className="flex flex-wrap gap-1">{ov.suggestions.map((s) => <button key={s} type="button" onClick={() => void addDept(s)} className="rounded-full border border-line px-2.5 py-0.5 text-caption text-fg-muted hover:border-brand hover:text-brand-fg">+ {s}</button>)}</div>}
          </div>}
        </aside>
        <div className="min-w-0 rounded-card border border-line bg-surface-2/40 p-3">
          {sel && ov.departments.some((d) => d.teams.some((t) => t.id === sel)) ? <TeamEditor key={sel} projectId={projectId} teamId={sel} people={people} onSaved={() => void load()} />
            : <p className="p-8 text-center text-small text-fg-muted">{ov.departments.some((d) => d.teams.length) ? "Choose a team to open its organisation chart." : "Add a department, then a team in it; the team's chart opens here."}</p>}
        </div>
      </div>
    </section>
  );
}
