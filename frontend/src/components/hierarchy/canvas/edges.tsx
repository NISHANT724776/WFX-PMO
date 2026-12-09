"use client";

import { EdgeLabelRenderer, type EdgeProps } from "@xyflow/react";
import { useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useCanvas } from "./ctx";
import { type EdgeStyle, linkStyle, patchBox, patchLink, type Pt, rectOf, treeStyle } from "./model";
import { type Geometry, geometry, placeLabel, type Rect } from "./routing";

/** Routing around boxes is the costly part: each connector's path is kept until its ends, its style or the boxes around it change. */
const cache = new Map<string, { key: string; obs: unknown; geo: Geometry }>();
function cachedGeometry(id: string, type: "straight" | "elbow" | "curved", a: Rect, b: Rect, sa: EdgeStyle["sourceAnchor"], ta: EdgeStyle["targetAnchor"],
  wps: Pt[] | undefined, obstacles: (Rect & { key: string })[] | null, source: string, target: string, vertical: boolean): Geometry {
  const key = [type, sa, ta, JSON.stringify(wps ?? []), a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h, vertical].join("|");
  const hit = cache.get(id);
  if (hit && hit.key === key && hit.obs === obstacles) return hit.geo;
  const geo = geometry(type, a, b, sa, ta, wps, obstacles ? obstacles.filter((o) => o.key !== source && o.key !== target) : null, vertical);
  cache.set(id, { key, obs: obstacles, geo });
  if (cache.size > 5000) cache.delete(cache.keys().next().value!);
  return geo;
}

export type ConnData = { rel: "tree" | "link"; key: string };

