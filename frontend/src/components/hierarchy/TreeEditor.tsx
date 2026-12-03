"use client";

import { ArrowLeft, ArrowRight, Building2, CornerDownRight, FolderKanban, GripVertical, Plus, Trash2, Users, X } from "lucide-react";
import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";

/** One box of a hierarchy tree. A box with a person is drawn as a person card; a box without one is a label (a team, a unit, a branch). */
export type TreeNode = { key: string; parent: string | null; label: string; user_id: string | null; user_name: string | null; color: string | null; team: string | null };
export type TreePerson = { id: string; name: string; designation?: string | null };
/** A team of the Hierarchy master, offered when a box should become that team (project trees only). */
export type MasterTeam = { id: string; name: string; kind: string; customer: string | null; tree?: { key: string; parent_key: string | null; label: string; user_id: string | null; user_name?: string | null; color: string | null }[] };

// one accent per branch; the card's avatar and the label's edge take it
export const COLORS = ["#2f80ed", "#f2994a", "#27ae60", "#bb6bd9", "#e2b007", "#5b5fc7", "#6b7280"];
// the soft fills trees were saved with before: shown as their accent
const LEGACY: Record<string, string> = { "#c7e5f5": COLORS[0], "#fde0cf": COLORS[1], "#c8ecd2": COLORS[2], "#f3d3ee": COLORS[3], "#fff1b8": COLORS[4], "#dcdcf7": COLORS[5], "#e5e7eb": COLORS[6], "#ffffff": COLORS[6] };
const ROOT = "__root__";
let seq = 0;
export const newKey = () => `n-${Date.now().toString(36)}-${seq++}`;
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

/**
 * The hierarchy tree editor, shared by Project → Hierarchy and Administration → Hierarchy. Everything is done on the tree: click a box to name it,
 * put a person in it, colour it, add a box under or beside it, move it left or right, or remove it; drag a box (by the card) onto another box to hang
 * it there. The parent keeps the boxes and saves them.
 */
