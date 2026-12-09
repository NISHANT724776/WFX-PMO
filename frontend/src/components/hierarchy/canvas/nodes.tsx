"use client";

import { Handle, NodeResizer, NodeToolbar, Position, type NodeProps } from "@xyflow/react";
import { BadgeCheck, Boxes, Building2, ChevronDown, ChevronRight, FolderKanban, GitBranchPlus, LayoutGrid, Link2, Plus, Trash2, User, Users, UsersRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useCanvas } from "./ctx";
import { accent, initials, KIND_LABEL, type NodeKind, PALETTE, patchBox, patchSection, ROOT_H, ROOT_W, SECTION_HEAD, title } from "./model";

export const KIND_ICON: Record<NodeKind, typeof User> = { department: Building2, team: Users, subteam: UsersRound, person: User, role: BadgeCheck, group: Boxes };
const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left] as const;

/** Connection points on all four sides: drag from one to another box to connect them, or onto empty canvas to add a box there. */
function Handles({ show }: { show: boolean }) {
  return (
    <>
      {SIDES.map((p) => (
        <Handle key={p} id={p} type="source" position={p} isConnectable={show}
          className={cn("!size-3 !rounded-full !border-2 !border-surface !bg-primary transition-opacity", show ? "opacity-0 group-hover:opacity-100" : "!pointer-events-none opacity-0")} />
      ))}
    </>
  );
}

