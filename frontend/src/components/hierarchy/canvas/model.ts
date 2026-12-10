/**
 * The hierarchy canvas as plain data, independent of how it is drawn. The tree (parent) is the hierarchy that escalation, access and management
 * follow; links are every other relationship (membership, dotted-line reporting, collaboration ...); sections and notes are visual only. Moving a box
 * changes x/y and nothing else: changing who a box reports to is always an explicit reparent.
 */

export type NodeKind = "department" | "team" | "subteam" | "person" | "role" | "group";
export type LinkKind = "reporting" | "membership" | "collaboration" | "support" | "assigned" | "custom";
export type ConnType = "straight" | "elbow" | "curved";
export type Arrow = "none" | "end" | "start" | "both";
export type Anchor = "auto" | "top" | "right" | "bottom" | "left";
export type Direction = "DOWN" | "UP" | "RIGHT" | "LEFT" | "RADIAL";
export type Pt = { x: number; y: number };
export type EdgeStyle = { type?: ConnType; arrow?: Arrow; color?: string; width?: number; dash?: boolean; label?: string; labelPos?: number; sourceAnchor?: Anchor; targetAnchor?: Anchor; waypoints?: Pt[] };

export type Box = {
  key: string; parent: string | null; kind: NodeKind; label: string; subtitle: string; description: string; meta: { k: string; v: string }[];
  user_id: string | null; user_name: string | null; user_status?: string | null; color: string | null; team: string | null;
  x: number; y: number; w: number; h: number; collapsed: boolean; section: string | null; edge: EdgeStyle | null;
};
export type Link = { key: string; source: string; target: string; kind: LinkKind; label: string; notes: string; style: EdgeStyle | null };
export type Section = { key: string; kind: "section" | "note"; name: string; description: string; color: string | null; x: number; y: number; w: number; h: number; collapsed: boolean };
/** autoArrange: the tree is laid out again after each box added, removed or moved in the hierarchy, so nobody has to place boxes by hand */
export type Settings = { direction: Direction; snap: boolean; minimap: boolean; hierarchyEdge: EdgeStyle; autoArrange: boolean };
export type Doc = { nodes: Box[]; links: Link[]; sections: Section[]; root: Pt; settings: Settings };

export const ROOT = "root";
export const ROOT_W = 280, ROOT_H = 84;
export const BOX_W = 240, BOX_H = 72;
export const SECTION_HEAD = 44;

/** A fresh UUID: the server keeps it as the row's id, so keys never change after saving. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the prefix is kept so call sites read clearly
export const newKey = (_p?: string): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 3) | 8).toString(16); });

/** Restrained palette: accents for cards, sections and connectors. */
export const PALETTE = ["#4f6bed", "#0f9488", "#7c5cc4", "#c48a1a", "#c2557a", "#2f8a57", "#64748b"];
export const LINE = "#7b8597";

export const KIND_LABEL: Record<NodeKind, string> = { department: "Department", team: "Team", subteam: "Sub-team", person: "Person", role: "Role", group: "Group" };
export const KIND_ORDER: NodeKind[] = ["department", "team", "subteam", "person", "role", "group"];

export const LINK_LABEL: Record<LinkKind, string> = {
  reporting: "Reports to", membership: "Member of", collaboration: "Works with", support: "Functional support", assigned: "Assigned to", custom: "Related to",
};
export const LINK_HINT: Record<LinkKind, string> = {
  reporting: "A dotted-line manager. The hierarchy (escalation, access) still follows the tree.",
  membership: "The person also works in this team. One person, one box: this is how they join a second team.",
  collaboration: "Two teams or people who work together across functions.",
  support: "A team that gives functional support to another.",
  assigned: "Someone assigned to a team or role for a piece of work.",
  custom: "Any other relationship. Name it with a label.",
};
/** What each kind of line means, so the style carries meaning: solid = formal, dashed = cross-functional, curved = indirect. */
export const LINK_DEFAULT: Record<LinkKind, EdgeStyle> = {
  reporting: { type: "elbow", arrow: "end", dash: false, color: "#4f6bed", width: 1.5 },
  membership: { type: "straight", arrow: "end", dash: true, color: "#0f9488", width: 1.5 },
  collaboration: { type: "curved", arrow: "both", dash: true, color: "#7c5cc4", width: 1.5 },
  support: { type: "curved", arrow: "end", dash: true, color: "#c48a1a", width: 1.5 },
  assigned: { type: "elbow", arrow: "end", dash: true, color: "#c2557a", width: 1.5 },
  custom: { type: "curved", arrow: "none", dash: false, color: "#64748b", width: 1.5 },
};
export const HIERARCHY_DEFAULT: EdgeStyle = { type: "elbow", arrow: "none", dash: false, color: LINE, width: 1.5 };
export const DEFAULT_SETTINGS: Settings = { direction: "DOWN", snap: false, minimap: true, hierarchyEdge: HIERARCHY_DEFAULT, autoArrange: true };