export default function TreeEditor({ nodes, setNodes, edit, rootLabel, rootHint, people, teams, empty, unique }: {
  nodes: TreeNode[]; setNodes: Dispatch<SetStateAction<TreeNode[]>>; edit: boolean; rootLabel: string; rootHint?: string;
  people: TreePerson[]; teams?: MasterTeam[]; empty?: string; /** a person can be in one box only (a master team) */ unique?: boolean;
}) {
  const toast = useToast();
  const [sel, setSel] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const names = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const kids = (p: string | null) => nodes.filter((x) => x.parent === p);
  const below = (key: string) => { const s = new Set<string>(); const go = (k: string) => kids(k).forEach((x) => { s.add(x.key); go(x.key); }); go(key); return s; };
  const roots = nodes.filter((x) => x.parent === null);
  const branchColor = (n: TreeNode): string => {
    let c: TreeNode | undefined = n, top = n;
    while (c) { if (c.color) return LEGACY[c.color.toLowerCase()] ?? c.color; top = c; c = nodes.find((x) => x.key === c!.parent); }
    return COLORS[Math.max(0, roots.indexOf(top)) % (COLORS.length - 1)]; // no colour picked: each branch gets its own accent
  };
  const personName = (n: TreeNode) => (n.user_id ? names.get(n.user_id)?.name ?? n.user_name ?? "someone" : "");
  const title = (n: TreeNode) => personName(n) || n.label || "New box";
  const peopleUnder = (key: string) => [...below(key)].filter((k) => nodes.find((x) => x.key === k)?.user_id).length;
  const used = new Set(!unique ? [] : nodes.map((n) => n.user_id).filter(Boolean));

  const set = (key: string, patch: Partial<TreeNode>) => setNodes((ns) => ns.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  function add(parent: string | null, after?: string) {
    const n: TreeNode = { key: newKey(), parent, label: "", user_id: null, user_name: null, team: null, color: parent === null ? COLORS[kids(null).length % (COLORS.length - 1)] : null };
    setNodes((ns) => { if (!after) return [...ns, n]; const i = ns.findIndex((x) => x.key === after); return [...ns.slice(0, i + 1), n, ...ns.slice(i + 1)]; });
    setSel(n.key);
  }
  /** The box becomes the master team: its name, and under it the team's tree exactly as the master draws it. */
  function fromTeam(key: string, teamId: string) {
    if (!teamId) { set(key, { team: null }); return; }
    const t = teams?.find((x) => x.id === teamId);
    if (!t) return;
    const old = below(key);
    if (old.size && !window.confirm(`Replace the ${old.size} box${old.size === 1 ? "" : "es"} under this one with ${t.name}?`)) return;
    const map = new Map((t.tree ?? []).map((m) => [m.key, newKey()]));
    const add: TreeNode[] = (t.tree ?? []).map((m) => ({ key: map.get(m.key)!, parent: (m.parent_key && map.get(m.parent_key)) || key, label: m.label, user_id: m.user_id, user_name: m.user_name ?? null, color: m.color, team: null }));
    setNodes((ns) => [...ns.filter((x) => !old.has(x.key)).map((x) => (x.key === key ? { ...x, label: t.name, team: t.id } : x)), ...add]);
    const n = add.filter((x) => x.user_id).length;
    toast.success(add.length ? `${t.name}: ${n} ${n === 1 ? "person" : "people"} added from the Hierarchy master. Change anyone here; the master stays as it is.` : `${t.name} has nobody in it yet.`);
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
  function connect(key: string, to: string) {
    const parent = to === ROOT ? null : to;
    if (key === to || (parent && below(key).has(parent))) { toast.error("A box cannot hang under itself or under a box below it."); return; }
    setNodes((ns) => { const n = ns.find((x) => x.key === key)!; return [...ns.filter((x) => x.key !== key), { ...n, parent }]; });
  }

  const dropProps = (key: string) => edit ? {
    onDragOver: (e: React.DragEvent) => { if (drag && drag !== key && !(key !== ROOT && below(drag).has(key))) { e.preventDefault(); setOver(key); } },
    onDragLeave: () => setOver((o) => (o === key ? null : o)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (drag) connect(drag, key); setDrag(null); setOver(null); },
  } : {};

  const card = (n: TreeNode) => {
    const on = sel === n.key, c = branchColor(n), who = personName(n), count = peopleUnder(n.key);
    const role = n.user_id ? (n.label || names.get(n.user_id!)?.designation || "") : "";
    const common = {
      type: "button" as const, draggable: edit, "aria-pressed": on,
      onDragStart: (e: React.DragEvent) => { e.dataTransfer.effectAllowed = "move"; setDrag(n.key); },
      onDragEnd: () => { setDrag(null); setOver(null); }, ...dropProps(n.key),
      onClick: () => edit && setSel(on ? null : n.key),
      title: edit ? "Click to edit · drag onto another box to hang it there" : undefined,
    };
    const rings = cn(on && "ring-2 ring-brand ring-offset-2 ring-offset-surface", over === n.key && "ring-2 ring-success ring-offset-2 ring-offset-surface scale-[1.03]", drag === n.key && "opacity-40");
    if (n.user_id) return (
      <button {...common} className={cn("group/card flex min-w-44 max-w-60 items-center gap-2.5 rounded-full border border-line bg-surface py-1 pl-1 pr-3 text-left shadow-sm transition-[box-shadow,transform] duration-150", edit && "cursor-grab hover:-translate-y-px hover:shadow-md active:cursor-grabbing", rings)}>
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full text-[11px] font-semibold text-white shadow-inner" style={{ background: c }}>{initials(who)}</span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-small font-semibold text-fg">{who}</span>
          {role && <span className="block truncate text-[11px] italic text-fg-muted">{role}</span>}
        </span>
        {count > 0 && <span className="shrink-0 rounded-full bg-surface-2 px-1.5 text-[10px] font-semibold tabular-nums text-fg-muted" title={`${count} ${count === 1 ? "person" : "people"} below`}>{count}</span>}
      </button>
    );
    const Icon = n.team ? Building2 : Users;
    return (
      <button {...common} className={cn("flex max-w-56 items-center gap-1.5 rounded-md border bg-surface px-2.5 py-1 text-left text-small font-medium text-fg shadow-sm transition-[box-shadow,transform] duration-150", edit && "cursor-grab hover:shadow-md active:cursor-grabbing", rings)}
        style={{ borderColor: `color-mix(in srgb, ${c} 55%, var(--line))`, borderLeft: `3px solid ${c}` }}>
        <Icon className="size-3.5 shrink-0" style={{ color: c }} aria-hidden="true" />
        <span className="truncate">{n.label || "New box"}</span>
        {count > 0 && <span className="ml-0.5 shrink-0 text-[10px] font-semibold tabular-nums text-fg-muted">{count}</span>}
      </button>
    );
  };

  const box = (n: TreeNode) => {
    const on = sel === n.key;
    return (
      <li key={n.key}>
        <div className={cn("relative flex flex-col items-center", on ? "z-50" : "z-10")}>
          {card(n)}
          {on && edit && (
            <div className="absolute top-full z-20 mt-2 w-64 rounded-card border border-line bg-surface p-2.5 text-left shadow-pop" onClick={(e) => e.stopPropagation()}>
              <div className="mb-1.5 flex items-center justify-between"><span className="flex items-center gap-1 text-xs font-semibold text-fg"><GripVertical className="size-3.5 text-fg-muted" aria-hidden="true" />Edit box</span><button type="button" aria-label="Close" onClick={() => setSel(null)} className="text-fg-muted hover:text-fg"><X className="size-3.5" /></button></div>
              {teams && <>
                <label className="block text-[11px] text-fg-muted">Team (from the Hierarchy master)
                  <select value={n.team ?? ""} onChange={(e) => fromTeam(n.key, e.target.value)} className="mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-1.5 text-small text-fg">
                    <option value="">Not a team</option>
                    {(["wfx", "customer"] as const).map((k) => { const list = teams.filter((t) => (k === "customer") === (t.kind === "customer")); return list.length ? (
                      <optgroup key={k} label={k === "wfx" ? "WFX teams" : "Customer teams"}>{list.map((t) => <option key={t.id} value={t.id}>{t.name}{t.customer ? ` · ${t.customer}` : ""}</option>)}</optgroup>) : null; })}
                  </select>
                </label>
                {n.team && <button type="button" onClick={() => fromTeam(n.key, n.team!)} className="mt-1 text-[11px] text-brand hover:underline">Fill again from the master</button>}
              </>}
              <label className="mt-1.5 block text-[11px] text-fg-muted">{n.team ? "Team name" : n.user_id ? "Role (shown under the name)" : "Name"}
                <input value={n.label} onChange={(e) => set(n.key, { label: e.target.value })} placeholder={n.user_id ? "e.g. Project manager" : "e.g. Tegra PMO, Sacramento"} className="mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-2 text-small text-fg outline-none focus:border-brand" />
              </label>
              <label className="mt-1.5 block text-[11px] text-fg-muted">Person
                <select value={n.user_id ?? ""} onChange={(e) => set(n.key, { user_id: e.target.value || null, user_name: null })} className="mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-1.5 text-small text-fg">
                  <option value="">Nobody (a label box)</option>
                  {people.filter((p) => p.id === n.user_id || !used.has(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}{p.designation ? ` · ${p.designation}` : ""}</option>)}
                </select>
              </label>
              <div className="mt-2 flex flex-wrap items-center gap-1" role="group" aria-label="Colour">
                {COLORS.map((c) => <button key={c} type="button" aria-label={`Colour ${c}`} onClick={() => set(n.key, { color: c })} className={cn("size-5 rounded-full border border-line", n.color === c && "ring-2 ring-brand ring-offset-1")} style={{ background: c }} />)}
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
                  <option value={ROOT}>{rootLabel} (top)</option>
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

  const total = nodes.filter((n) => n.user_id).length;
  return (
    <div className={cn("org-canvas overflow-x-auto rounded-card border border-line p-6", sel ? "pb-80" : "pb-8")} onClick={(e) => { if (e.target === e.currentTarget) setSel(null); }}>
      <div className="org-tree org-tree-amber mx-auto w-max min-w-full">
        <ul>
          <li>
            <div className="relative z-10 flex flex-col items-center gap-2">
              <div {...dropProps(ROOT)} className={cn("flex items-center gap-2 rounded-lg border-2 border-[#f2b84b] bg-surface px-3.5 py-1.5 text-small font-semibold text-fg shadow-sm transition-transform", over === ROOT && "ring-2 ring-success ring-offset-2 scale-[1.03]")}>
                <FolderKanban className="size-4 text-[#d9901a]" aria-hidden="true" />
                <span>{rootLabel}</span>
                {total > 0 && <span className="rounded-full bg-[#fdf1d8] px-1.5 text-[10px] font-semibold tabular-nums text-[#9a6408]" title={`${total} ${total === 1 ? "person" : "people"} in the tree`}>{total}</span>}
              </div>
              {rootHint && <span className="text-[11px] text-fg-muted">{rootHint}</span>}
              {edit && <Button size="sm" variant="secondary" onClick={() => add(null)}><Plus className="size-3.5" />Add branch</Button>}
            </div>
            {kids(null).length > 0 && <ul>{kids(null).map(box)}</ul>}
          </li>
        </ul>
      </div>
      {nodes.length === 0 && <p className="mt-4 text-center text-small text-fg-muted">{empty ?? (edit ? "No boxes yet. Click Add branch." : "No tree yet.")}</p>}
    </div>
  );
}
