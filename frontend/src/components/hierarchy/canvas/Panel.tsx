"use client";

import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceAround, AlignStartHorizontal, AlignStartVertical, AlignVerticalSpaceAround,
  AlertTriangle, ArrowLeftRight, Copy, Frame, Plus, Trash2, Unlink, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Combobox, Input, Select, Textarea } from "@/components/ui/form";
import { cn } from "@/lib/cn";
import type { MasterTeam, TreePerson } from "../TreeEditor";
import { treeEdgeId } from "./ctx";
import {
  above, below, canReparent, type Arrow, type Anchor, type ConnType, type Doc, type EdgeStyle, type Issue, KIND_LABEL, KIND_ORDER, LINK_DEFAULT, LINK_HINT, LINK_LABEL,
  type LinkKind, linkStyle, PALETTE, patchBox, patchLink, patchSection, title, treeStyle, type Direction,
} from "./model";

export type Align = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
export type PanelApi = {
  change: (fn: (d: Doc) => Doc, merge?: string) => void;
  setEdgeStyle: (edgeId: string, p: Partial<EdgeStyle>, merge?: string) => void;
  remove: (keys: string[]) => void;
  removeEdge: (id: string) => void;
  reparent: (child: string, parent: string | null) => void;
  addLink: (source: string, target: string, kind: LinkKind) => void;
  align: (a: Align) => void;
  distribute: (axis: "h" | "v") => void;
  sectionFromSelection: () => void;
  duplicate: () => void;
  focus: (key: string) => void;
  selectEdge: (id: string) => void;
};

const LINK_KINDS = Object.keys(LINK_LABEL) as LinkKind[];
const Label = ({ children }: { children: React.ReactNode }) => <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">{children}</p>;
const Field = ({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) => <div className={cn("space-y-1", className)}><Label>{label}</Label>{children}</div>;
const small = "h-8 text-small";
/** Settings most people never need, folded away so the panel stays short. */
function More({ label = "More options", children }: { label?: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-md border border-line">
      <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-2 text-small font-medium text-fg-muted hover:text-fg">
        {label}<span className="text-[11px] transition-transform group-open:rotate-90" aria-hidden="true">›</span>
      </summary>
      <div className="space-y-4 border-t border-line p-2.5">{children}</div>
    </details>
  );
}

function Swatches({ value, onChange, auto = "Auto" }: { value: string | null | undefined; onChange: (c: string | null) => void; auto?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {PALETTE.map((p) => (
        <button key={p} type="button" aria-label={`Colour ${p}`} title={p} onClick={() => onChange(p)}
          className={cn("size-5 rounded-full border border-black/10", value === p && "ring-2 ring-primary ring-offset-1")} style={{ background: p }} />
      ))}
      <button type="button" onClick={() => onChange(null)} className={cn("h-5 rounded-full border border-line px-2 text-[10px] font-semibold", !value && "ring-2 ring-primary")}>{auto}</button>
    </div>
  );
}

/** Line type, arrows, colour, width, dash, label position and which side it attaches to. */
function StyleFields({ st, set, defaults }: { st: EdgeStyle; set: (p: Partial<EdgeStyle>, merge?: string) => void; defaults: EdgeStyle }) {
  const seg = (opts: [string, string][], v: string, on: (v: string) => void) => (
    <div className="flex rounded-md border border-line p-0.5">
      {opts.map(([k, l]) => <button key={k} type="button" onClick={() => on(k)} className={cn("flex-1 rounded px-1.5 py-1 text-[11px] font-medium", v === k ? "bg-primary text-white" : "text-fg-muted hover:bg-surface-2")}>{l}</button>)}
    </div>
  );
  return (
    <div className="space-y-3">
      <Field label="Line">{seg([["straight", "Straight"], ["elbow", "Elbow"], ["curved", "Curved"]], st.type ?? "elbow", (v) => set({ type: v as ConnType, waypoints: undefined }))}</Field>
      <Field label="Arrows">{seg([["none", "None"], ["start", "Start"], ["end", "End"], ["both", "Both"]], st.arrow ?? "none", (v) => set({ arrow: v as Arrow }))}</Field>
      <Field label="Colour"><Swatches value={st.color === defaults.color ? null : st.color} onChange={(c) => set({ color: c ?? defaults.color })} auto="Default" /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Width">
          <input type="range" min={1} max={5} step={0.5} value={st.width ?? 1.5} aria-label="Line width" onChange={(e) => set({ width: Number(e.target.value) }, "width")} className="w-full accent-[var(--color-primary)]" />
        </Field>
        <Field label="Style">{seg([["solid", "Solid"], ["dash", "Dashed"]], st.dash ? "dash" : "solid", (v) => set({ dash: v === "dash" }))}</Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(["sourceAnchor", "targetAnchor"] as const).map((k) => (
          <Field key={k} label={k === "sourceAnchor" ? "Leaves from" : "Arrives at"}>
            <Select className={small} value={st[k] ?? "auto"} onValueChange={(v) => set({ [k]: v as Anchor, waypoints: undefined })} aria-label={k === "sourceAnchor" ? "Leaves from side" : "Arrives at side"}
              options={["auto", "top", "right", "bottom", "left"].map((v) => ({ value: v, label: v === "auto" ? "Auto" : v[0].toUpperCase() + v.slice(1) }))} />
          </Field>
        ))}
      </div>
      <Field label="Label position">
        <input type="range" min={0.1} max={0.9} step={0.05} value={st.labelPos ?? 0.5} aria-label="Label position along the line" onChange={(e) => set({ labelPos: Number(e.target.value) }, "labelPos")} className="w-full accent-[var(--color-primary)]" />
      </Field>
      {!!st.waypoints?.length && <Button size="sm" variant="secondary" onClick={() => set({ waypoints: undefined })}>Remove {st.waypoints.length} bend{st.waypoints.length === 1 ? "" : "s"}</Button>}
    </div>
  );
}