export const linkStyle = (l: Link): Required<Pick<EdgeStyle, "type" | "arrow" | "dash" | "color" | "width">> & EdgeStyle =>
  ({ ...LINK_DEFAULT[l.kind], labelPos: 0.5, ...(l.style ?? {}) }) as never;
export const treeStyle = (b: Box, s: Settings): Required<Pick<EdgeStyle, "type" | "arrow" | "dash" | "color" | "width">> & EdgeStyle =>
  ({ ...HIERARCHY_DEFAULT, labelPos: 0.5, ...s.hierarchyEdge, ...(b.edge ?? {}) }) as never;

// ------------------------------------------------------------------------------------------------ from and to the API
export type NodeOut = {
  id: string; parent_id: string | null; designation: string; color: string | null; hierarchy_team_id: string | null; user_id: string | null; user_name: string | null; user_status: string | null;
  kind: NodeKind; subtitle: string | null; description: string | null; meta: Record<string, string> | null; x: number | null; y: number | null; w: number | null; h: number | null;
  collapsed: boolean; section_id: string | null; edge: EdgeStyle | null;
};
export type CanvasOut = {
  can_edit: boolean; project: { id: string; code: string; name: string; kind?: string }; side?: "wfx" | "customer"; people?: { id: string; name: string; designation: string | null }[]; revision: number; updated_at: string | null;
  root: Pt | null; viewport: { x: number; y: number; zoom: number } | null; settings: Partial<Settings> | null;
  nodes: NodeOut[]; links: { id: string; source_id: string; target_id: string; kind: LinkKind; label: string | null; notes: string | null; style: EdgeStyle | null }[];
  sections: { id: string; kind: "section" | "note"; name: string; description: string | null; color: string | null; x: number; y: number; w: number; h: number; collapsed: boolean }[];
};

/** Returns the doc and whether some boxes had no position yet (they then need an automatic layout). */
export function fromApi(c: CanvasOut): { doc: Doc; unplaced: boolean } {
  let unplaced = false;
  const nodes: Box[] = c.nodes.map((n) => {
    if (n.x == null || n.y == null) unplaced = true;
    return {
      key: n.id, parent: n.parent_id, kind: n.kind, label: n.designation ?? "", subtitle: n.subtitle ?? "", description: n.description ?? "",
      meta: Object.entries(n.meta ?? {}).map(([k, v]) => ({ k, v: String(v) })), user_id: n.user_id, user_name: n.user_name, user_status: n.user_status, color: n.color,
      team: n.hierarchy_team_id, x: n.x ?? 0, y: n.y ?? 0, w: n.w ?? BOX_W, h: n.h ?? BOX_H, collapsed: !!n.collapsed, section: n.section_id, edge: n.edge,
    };
  });
  return {
    unplaced,
    doc: {
      nodes,
      links: c.links.map((l) => ({ key: l.id, source: l.source_id, target: l.target_id, kind: l.kind, label: l.label ?? "", notes: l.notes ?? "", style: l.style })),
      sections: c.sections.map((s) => ({ key: s.id, kind: s.kind, name: s.name, description: s.description ?? "", color: s.color, x: s.x, y: s.y, w: s.w, h: s.h, collapsed: !!s.collapsed })),
      root: c.root ?? { x: 0, y: 0 },
      settings: { ...DEFAULT_SETTINGS, ...(c.settings ?? {}), hierarchyEdge: { ...HIERARCHY_DEFAULT, ...(c.settings?.hierarchyEdge ?? {}) } },
    },
  };
}