function InlineText({ value, onDone, className, placeholder }: { value: string; onDone: (v: string) => void; className?: string; placeholder?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [v, setV] = useState(value);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  return (
    <input ref={ref} value={v} placeholder={placeholder} aria-label="Name" onChange={(e) => setV(e.target.value)}
      onBlur={() => onDone(v)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") onDone(v); if (e.key === "Escape") onDone(value); }}
      className={cn("nodrag w-full rounded border border-primary bg-surface px-1 text-fg outline-none", className)} />
  );
}

export function RootNode({ selected }: NodeProps) {
  const { doc, edit, act, spot, project } = useCanvas();
  const name = project.name;
  const tops = doc.nodes.filter((n) => n.parent === null).length;
  const people = new Set(doc.nodes.filter((n) => n.user_id).map((n) => n.user_id)).size;
  return (
    <div className={cn("group relative flex items-center gap-3 rounded-2xl border bg-blue-800 px-4 text-white shadow-md transition-opacity", selected ? "ring-2 ring-primary ring-offset-2" : "border-transparent", spot && !spot.has("root") && "opacity-25")}
      style={{ width: ROOT_W, height: ROOT_H }}>
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/15"><FolderKanban className="size-5" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium uppercase tracking-wide text-white/70">Project · {project.code}</p>
        <p className="truncate font-semibold">{name ?? "Project"}</p>
        <p className="text-[11px] text-white/70">{tops} branch{tops === 1 ? "" : "es"} · {people} {people === 1 ? "person" : "people"}</p>
      </div>
      {edit && (
        <button type="button" title="Add a branch under the project" aria-label="Add a branch under the project" onClick={() => act.addChild("root")}
          className="nodrag absolute -bottom-10 left-1/2 grid size-6 -translate-x-1/2 place-items-center rounded-full border border-line bg-surface text-fg shadow hover:bg-primary hover:text-white">
          <Plus className="size-3.5" />
        </button>
      )}
      <Handles show={edit} />
    </div>
  );
}

export function BoxNode({ id, selected }: NodeProps) {
  const c = useCanvas();
  const { doc, edit, act, names, teams, spot, path, kidCount, memberCount } = c;
  const b = c.boxOf(id);
  const [renaming, setRenaming] = useState(false);
  if (!b) return null;
  const color = accent(doc, b);
  const Icon = KIND_ICON[b.kind] ?? Users;
  const kids = kidCount.get(b.key) ?? 0;
  const members = memberCount.get(b.key) ?? 0;
  const person = !!b.user_id;
  const name = title(b, names);
  const sub = person ? b.label || b.subtitle || KIND_LABEL.person : b.subtitle || KIND_LABEL[b.kind];
  const inactive = person && b.user_status && b.user_status !== "ACTIVE";
  const single = selected && doc.nodes.length > 0;
  return (
    <>
      {edit && <NodeResizer isVisible={selected} minWidth={160} minHeight={56} maxWidth={600} maxHeight={400} color="var(--color-primary)" handleClassName="!size-2 !rounded-sm" lineClassName="!border-primary/40" />}
      {edit && single && (
        <NodeToolbar position={Position.Top} offset={10} className="flex items-center gap-0.5 rounded-lg border border-line bg-elevated p-1 shadow-lg">
          <ToolBtn label="Add a box under this one (Tab)" onClick={() => act.addChild(b.key)}><GitBranchPlus className="size-4" /></ToolBtn>
          <ToolBtn label="Add a box beside this one (Enter)" onClick={() => act.addSibling(b.key)}><Plus className="size-4" /></ToolBtn>
          <span className="mx-1 h-5 w-px bg-line" />
          {PALETTE.map((p) => (
            <button key={p} type="button" title="Colour" aria-label={`Colour ${p}`} onClick={() => act.setColor([b.key], p)}
              className={cn("size-4 rounded-full border border-black/10", b.color === p && "ring-2 ring-primary ring-offset-1")} style={{ background: p }} />
          ))}
          <ToolBtn label="Use the branch colour" onClick={() => act.setColor([b.key], null)}><span className="text-[10px] font-semibold">Auto</span></ToolBtn>
          <span className="mx-1 h-5 w-px bg-line" />
          {kids > 0 && <ToolBtn label={b.collapsed ? "Show the boxes under it" : "Hide the boxes under it"} onClick={() => act.toggleCollapse(b.key)}>{b.collapsed ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}</ToolBtn>}
          {kids > 0 && <ToolBtn label="Tidy up this branch" onClick={() => act.tidy(b.key)}><LayoutGrid className="size-4" /></ToolBtn>}
          <ToolBtn label="Delete (Del)" danger onClick={() => act.remove([b.key])}><Trash2 className="size-4" /></ToolBtn>
        </NodeToolbar>
      )}
      <div
        onDoubleClick={() => edit && setRenaming(true)}
        className={cn(
          "group relative flex size-full items-center gap-2.5 overflow-visible rounded-xl border bg-surface pl-3 pr-2.5 shadow-sm transition-[opacity,box-shadow]",
          selected ? "border-primary ring-2 ring-primary/30" : "border-line hover:shadow-md",
          path.has(b.key) && !selected && "ring-2 ring-warning/60",
          spot && !spot.has(b.key) && "opacity-25",
          inactive && "border-dashed",
        )}
        style={{ boxShadow: undefined }}
      >
        <span className="absolute inset-y-2 left-0 w-[3px] rounded-r" style={{ background: color }} aria-hidden="true" />
        {person ? (
          <span className="grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold text-white" style={{ background: color }}>{initials(name)}</span>
        ) : (
          <span className="grid size-9 shrink-0 place-items-center rounded-lg" style={{ background: `color-mix(in srgb, ${color} 14%, transparent)`, color }}><Icon className="size-[18px]" aria-hidden="true" /></span>
        )}
        <div className="min-w-0 flex-1">
          {renaming ? (
            <InlineText value={b.label} placeholder={person ? "Role, e.g. Team lead" : "Name"} onDone={(v) => { setRenaming(false); if (v !== b.label) act.change((d) => patchBox(d, b.key, { label: v })); }} className="text-small" />
          ) : (
            <p className="truncate text-small font-semibold text-fg" title={name}>{name}</p>
          )}
          <p className="truncate text-[11px] text-fg-muted" title={sub}>
            {sub}{inactive ? " · inactive" : ""}
          </p>
          {(b.team || members > 0) && (
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-[10px] text-fg-subtle">
              {b.team && <span className="truncate rounded bg-surface-2 px-1">{teams.get(b.team) ?? "Master team"}</span>}
              {members > 0 && <span className="inline-flex items-center gap-0.5"><Link2 className="size-3" aria-hidden="true" />{members} member{members === 1 ? "" : "s"}</span>}
            </p>
          )}
        </div>
        {kids > 0 && (
          <button type="button" onClick={(e) => { e.stopPropagation(); act.toggleCollapse(b.key); }}
            title={b.collapsed ? `Show ${kids} box${kids === 1 ? "" : "es"} under it` : "Hide the boxes under it"} aria-label={b.collapsed ? "Expand" : "Collapse"}
            className={cn("nodrag absolute left-1/2 grid h-5 min-w-5 -translate-x-1/2 place-items-center rounded-full border border-line bg-surface px-1 text-[10px] font-semibold text-fg-muted shadow-sm hover:text-fg",
              c.vertical ? "-bottom-2.5" : "-right-2.5 left-auto top-1/2 -translate-y-1/2 translate-x-0")}>
            {b.collapsed ? `+${kids}` : <ChevronDown className="size-3" />}
          </button>
        )}
        <Handles show={edit} />
      </div>
    </>
  );
}

function ToolBtn({ label, onClick, children, danger }: { label: string; onClick: () => void; children: React.ReactNode; danger?: boolean }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick}
      className={cn("grid h-7 min-w-7 place-items-center rounded-md px-1 text-fg-muted hover:bg-surface-2 hover:text-fg", danger && "hover:bg-danger-soft hover:text-danger")}>
      {children}
    </button>
  );
}