export default function Panel({ doc, edit, sel, edge, people, teams, names, issues, api, onClose, top = 64 }: {
  doc: Doc; edit: boolean; sel: string[]; edge: string | null; people: TreePerson[]; teams: MasterTeam[]; names: Map<string, string>; issues: Issue[]; api: PanelApi; onClose: () => void; top?: number;
}) {
  const boxes = sel.filter((k) => doc.nodes.some((n) => n.key === k));
  const secs = sel.filter((k) => doc.sections.some((s) => s.key === k));
  let body: React.ReactNode;
  if (edge) body = <EdgePanel doc={doc} id={edge} edit={edit} api={api} names={names} />;
  else if (boxes.length > 1 || (boxes.length && secs.length)) body = <MultiPanel doc={doc} keys={boxes} edit={edit} api={api} />;
  else if (boxes.length === 1) body = <BoxPanel doc={doc} k={boxes[0]} edit={edit} api={api} people={people} teams={teams} names={names} />;
  else if (secs.length === 1) body = <SectionPanel doc={doc} k={secs[0]} edit={edit} api={api} />;
  else body = <CanvasPanel doc={doc} edit={edit} api={api} issues={issues} />;
  return (
    <aside aria-label="Properties" style={{ top: top + 4 }} className="absolute bottom-3 right-3 z-10 flex w-[min(300px,calc(100%-24px))] flex-col overflow-hidden rounded-xl border border-line bg-elevated shadow-lg">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <p className="text-small font-semibold">{edge ? "Connector" : boxes.length > 1 ? `${boxes.length} boxes` : boxes.length ? "Box" : secs.length ? "Section" : "Canvas"}</p>
        <button type="button" onClick={onClose} aria-label="Hide the properties panel" className="rounded p-1 text-fg-muted hover:bg-surface-2"><X className="size-4" /></button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-3">{body}</div>
    </aside>
  );
}