const r1 = (v: number) => Math.round(v * 10) / 10;
export function toApi(d: Doc, revision: number, viewport: { x: number; y: number; zoom: number } | null, force = false) {
  // siblings keep the order they have on the canvas (left to right, or top to bottom when the tree runs sideways)
  const side = d.settings.direction === "RIGHT" || d.settings.direction === "LEFT";
  const nodes = [...d.nodes].sort((a, b) => (side ? a.y - b.y || a.x - b.x : a.x - b.x || a.y - b.y));
  return {
    revision, force, viewport, root: { x: r1(d.root.x), y: r1(d.root.y) }, settings: d.settings,
    nodes: nodes.map((n) => ({
      key: n.key, parent_key: n.parent, designation: n.label.trim(), user_id: n.user_id, color: n.color, hierarchy_team_id: n.team, kind: n.kind,
      subtitle: n.subtitle.trim() || null, description: n.description.trim() || null,
      meta: n.meta.filter((m) => m.k.trim()).length ? Object.fromEntries(n.meta.filter((m) => m.k.trim()).map((m) => [m.k.trim(), m.v])) : null,
      x: r1(n.x), y: r1(n.y), w: r1(n.w), h: r1(n.h), collapsed: n.collapsed, section_key: n.section, edge: n.edge && Object.keys(n.edge).length ? n.edge : null,
    })),
    links: d.links.map((l) => ({ key: l.key, source_key: l.source, target_key: l.target, kind: l.kind, label: l.label.trim() || null, notes: l.notes.trim() || null, style: l.style && Object.keys(l.style).length ? l.style : null })),
    sections: d.sections.map((s) => ({ key: s.key, kind: s.kind, name: s.name.trim(), description: s.description.trim() || null, color: s.color, x: r1(s.x), y: r1(s.y), w: r1(s.w), h: r1(s.h), collapsed: s.collapsed })),
  };
}