export function SectionNode({ id, selected }: NodeProps) {
  const { doc, edit, act, spot } = useCanvas();
  const s = doc.sections.find((x) => x.key === id);
  const [renaming, setRenaming] = useState(false);
  if (!s) return null;
  const color = s.color ?? "#64748b";
  if (s.kind === "note") {
    return (
      <>
        {edit && <NodeResizer isVisible={selected} minWidth={120} minHeight={60} color="var(--color-primary)" handleClassName="!size-2 !rounded-sm" />}
        <div onDoubleClick={() => edit && setRenaming(true)} className={cn("size-full overflow-hidden rounded-md p-3 text-small text-fg shadow-md", selected && "ring-2 ring-primary", spot && "opacity-40")}
          style={{ background: s.color ?? "#fff3b0" }}>
          {renaming ? (
            <textarea autoFocus defaultValue={s.name} aria-label="Note" className="nodrag size-full resize-none bg-transparent outline-none"
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") setRenaming(false); }}
              onBlur={(e) => { setRenaming(false); const v = e.target.value; if (v !== s.name) act.change((d) => patchSection(d, s.key, { name: v })); }} />
          ) : (
            <p className="whitespace-pre-wrap break-words text-[#3b3415]">{s.name || <span className="opacity-60">Double-click to write a note</span>}</p>
          )}
        </div>
      </>
    );
  }
  const count = doc.nodes.filter((n) => n.section === s.key).length;
  return (
    <>
      {edit && !s.collapsed && <NodeResizer isVisible={selected} minWidth={200} minHeight={120} color="var(--color-primary)" handleClassName="!size-2 !rounded-sm" />}
      <div className={cn("size-full rounded-2xl border-2 transition-opacity", selected && "ring-2 ring-primary/40", spot && "opacity-40")}
        style={{ borderColor: `color-mix(in srgb, ${color} 45%, transparent)`, background: `color-mix(in srgb, ${color} 6%, transparent)` }}>
        <div className="org-section-head flex cursor-move items-center gap-2 px-3" style={{ height: SECTION_HEAD }} onDoubleClick={() => edit && setRenaming(true)}>
          <button type="button" className="nodrag grid size-6 place-items-center rounded text-fg-muted hover:bg-surface-2" aria-label={s.collapsed ? "Expand section" : "Collapse section"}
            title={s.collapsed ? "Show the boxes in this section" : "Collapse the section"} onClick={() => act.toggleSection(s.key)}>
            {s.collapsed ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
          </button>
          <span className="rounded-md px-2 py-0.5 text-small font-semibold text-white" style={{ background: color }}>
            {renaming ? (
              <InlineText value={s.name} className="text-small text-fg" onDone={(v) => { setRenaming(false); if (v !== s.name) act.change((d) => patchSection(d, s.key, { name: v })); }} />
            ) : (s.name || "Section")}
          </span>
          <span className="text-[11px] text-fg-muted">{count} box{count === 1 ? "" : "es"}</span>
          {s.description && !s.collapsed && <span className="truncate text-[11px] text-fg-subtle" title={s.description}>· {s.description}</span>}
        </div>
      </div>
    </>
  );
}

export const nodeTypes = { root: RootNode, box: BoxNode, section: SectionNode };