function BoxPanel({ doc, k, edit, api, people, teams, names }: { doc: Doc; k: string; edit: boolean; api: PanelApi; people: TreePerson[]; teams: MasterTeam[]; names: Map<string, string> }) {
  const b = doc.nodes.find((n) => n.key === k)!;
  const [linkKind, setLinkKind] = useState<LinkKind>(b.user_id ? "membership" : "collaboration");
  const [linkTo, setLinkTo] = useState("");
  const set = (p: Parameters<typeof patchBox>[2], merge?: string) => api.change((d) => patchBox(d, k, p), merge ? `${merge}:${k}` : undefined);
  const placed = new Set(doc.nodes.filter((n) => n.user_id && n.key !== k).map((n) => n.user_id));
  const parents = [{ value: "__root", label: "The project (top level)" }, ...doc.nodes.filter((n) => canReparent(doc, k, n.key) && n.key !== k).map((n) => ({ value: n.key, label: title(n, names) }))];
  const crumbs = above(doc, k).reverse();
  const under = below(doc, k).size;
  const rels = doc.links.filter((l) => l.source === k || l.target === k);
  const targets = doc.nodes.filter((n) => n.key !== k && (linkKind !== "membership" || !n.user_id)).map((n) => ({ value: n.key, label: title(n, names) }));
  const ro = !edit;
  return (
    <>
      <nav aria-label="Where it sits" className="flex flex-wrap items-center gap-1 text-[11px] text-fg-muted">
        <span>Project</span>
        {crumbs.map((c) => <span key={c} className="contents"><span aria-hidden="true">›</span><button type="button" className="hover:text-primary hover:underline" onClick={() => api.focus(c)}>{title(doc.nodes.find((n) => n.key === c)!, names)}</button></span>)}
      </nav>
      {b.kind === "person" || b.user_id ? (
        <Field label="Person">
          <Combobox className={small} value={b.user_id ?? ""} disabled={ro} placeholder="Pick a person" searchPlaceholder="Search people…"
            onValueChange={(v) => set({ user_id: v || null, user_name: people.find((p) => p.id === v)?.name ?? null, user_status: "ACTIVE", kind: v ? "person" : b.kind })}
            options={people.map((p) => ({ value: p.id, label: p.designation ? `${p.name} · ${p.designation}` : p.name, disabled: placed.has(p.id) }))} />
          <p className="text-[11px] text-fg-subtle">One person, one box. To put someone in a second team, link them as a member.</p>
        </Field>
      ) : null}
      <Field label={b.user_id ? "Role on the project" : "Name"}>
        <Input className={small} value={b.label} disabled={ro} placeholder={b.user_id ? "e.g. Team lead" : "e.g. Finance"} onChange={(e) => set({ label: e.target.value }, "label")} />
      </Field>
      <Field label="Type">
        <Select className={small} value={b.kind} disabled={ro} aria-label="Box type" onValueChange={(v) => set({ kind: v as typeof b.kind })} options={KIND_ORDER.map((x) => ({ value: x, label: KIND_LABEL[x] }))} />
      </Field>
      <Field label="Reports to (hierarchy)">
        <Select className={small} value={b.parent ?? "__root"} disabled={ro} aria-label="Reports to" onValueChange={(v) => api.reparent(k, v === "__root" ? null : v)} options={parents} />
        <p className="text-[11px] text-fg-subtle">Late work escalates up this line. Dragging a box around the canvas does not change it.</p>
      </Field>
      <Field label={`Relationships (${rels.length})`}>
        <ul className="space-y-1">
          {rels.map((l) => {
            const other = doc.nodes.find((n) => n.key === (l.source === k ? l.target : l.source));
            return (
              <li key={l.key} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[12px]">
                <span className="size-2 shrink-0 rounded-full" style={{ background: linkStyle(l).color }} />
                <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => api.selectEdge(`l:${l.key}`)}>
                  {l.source === k ? `${l.label || LINK_LABEL[l.kind]} → ${other ? title(other, names) : "?"}` : `${other ? title(other, names) : "?"} → ${l.label || LINK_LABEL[l.kind]}`}
                </button>
                {edit && <button type="button" aria-label="Remove relationship" className="text-fg-subtle hover:text-danger" onClick={() => api.removeEdge(`l:${l.key}`)}><X className="size-3.5" /></button>}
              </li>
            );
          })}
        </ul>
        {edit && (
          <div className="mt-2 space-y-1.5 rounded-md bg-surface-2 p-2">
            <Select className={small} value={linkKind} aria-label="Relationship type" onValueChange={(v) => { setLinkKind(v as LinkKind); setLinkTo(""); }}
              options={LINK_KINDS.filter((x) => x !== "membership" || b.user_id).map((x) => ({ value: x, label: LINK_LABEL[x] }))} />
            <Combobox className={small} value={linkTo} onValueChange={setLinkTo} options={targets} placeholder="Pick a box" searchPlaceholder="Search boxes…" />
            <Button size="sm" disabled={!linkTo} onClick={() => { api.addLink(k, linkTo, linkKind); setLinkTo(""); }}><Plus className="size-3.5" />Add relationship</Button>
          </div>
        )}
      </Field>
      <p className="text-[11px] text-fg-muted">{under} box{under === 1 ? "" : "es"} under it.</p>
      <More>
      <Field label="Subtitle"><Input className={small} value={b.subtitle} disabled={ro} placeholder="A short line under the name" onChange={(e) => set({ subtitle: e.target.value }, "subtitle")} /></Field>
      <Field label="Description"><Textarea rows={2} value={b.description} disabled={ro} onChange={(e) => set({ description: e.target.value }, "desc")} /></Field>
      <Field label="Colour"><Swatches value={b.color} onChange={(c) => edit && set({ color: c })} auto="Branch" /></Field>
      {!b.user_id && (
        <Field label="Team from the Hierarchy master">
          <Select className={small} value={b.team ?? "__none"} disabled={ro} aria-label="Master team" onValueChange={(v) => set({ team: v === "__none" ? null : v })}
            options={[{ value: "__none", label: "None" }, ...teams.map((t) => ({ value: t.id, label: t.customer ? `${t.name} · ${t.customer}` : t.name }))]} />
        </Field>
      )}
      <Field label="Details">
        <div className="space-y-1.5">
          {b.meta.map((m, i) => (
            <div key={i} className="flex gap-1">
              <Input className={cn(small, "w-24")} value={m.k} disabled={ro} placeholder="Field" aria-label="Field name" onChange={(e) => set({ meta: b.meta.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)) }, `mk${i}`)} />
              <Input className={small} value={m.v} disabled={ro} placeholder="Value" aria-label="Field value" onChange={(e) => set({ meta: b.meta.map((x, j) => (j === i ? { ...x, v: e.target.value } : x)) }, `mv${i}`)} />
              {edit && <button type="button" aria-label="Remove field" className="px-1 text-fg-subtle hover:text-danger" onClick={() => set({ meta: b.meta.filter((_, j) => j !== i) })}><X className="size-3.5" /></button>}
            </div>
          ))}
          {edit && <Button size="sm" variant="ghost" onClick={() => set({ meta: [...b.meta, { k: "", v: "" }] })}><Plus className="size-3.5" />Add a field</Button>}
        </div>
      </Field>
      {edit && b.parent !== null && <Button size="sm" variant="secondary" onClick={() => api.selectEdge(treeEdgeId(k))}>Style the line from its parent</Button>}
      </More>
      {edit && <Button size="sm" variant="danger" onClick={() => api.remove([k])}><Trash2 className="size-3.5" />Delete box</Button>}
    </>
  );
}

