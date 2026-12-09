/**
 * Automatic layout. Only positions change: the tree (who is under whom), links and sections keep their meaning. ELK is loaded on first use, so the
 * canvas opens without it. "Tidy up" lays out one branch and keeps its top box where it is.
 */
import { below, type Box, type Direction, type Doc, ROOT, ROOT_H, ROOT_W, SECTION_HEAD } from "./model";

type Elk = { layout: (g: unknown) => Promise<{ children?: { id: string; x?: number; y?: number }[] }> };
let elkP: Promise<Elk> | null = null;
const elk = () => (elkP ??= import("elkjs/lib/elk.bundled.js").then((m) => new (m.default as unknown as new () => Elk)()));

const ELK_DIR: Record<Exclude<Direction, "RADIAL">, string> = { DOWN: "DOWN", UP: "UP", RIGHT: "RIGHT", LEFT: "LEFT" };

/** Lays out the tree under `top` (ROOT = the whole canvas). Returns new positions by key; the root's under ROOT. */
async function positions(d: Doc, top: string, dir: Direction): Promise<Map<string, { x: number; y: number }>> {
  const keys = top === ROOT ? d.nodes.map((n) => n.key) : [top, ...below(d, top)];
  const set = new Set(keys);
  const size = (k: string) => (k === ROOT ? { width: ROOT_W, height: ROOT_H } : { width: d.nodes.find((n) => n.key === k)!.w, height: d.nodes.find((n) => n.key === k)!.h });
  const ids = top === ROOT ? [ROOT, ...keys] : keys;
  const edges = d.nodes.filter((n) => set.has(n.key) && (n.parent ? set.has(n.parent) : top === ROOT)).map((n) => ({ id: `e-${n.key}`, sources: [n.parent ?? ROOT], targets: [n.key] }));
  // siblings keep their current order
  const order = (a: string, b: string) => {
    const A = a === ROOT ? null : d.nodes.find((n) => n.key === a)!, B = b === ROOT ? null : d.nodes.find((n) => n.key === b)!;
    if (!A || !B) return 0;
    return dir === "RIGHT" || dir === "LEFT" ? A.y - B.y : A.x - B.x;
  };
  const options: Record<string, string> = dir === "RADIAL"
    ? { "elk.algorithm": "radial", "elk.spacing.nodeNode": "60", "elk.radial.compactor": "WEDGE_COMPACTION" }
    : {
      "elk.algorithm": "layered", "elk.direction": ELK_DIR[dir], "elk.spacing.nodeNode": "32", "elk.layered.spacing.nodeNodeBetweenLayers": "84",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF", "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES", "elk.layered.crossingMinimization.forceNodeModelOrder": "true", "elk.separateConnectedComponents": "false",
    };
  const g = { id: "g", layoutOptions: options, children: [...ids].sort(order).map((id, i) => ({ id, ...size(id), layoutOptions: { "elk.priority": String(ids.length - i) } })), edges };
  const out = await (await elk()).layout(g);
  const res = new Map<string, { x: number; y: number }>();
  for (const c of out.children ?? []) res.set(c.id, { x: c.x ?? 0, y: c.y ?? 0 });
  return res;
}

/** The whole canvas laid out in one direction. Sections are fitted around the boxes in them afterwards. */
export async function autoLayout(d: Doc, dir: Direction): Promise<Doc> {
  const pos = await positions(d, ROOT, dir);
  const r = pos.get(ROOT) ?? { x: 0, y: 0 };
  const dx = d.root.x - r.x, dy = d.root.y - r.y; // the project card stays where it is
  const nodes = d.nodes.map((n) => { const p = pos.get(n.key); return p ? { ...n, x: Math.round(p.x + dx), y: Math.round(p.y + dy) } : n; });
  return fitSections({ ...d, nodes, settings: { ...d.settings, direction: dir }, links: d.links.map((l) => (l.style?.waypoints ? { ...l, style: { ...l.style, waypoints: undefined } } : l)) });
}

/** One branch laid out again; its top box does not move. */
export async function tidyUp(d: Doc, top: string): Promise<Doc> {
  const pos = await positions(d, top, d.settings.direction === "RADIAL" ? "DOWN" : d.settings.direction);
  const t = d.nodes.find((n) => n.key === top)!, p = pos.get(top)!;
  const dx = t.x - p.x, dy = t.y - p.y;
  return fitSections({ ...d, nodes: d.nodes.map((n) => { const q = n.key !== top && pos.get(n.key); return q ? { ...n, x: Math.round(q.x + dx), y: Math.round(q.y + dy) } : n; }) });
}

/** Grows (never shrinks) each section so all its boxes are inside. */
export function fitSections(d: Doc): Doc {
  return {
    ...d,
    sections: d.sections.map((s) => {
      const inS: Box[] = d.nodes.filter((n) => n.section === s.key);
      if (!inS.length || s.kind !== "section") return s;
      const x0 = Math.min(...inS.map((n) => n.x)) - 24, y0 = Math.min(...inS.map((n) => n.y)) - SECTION_HEAD - 16;
      const x1 = Math.max(...inS.map((n) => n.x + n.w)) + 24, y1 = Math.max(...inS.map((n) => n.y + n.h)) + 24;
      return { ...s, x: x0, y: y0, w: Math.max(s.w, x1 - x0), h: Math.max(s.h, y1 - y0) };
    }),
  };
}