/** One connector: a hierarchy line (parent to child) or a relationship link. Drawn with its own routing, so it can go around boxes and through bends. */
export function ConnEdge({ id, source, target, selected, data }: EdgeProps & { data?: ConnData }) {
  const c = useCanvas();
  const { doc, edit, act, spot, path, dragging, vertical } = c;
  const rel = data?.rel ?? "tree";
  const box = rel === "tree" ? c.boxOf(data!.key) : undefined;
  const link = rel === "link" ? doc.links.find((l) => l.key === data!.key) : undefined;
  const st = rel === "tree" ? (box ? treeStyle(box, doc.settings) : null) : link ? linkStyle(link) : null;
  const a = rectOf(doc, source), b = rectOf(doc, target);
  const label = rel === "tree" ? st?.label ?? "" : link?.label ?? "";
  const obstacles = dragging ? null : c.obstacles;
  const type = st?.type ?? "elbow";
  const geo = st && a && b ? cachedGeometry(id, type, a, b, st.sourceAnchor, st.targetAnchor, st.waypoints, type === "elbow" ? obstacles : null, source, target, vertical) : null;
  const at = geo && label ? placeLabel(geo.samples, st?.labelPos ?? 0.5, label, (obstacles ?? []).filter((o) => o.key !== source && o.key !== target), []) : null;
  const [editing, setEditing] = useState(false);
  const drag = useRef<{ i: number } | null>(null);
  const [loose, setLoose] = useState<{ fixed: Pt; at: Pt } | null>(null);
  if (!st || !geo) return null;

  const onPath = path.has(id);
  const dim = spot && !spot.has(id);
  const color = selected ? "var(--color-primary)" : onPath ? "var(--color-warning)" : st.color;
  const width = (st.width ?? 1.5) + (selected || onPath ? 1 : 0);
  const mk = `mk-${id.replace(/[^a-zA-Z0-9-]/g, "")}`;
  const arrowEnd = st.arrow === "end" || st.arrow === "both", arrowStart = st.arrow === "start" || st.arrow === "both";
  const wps: Pt[] = st.waypoints ?? [];

  const setWps = (next: Pt[] | undefined, merge?: string) => act.setEdgeStyle(id, { waypoints: next && next.length ? next.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) : undefined }, merge);
  const startDrag = (i: number, list: Pt[]) => (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { i };
    const merge = `wp:${id}:${Date.now()}`;
    const move = (ev: PointerEvent) => { const p = act.toFlow({ x: ev.clientX, y: ev.clientY }); const n = [...list]; n[i] = p; list = n; setWps(n, merge); };
    const up = () => { drag.current = null; window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const chain = [geo.s, ...wps, geo.t];
  const startEnd = (end: "source" | "target") => (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    const fixed = end === "source" ? geo.t : geo.s;
    const move = (ev: PointerEvent) => setLoose({ fixed, at: act.toFlow({ x: ev.clientX, y: ev.clientY }) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); setLoose(null);
      const el = document.elementsFromPoint(ev.clientX, ev.clientY).map((x) => x.closest(".react-flow__node")).find(Boolean) as HTMLElement | undefined;
      const nid = el?.dataset.id;
      if (nid && nid !== (end === "source" ? source : target) && !el.classList.contains("org-section")) act.reconnect(id, end, nid);
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };

  return (
    <g className={cn("transition-opacity", dim && "opacity-15")}>
      <defs>
        <marker id={`${mk}-e`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth={8 + width} markerHeight={8 + width} orient="auto-start-reverse" markerUnits="userSpaceOnUse">
          <path d="M0,0.5 L10,5 L0,9.5 z" fill={color} />
        </marker>
      </defs>
      <path d={geo.d} fill="none" stroke="transparent" strokeWidth={16} className="react-flow__edge-interaction" style={{ pointerEvents: "stroke" }} />
      <path d={geo.d} fill="none" style={{ stroke: color, strokeWidth: width, strokeDasharray: st.dash ? "6 5" : undefined }} strokeLinecap="round" strokeLinejoin="round"
        markerEnd={arrowEnd ? `url(#${mk}-e)` : undefined} markerStart={arrowStart ? `url(#${mk}-e)` : undefined} className="react-flow__edge-path" />
      {selected && edit && (
        <>
          {chain.slice(0, -1).map((p, i) => {
            const q = chain[i + 1], m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
            return (
              <circle key={`m${i}`} cx={m.x} cy={m.y} r={5} className="nodrag nopan cursor-copy" fill="var(--color-surface)" stroke="var(--color-primary)" strokeWidth={1.5} strokeDasharray="2 2"
                style={{ pointerEvents: "all" }} onPointerDown={(e) => { const n = [...wps]; n.splice(i, 0, m); setWps(n); startDrag(i, n)(e); }}>
                <title>Drag to add a bend</title>
              </circle>
            );
          })}
          {([["source", geo.s], ["target", geo.t]] as const).map(([end, p]) => (rel === "link" || end === "source") && (
            <circle key={end} cx={p.x} cy={p.y} r={6} className="nodrag nopan cursor-crosshair" fill="var(--color-surface)" stroke="var(--color-primary)" strokeWidth={2}
              style={{ pointerEvents: "all" }} onPointerDown={startEnd(end)}>
              <title>{rel === "tree" ? "Drag onto another box to make it the parent" : "Drag onto another box to reconnect"}</title>
            </circle>
          ))}
          {loose && <line x1={loose.fixed.x} y1={loose.fixed.y} x2={loose.at.x} y2={loose.at.y} stroke="var(--color-primary)" strokeWidth={2} strokeDasharray="5 4" />}
          {wps.map((p, i) => (
            <circle key={`w${i}`} cx={p.x} cy={p.y} r={6} className="nodrag nopan cursor-move" fill="var(--color-primary)" stroke="var(--color-surface)" strokeWidth={2}
              style={{ pointerEvents: "all" }} onPointerDown={startDrag(i, wps)} onDoubleClick={(e) => { e.stopPropagation(); setWps(wps.filter((_, j) => j !== i)); }}>
              <title>Drag to move the bend · double-click to remove it</title>
            </circle>
          ))}
        </>
      )}
      {(label || editing) && at && (
        <EdgeLabelRenderer>
          <div className={cn("nodrag nopan absolute rounded-md border bg-surface px-1.5 py-0.5 text-[11px] font-medium shadow-sm", selected ? "border-primary text-fg" : "border-line text-fg-muted", dim && "opacity-15")}
            style={{ transform: `translate(-50%,-50%) translate(${at.x}px,${at.y}px)`, pointerEvents: "all", maxWidth: 220 }}
            onClick={(e) => { e.stopPropagation(); act.select([], id); }} onDoubleClick={() => edit && setEditing(true)}>
            {editing ? (
              <input autoFocus defaultValue={label} aria-label="Connector label" className="w-36 bg-transparent outline-none"
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEditing(false); }}
                onBlur={(e) => {
                  setEditing(false);
                  const v = e.target.value.trim();
                  if (rel === "link") act.change((d) => patchLink(d, data!.key, { label: v }));
                  else act.change((d) => patchBox(d, data!.key, { edge: { ...(d.nodes.find((n) => n.key === data!.key)?.edge ?? {}), label: v || undefined } }));
                }} />
            ) : <span className="block truncate">{label}</span>}
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}

export const edgeTypes = { conn: ConnEdge };