function EdgePanel({ doc, id, edit, api, names }: { doc: Doc; id: string; edit: boolean; api: PanelApi; names: Map<string, string> }) {
  const tree = id.startsWith("t:");
  const key = id.slice(2);
  if (tree) {
    const b = doc.nodes.find((n) => n.key === key);
    if (!b) return null;
    const p = b.parent ? doc.nodes.find((n) => n.key === b.parent) : null;
    const st = treeStyle(b, doc.settings);
    return (
      <>
        <p className="text-small"><span className="font-semibold">Hierarchy</span>: {title(b, names)} reports to {p ? title(p, names) : "the project"}.</p>
        <p className="text-[11px] text-fg-muted">This line is the hierarchy: escalation, access and management follow it. Change who it reports to from the box, or drag this line&apos;s top end onto another box.</p>
        {edit && <>
          <Field label="Label"><Input className={small} value={st.label ?? ""} placeholder="Optional" onChange={(e) => api.setEdgeStyle(id, { label: e.target.value || undefined }, "label")} /></Field>
          <More label="Line style"><StyleFields st={st} defaults={{ ...doc.settings.hierarchyEdge }} set={(p, m) => api.setEdgeStyle(id, p, m)} /></More>
          <Button size="sm" variant="ghost" onClick={() => api.change((d) => patchBox(d, key, { edge: null }))}>Use the canvas default style</Button>
          {b.parent && <Button size="sm" variant="secondary" onClick={() => api.removeEdge(id)}><Unlink className="size-3.5" />Detach: move to the top level</Button>}
        </>}
      </>
    );
  }
  const l = doc.links.find((x) => x.key === key);
  if (!l) return null;
  const s = doc.nodes.find((n) => n.key === l.source), t = doc.nodes.find((n) => n.key === l.target);
  const st = linkStyle(l);
  const set = (p: Parameters<typeof patchLink>[2], merge?: string) => api.change((d) => patchLink(d, key, p), merge ? `${merge}:${key}` : undefined);
  return (
    <>
      <p className="text-small">{s ? title(s, names) : "?"} <span className="text-fg-muted">→</span> {t ? title(t, names) : "?"}</p>
      <Field label="Relationship">
        <Select className={small} value={l.kind} disabled={!edit} aria-label="Relationship type"
          onValueChange={(v) => { if (v === "membership" && (!s?.user_id || t?.user_id)) return; set({ kind: v as LinkKind, label: l.label === LINK_LABEL[l.kind] ? LINK_LABEL[v as LinkKind] : l.label, style: null }); }}
          options={LINK_KINDS.map((x) => ({ value: x, label: LINK_LABEL[x], disabled: x === "membership" && (!s?.user_id || !!t?.user_id) }))} />
        <p className="text-[11px] text-fg-subtle">{LINK_HINT[l.kind]}</p>
      </Field>
      <Field label="Label"><Input className={small} value={l.label} disabled={!edit} onChange={(e) => set({ label: e.target.value }, "label")} /></Field>
      <Field label="Notes"><Textarea rows={2} value={l.notes} disabled={!edit} onChange={(e) => set({ notes: e.target.value }, "notes")} /></Field>
      {edit && <>
        <More label="Line style"><StyleFields st={st} defaults={LINK_DEFAULT[l.kind]} set={(p, m) => api.setEdgeStyle(id, p, m)} /></More>
        <div className="flex flex-wrap gap-2">
          {l.kind !== "membership" && <Button size="sm" variant="secondary" onClick={() => set({ source: l.target, target: l.source })}><ArrowLeftRight className="size-3.5" />Swap direction</Button>}
          <Button size="sm" variant="ghost" onClick={() => set({ style: null })}>Reset style</Button>
          <Button size="sm" variant="danger" onClick={() => api.removeEdge(id)}><Trash2 className="size-3.5" />Delete connector</Button>
        </div>
        <p className="text-[11px] text-fg-subtle">Deleting a connector never deletes the boxes. Drag a bend handle on the selected line to route it by hand.</p>
      </>}
    </>
  );
}