// ------------------------------------------------------------------------------------------------ reading the tree
export const byKey = (d: Doc) => new Map(d.nodes.map((n) => [n.key, n]));
export const kids = (d: Doc, key: string | null) => d.nodes.filter((n) => n.parent === (key === ROOT ? null : key));
export function below(d: Doc, key: string): Set<string> {
  const ch = new Map<string | null, string[]>();
  for (const n of d.nodes) ch.set(n.parent, [...(ch.get(n.parent) ?? []), n.key]);
  const out = new Set<string>();
  const stack = [...(ch.get(key) ?? [])];
  while (stack.length) { const k = stack.pop()!; if (!out.has(k)) { out.add(k); stack.push(...(ch.get(k) ?? [])); } }
  return out;
}
export function above(d: Doc, key: string): string[] {
  const m = byKey(d), out: string[] = [];
  let cur = m.get(key)?.parent ?? null;
  while (cur && !out.includes(cur)) { out.push(cur); cur = m.get(cur)?.parent ?? null; }
  return out;
}
/** A box may hang under another only if that is not itself or something below it. parent null = the project. */
export const canReparent = (d: Doc, child: string, parent: string | null) => parent === null || (parent !== child && !below(d, child).has(parent));
export const title = (b: Box, names?: Map<string, string>) => (b.user_id ? names?.get(b.user_id) ?? b.user_name ?? "Someone" : "") || b.label || "Untitled";
/** Boxes hidden because a box above them is collapsed, or their section is. */
export function hiddenSet(d: Doc): Set<string> {
  const out = new Set<string>();
  for (const n of d.nodes) if (n.collapsed) below(d, n.key).forEach((k) => out.add(k));
  const folded = new Set(d.sections.filter((s) => s.collapsed).map((s) => s.key));
  if (folded.size) for (const n of d.nodes) if (n.section && folded.has(n.section)) out.add(n.key);
  return out;
}
export const rectOf = (d: Doc, key: string) => {
  if (key === ROOT) return { x: d.root.x, y: d.root.y, w: ROOT_W, h: ROOT_H };
  const n = d.nodes.find((x) => x.key === key);
  return n ? { x: n.x, y: n.y, w: n.w, h: n.h } : null;
};
export function initials(s: string) { return s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?"; }

/** A branch's accent: its own colour, else the nearest colour above it, else one per top-level branch. */
export function accent(d: Doc, b: Box): string {
  const m = byKey(d);
  let cur: Box | undefined = b, top = b;
  while (cur) { if (cur.color) return cur.color; top = cur; cur = cur.parent ? m.get(cur.parent) : undefined; }
  const tops = d.nodes.filter((n) => n.parent === null);
  return PALETTE[Math.max(0, tops.indexOf(top)) % (PALETTE.length - 1)];
}

// ------------------------------------------------------------------------------------------------ changing it (each returns a new doc)
export function blank(kind: NodeKind, parent: string | null, at: Pt, extra: Partial<Box> = {}): Box {
  return { key: newKey(), parent, kind, label: "", subtitle: "", description: "", meta: [], user_id: null, user_name: null, color: null, team: null,
    x: at.x, y: at.y, w: BOX_W, h: BOX_H, collapsed: false, section: null, edge: null, ...extra };
}
export const patchBox = (d: Doc, key: string, p: Partial<Box>): Doc => ({ ...d, nodes: d.nodes.map((n) => (n.key === key ? { ...n, ...p } : n)) });
export const patchLink = (d: Doc, key: string, p: Partial<Link>): Doc => ({ ...d, links: d.links.map((l) => (l.key === key ? { ...l, ...p } : l)) });
export const patchSection = (d: Doc, key: string, p: Partial<Section>): Doc => ({ ...d, sections: d.sections.map((s) => (s.key === key ? { ...s, ...p } : s)) });
export function reparent(d: Doc, child: string, parent: string | null): Doc {
  if (!canReparent(d, child, parent)) throw new Error("A box cannot hang under itself or under a box below it.");
  return patchBox(d, child, { parent, edge: d.nodes.find((n) => n.key === child)?.edge ? { ...d.nodes.find((n) => n.key === child)!.edge!, waypoints: undefined } : null });
}
/** mode "branch": the box and everything under it go. mode "lift": only the box goes; the boxes under it move up to its parent. Links to removed boxes go too. */
export function removeBoxes(d: Doc, keys: string[], mode: "branch" | "lift"): Doc {
  const gone = new Set(keys);
  if (mode === "branch") keys.forEach((k) => below(d, k).forEach((x) => gone.add(x)));
  const m = byKey(d);
  const lift = (p: string | null): string | null => { let cur = p; while (cur && gone.has(cur)) cur = m.get(cur)?.parent ?? null; return cur; };
  return {
    ...d,
    nodes: d.nodes.filter((n) => !gone.has(n.key)).map((n) => (n.parent && gone.has(n.parent) ? { ...n, parent: lift(n.parent) } : n)),
    links: d.links.filter((l) => !gone.has(l.source) && !gone.has(l.target)),
  };
}
export function addLink(d: Doc, source: string, target: string, kind: LinkKind): { doc: Doc; key: string } | { error: string } {
  if (source === target) return { error: "A box cannot be connected to itself." };
  const m = byKey(d), s = m.get(source), t = m.get(target);
  if (!s || !t) return { error: "Connections join two boxes on the canvas." };
  if (kind === "membership" && (!s.user_id || t.user_id)) return { error: "A membership goes from a person to a team." };
  if (d.links.some((l) => l.source === source && l.target === target && l.kind === kind)) return { error: "That connection is already there." };
  const key = newKey("l");
  return { key, doc: { ...d, links: [...d.links, { key, source, target, kind, label: LINK_LABEL[kind], notes: "", style: null }] } };
}

export type Issue = { level: "error" | "warning"; text: string; key?: string };
/** What the server will refuse, found before saving, plus a few warnings worth showing. */
export function check(d: Doc): Issue[] {
  const out: Issue[] = [];
  const seen = new Map<string, number>();
  for (const n of d.nodes) {
    if (!n.label.trim() && !n.user_id) out.push({ level: "error", text: "A box has no name.", key: n.key });
    if (n.kind === "person" && !n.user_id) out.push({ level: "error", text: `"${n.label || "A person box"}" needs a person.`, key: n.key });
    if (n.user_id) seen.set(n.user_id, (seen.get(n.user_id) ?? 0) + 1);
    if (n.parent && !canReparent(d, n.key, n.parent)) out.push({ level: "error", text: `"${n.label}" would report to itself.`, key: n.key });
    if (n.user_status && n.user_status !== "ACTIVE") out.push({ level: "warning", text: `${n.user_name ?? "Someone"} is no longer active.`, key: n.key });
  }
  return out;
}