function SectionPanel({ doc, k, edit, api }: { doc: Doc; k: string; edit: boolean; api: PanelApi }) {
  const s = doc.sections.find((x) => x.key === k)!;
  const set = (p: Parameters<typeof patchSection>[2], merge?: string) => api.change((d) => patchSection(d, k, p), merge ? `${merge}:${k}` : undefined);
  const inS = doc.nodes.filter((n) => n.section === k).length;
  return (
    <>
      <Field label={s.kind === "note" ? "Note" : "Name"}>
        {s.kind === "note" ? <Textarea rows={4} value={s.name} disabled={!edit} onChange={(e) => set({ name: e.target.value }, "name")} />
          : <Input className={small} value={s.name} disabled={!edit} onChange={(e) => set({ name: e.target.value }, "name")} />}
      </Field>
      {s.kind === "section" && <Field label="Description"><Textarea rows={2} value={s.description} disabled={!edit} onChange={(e) => set({ description: e.target.value }, "desc")} /></Field>}
      <Field label="Colour"><Swatches value={s.color} onChange={(c) => edit && set({ color: c })} auto="Grey" /></Field>
      {s.kind === "section" && <p className="text-[11px] text-fg-muted">{inS} box{inS === 1 ? "" : "es"} in it. Moving the section moves them; drag a box in or out to change that. A section is only visual: it never changes the hierarchy.</p>}
      {edit && <div className="flex flex-wrap gap-2">
        {s.kind === "section" && <Button size="sm" variant="secondary" onClick={() => set({ collapsed: !s.collapsed })}>{s.collapsed ? "Expand" : "Collapse"}</Button>}
        <Button size="sm" variant="danger" onClick={() => api.remove([k])}><Trash2 className="size-3.5" />Delete {s.kind}{s.kind === "section" ? " (keep the boxes)" : ""}</Button>
      </div>}
    </>
  );
}

function MultiPanel({ doc, keys, edit, api }: { doc: Doc; keys: string[]; edit: boolean; api: PanelApi }) {
  if (!edit) return <p className="text-small text-fg-muted">{keys.length} boxes selected.</p>;
  const btn = (label: string, Icon: typeof Copy, on: () => void) => (
    <button type="button" title={label} aria-label={label} onClick={on} className="grid size-8 place-items-center rounded-md border border-line text-fg-muted hover:bg-surface-2 hover:text-fg"><Icon className="size-4" /></button>
  );
  const parents = [{ value: "__keep", label: "Keep where they are" }, { value: "__root", label: "The project (top level)" },
    ...doc.nodes.filter((n) => !keys.includes(n.key) && keys.every((k) => canReparent(doc, k, n.key))).map((n) => ({ value: n.key, label: title(n) }))];
  return (
    <>
      <Field label="Align">
        <div className="flex flex-wrap gap-1">
          {btn("Align left", AlignStartVertical, () => api.align("left"))}{btn("Align centres", AlignCenterVertical, () => api.align("hcenter"))}{btn("Align right", AlignEndVertical, () => api.align("right"))}
          {btn("Align top", AlignStartHorizontal, () => api.align("top"))}{btn("Align middles", AlignCenterHorizontal, () => api.align("vcenter"))}{btn("Align bottom", AlignEndHorizontal, () => api.align("bottom"))}
        </div>
      </Field>
      <Field label="Distribute">
        <div className="flex gap-1">{btn("Space evenly across", AlignHorizontalSpaceAround, () => api.distribute("h"))}{btn("Space evenly down", AlignVerticalSpaceAround, () => api.distribute("v"))}</div>
      </Field>
      <Field label="Colour"><Swatches value={null} onChange={(c) => api.change((d) => ({ ...d, nodes: d.nodes.map((n) => (keys.includes(n.key) ? { ...n, color: c } : n)) }))} auto="Branch" /></Field>
      <Field label="Make them all report to">
        <Select className={small} value="__keep" aria-label="Make them all report to" options={parents}
          onValueChange={(v) => { if (v !== "__keep") keys.forEach((k) => api.reparent(k, v === "__root" ? null : v)); }} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={api.sectionFromSelection}><Frame className="size-3.5" />Put in a section</Button>
        <Button size="sm" variant="secondary" onClick={api.duplicate}><Copy className="size-3.5" />Duplicate</Button>
        <Button size="sm" variant="danger" onClick={() => api.remove(keys)}><Trash2 className="size-3.5" />Delete</Button>
      </div>
    </>
  );
}

function CanvasPanel({ doc, edit, api, issues }: { doc: Doc; edit: boolean; api: PanelApi; issues: Issue[] }) {
  const s = doc.settings;
  const setS = (p: Partial<typeof s>, merge?: string) => api.change((d) => ({ ...d, settings: { ...d.settings, ...p } }), merge);
  return (
    <>
      {issues.length > 0 && (
        <div className="space-y-1 rounded-md border border-warning-line bg-warning-soft p-2">
          {issues.slice(0, 8).map((i, n) => (
            <button key={n} type="button" onClick={() => i.key && api.focus(i.key)} className="flex w-full items-start gap-1.5 text-left text-[12px]">
              <AlertTriangle className={cn("mt-0.5 size-3.5 shrink-0", i.level === "error" ? "text-danger" : "text-warning")} />{i.text}
            </button>
          ))}
        </div>
      )}
      {edit && (
        <div className="space-y-2 rounded-lg bg-brand-soft/60 p-3 text-[12px] text-fg">
          <p className="text-small font-semibold">How to build the hierarchy</p>
          <ol className="list-decimal space-y-1 pl-4">
            <li>Click the project card, then <b>Add department</b>. Type its name and press Enter.</li>
            <li>Click a box, then <b>Add sub-team</b> or <b>Add people</b>. Pick several people at once.</li>
            <li>Someone who works in two teams: click their box, then <b>Also in team</b>.</li>
            <li>To move a box under another one, change <b>Reports to</b> on the right.</li>
          </ol>
          <p className="text-fg-muted">Boxes arrange themselves and every change saves by itself. Ctrl+Z undoes.</p>
        </div>
      )}
      <Field label="What the lines mean">
        <ul className="space-y-1.5">
          <li className="flex items-center gap-2 text-[12px]"><svg width="28" height="8" aria-hidden="true"><line x1="0" y1="4" x2="28" y2="4" stroke={s.hierarchyEdge.color} strokeWidth="2" /></svg><span><b>Hierarchy</b> · who reports to whom</span></li>
          {LINK_KINDS.map((k) => (
            <li key={k} className="flex items-center gap-2 text-[12px]" title={LINK_HINT[k]}>
              <svg width="28" height="8" aria-hidden="true"><line x1="0" y1="4" x2="28" y2="4" stroke={LINK_DEFAULT[k].color} strokeWidth="2" strokeDasharray={LINK_DEFAULT[k].dash ? "4 3" : undefined} /></svg>{LINK_LABEL[k]}
            </li>
          ))}
        </ul>
      </Field>
      {edit && <>
        <Field label="Tree direction">
          <Select className={small} value={s.direction} aria-label="Tree direction" onValueChange={(v) => setS({ direction: v as Direction })}
            options={[["DOWN", "Top to bottom"], ["UP", "Bottom to top"], ["RIGHT", "Left to right"], ["LEFT", "Right to left"], ["RADIAL", "Radial"]].map(([value, label]) => ({ value, label }))} />
        </Field>
        <More label="Style of the hierarchy lines">
          <StyleFields st={s.hierarchyEdge} defaults={{ color: "#7b8597" }} set={(p, m) => setS({ hierarchyEdge: { ...s.hierarchyEdge, ...p } }, m)} />
        </More>
      </>}
      <p className="text-[11px] text-fg-muted">{doc.nodes.length} boxes · {doc.links.length} relationships · {doc.sections.filter((x) => x.kind === "section").length} sections</p>
    </>
  );
}
