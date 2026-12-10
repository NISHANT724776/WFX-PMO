"use client";

import "@xyflow/react/dist/style.css";
import {
  Background, BackgroundVariant, ConnectionLineType, ConnectionMode, MiniMap, ReactFlow, ReactFlowProvider, SelectionMode, useReactFlow, useViewport, ViewportPortal,
  type Edge, type EdgeChange, type FinalConnectionState, type Node, type NodeChange, type OnConnect,
} from "@xyflow/react";
import {
  ChevronDown, CircleHelp, Expand, FileStack, Frame, Hand, History as HistoryIcon, LayoutDashboard, Map as MapIcon, Maximize, Minimize, Minus, MousePointer2, PanelRight, Plus, Redo2, Search, StickyNote, Undo2, UserPlus, X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Tooltip } from "@/components/ui/navigation";
import { Dialog, DialogContent, Drawer } from "@/components/ui/overlays";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useDirtyGuard } from "@/components/Unsaved";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { MasterTeam, TreePerson } from "../TreeEditor";
import { type Actions, Ctx, type CanvasCtx, linkEdgeId, treeEdgeId } from "./ctx";
import { edgeTypes } from "./edges";
import { History } from "./history";
import { autoLayout, tidyUp } from "./layout";
import {
  above, accent, addLink, below, blank, BOX_H, BOX_W, type CanvasOut, check, type Direction, type Doc, type EdgeStyle, fromApi, hiddenSet, KIND_LABEL, KIND_ORDER, LINK_HINT, LINK_LABEL,
  type LinkKind, newKey, type NodeKind, patchBox, patchLink, patchSection, reparent as reparentDoc, removeBoxes, ROOT, ROOT_H, ROOT_W, SECTION_HEAD, type Section, title, toApi,
} from "./model";
import { KIND_ICON, nodeTypes } from "./nodes";
import Panel, { type Align, type PanelApi } from "./Panel";
import { PeoplePicker } from "./pickers";

type Status = "saved" | "dirty" | "saving" | "invalid" | "error" | "conflict";
type Version = { id: string; created_at: string; by: string | null; label: string | null; auto: boolean; summary: { boxes: number; people: number; links: number; sections: number } | null };
const GAP_X = 28, GAP_Y = 84, SNAP = 6;
const childKind = (k: NodeKind | "root"): NodeKind => (k === "root" ? "department" : k === "department" ? "team" : k === "team" ? "subteam" : "role");
const payload = (d: Doc) => { const p = toApi(d, 0, null); return JSON.stringify({ n: p.nodes, l: p.links, s: p.sections, r: p.root, st: p.settings }); };
const LINK_KINDS = Object.keys(LINK_LABEL) as LinkKind[];
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || !!t.closest("[role=dialog],[role=listbox],[role=menu]"));

/** The app's own light/dark theme (a class on <html>), so the canvas follows the theme toggle rather than the system setting. */
function subscribeTheme(cb: () => void) { const o = new MutationObserver(cb); o.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] }); return () => o.disconnect(); }
const useDark = () => useSyncExternalStore(subscribeTheme, () => document.documentElement.classList.contains("dark"), () => false);

export type Side = "wfx" | "customer";
/** One tab of a hierarchy. base: whose it is, e.g. /projects/{id} or /support/customers/{id}. side: its WFX tab or its Customer tab. */
export default function OrgCanvas({ base, side }: { base: string; side: Side }) {
  return <ReactFlowProvider><Canvas key={`${base}:${side}`} base={base} side={side} /></ReactFlowProvider>;
}

function Canvas({ base, side }: { base: string; side: Side }) {
  const url = `${base}/org/canvas`;
  const toast = useToast();
  const rf = useReactFlow();
  const { zoom } = useViewport();
  const [meta, setMeta] = useState<{ can_edit: boolean; project: { id: string; code: string; name: string; kind?: string } } | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const docRef = useRef<Doc | null>(null);
  useLayoutEffect(() => { docRef.current = doc; }, [doc]);
  const hist = useRef(new History<Doc>());
  const [hs, setHs] = useState({ u: false, r: false });
  const syncHist = useCallback(() => setHs({ u: hist.current.canUndo, r: hist.current.canRedo }), []);
  const [sel, setSel] = useState<string[]>([]);
  const [edge, setEdge] = useState<string | null>(null);
  const [tool, setTool] = useState<"select" | "hand">("select");
  const [dragging, setDragging] = useState(false);
  const [guides, setGuides] = useState<{ x?: number; y?: number }[]>([]);
  const [status, setStatus] = useState<Status>("saved");
  const [saveErr, setSaveErr] = useState("");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [people, setPeople] = useState<TreePerson[]>([]);
  const [teams, setTeams] = useState<MasterTeam[]>([]);
  const bar = useRef<HTMLDivElement>(null);
  const [barH, setBarH] = useState(52);
  // the side panel starts open only where it leaves the canvas room to breathe
  const [panel, setPanel] = useState(() => typeof window === "undefined" || window.innerWidth >= 1200);
  const [full, setFull] = useState(false);
  const [query, setQuery] = useState("");
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [pending, setPending] = useState<{ source: string; target: string | null; x: number; y: number; at?: { x: number; y: number } } | null>(null);
  const [del, setDel] = useState<{ keys: string[] } | null>(null);
  const [prevLayout, setPrevLayout] = useState<Doc | null>(null);
  const [recovery, setRecovery] = useState<{ doc: Doc; at: string } | null>(null);
  const [versions, setVersions] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  // fitting leaves room for the side panel and the toolbar, so nothing ends up hidden under them
  const fitPad = useMemo(() => ({ top: `${barH + 20}px`, bottom: "40px", left: "40px", right: panel ? "360px" : "40px" }) as const, [panel, barH]);
  const fitted = useRef(true);
  const padRef = useRef(fitPad);
  useEffect(() => { padRef.current = fitPad; }, [fitPad]);
  const fitAll = useCallback((o: { duration?: number; maxZoom?: number } = {}) => { fitted.current = true; void rf.fitView({ padding: padRef.current, maxZoom: 1, ...o }); }, [rf]);
  const [initView, setInitView] = useState<{ x: number; y: number; zoom: number } | null | undefined>(undefined);
  const [help, setHelp] = useState(false);
  // In the page the wheel scrolls the page (the canvas is nearly a screen tall, it would trap you); Ctrl + wheel zooms. In full screen the wheel zooms.
  const [wheelHint, setWheelHint] = useState(false);
  const wheelT = useRef(0);
  const revision = useRef(0);
  const saved = useRef("");
  const flight = useRef(false);
  const again = useRef(false);
  const viewport = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const clip = useRef<{ nodes: Doc["nodes"]; links: Doc["links"] } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const lastPointer = useRef({ x: 0, y: 0 });
  const backupKey = `org-canvas-backup:${base}:${side}`;
  const edit = !!meta?.can_edit;
  const dark = useDark();

  // ------------------------------------------------------------------------------------------------ loading
  const load = useCallback(async (keepView = false) => {
    try {
      const c = await api<CanvasOut>(`${url}?side=${side}`);
      if (c.people) setPeople(c.people);
      const parsed = fromApi(c);
      const unplaced = parsed.unplaced;
      let d = parsed.doc;
      if (unplaced) d = await autoLayout(d, d.settings.direction);
      setMeta({ can_edit: c.can_edit, project: c.project });
      revision.current = c.revision;
      saved.current = unplaced ? "" : payload(d);
      hist.current.clear(); syncHist();
      docRef.current = d; setDoc(d); setStatus(unplaced && c.can_edit ? "dirty" : "saved"); setSavedAt(c.updated_at ? new Date(c.updated_at) : null);
      try {
        const b = JSON.parse(localStorage.getItem(backupKey) ?? "null") as { revision: number; body: string; doc: Doc; at: string } | null;
        if (b && c.can_edit && b.revision === c.revision && b.body !== payload(d)) setRecovery({ doc: b.doc, at: b.at });
        else if (b) localStorage.removeItem(backupKey);
      } catch { /* a broken backup is ignored */ }
      if (!keepView) setInitView(null); // opens with the whole tree fitted: a view saved on another screen size can leave it off-screen
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not load the hierarchy"); }
  }, [url, side, toast, backupKey, syncHist]);
  useEffect(() => { void load(); }, [load]);
  // the Customer tab offers the customer's own teams; the WFX tab, WFX teams (never the product team)
  useEffect(() => { api<{ items: (MasterTeam & { kind?: string })[] }>("/hierarchy/teams").then((r) => setTeams(r.items.filter((t) => (side === "customer" ? t.kind === "customer" : t.kind !== "product" && t.kind !== "customer")))).catch(() => {}); }, [side]);

  // ------------------------------------------------------------------------------------------------ changing the doc (every change can be undone)
  const commit = useCallback((next: Doc, merge?: string) => { if (docRef.current) hist.current.push(docRef.current, merge); docRef.current = next; setDoc(next); syncHist(); }, [syncHist]);
  /** A change to the tree (a box added, removed or moved in the hierarchy). With auto-arrange on, the boxes are laid out again right after, in the same undo step. */
  const commitTree = useCallback((next: Doc, show?: string) => {
    commit(next);
    if (!next.settings.autoArrange) return;
    void autoLayout(next, next.settings.direction).then((laid) => {
      if (docRef.current !== next) return; // something else changed meanwhile: keep that
      docRef.current = laid; setDoc(laid);
      if (show) {
        const b = laid.nodes.find((n) => n.key === show); const el = wrap.current;
        if (b && el) {
          const vp = rf.getViewport(), w = el.clientWidth, h = el.clientHeight;
          const sx = b.x * vp.zoom + vp.x, sy = b.y * vp.zoom + vp.y;
          if (sx < 40 || sy < 70 || sx + b.w * vp.zoom > w - 340 || sy + b.h * vp.zoom > h - 40) rf.setCenter(b.x + b.w / 2 + 150 / vp.zoom, b.y + b.h / 2, { zoom: vp.zoom, duration: 300 });
        }
      }
    });
  }, [commit, rf]);
  const change = useCallback((fn: (d: Doc) => Doc, merge?: string) => {
    const d = docRef.current; if (!d) return;
    try { commit(fn(d), merge); } catch (e) { toast.error(e instanceof Error ? e.message : "That change is not possible"); }
  }, [commit, toast]);
  const undoRef = useRef<() => void>(() => {});
  const undo = useCallback(() => { const d = docRef.current; if (!d) return; const p = hist.current.undo(d); if (p) { docRef.current = p; setDoc(p); syncHist(); } }, [syncHist]);
  useEffect(() => { undoRef.current = undo; }, [undo]);
  const redo = useCallback(() => { const d = docRef.current; if (!d) return; const p = hist.current.redo(d); if (p) { docRef.current = p; setDoc(p); syncHist(); } }, [syncHist]);

  // ------------------------------------------------------------------------------------------------ saving: automatic, a moment after the last change
  const issues = useMemo(() => (doc ? check(doc) : []), [doc]);
  const errors = issues.filter((i) => i.level === "error");
  const save = useCallback(async (forceIt = false) => {
    const d = docRef.current; if (!d || !meta?.can_edit) return;
    if (flight.current) { again.current = true; return; }
    flight.current = true; setStatus("saving");
    const body = payload(d);
    try {
      const c = await api<CanvasOut>(`${url}?side=${side}`, { method: "PUT", body: toApi(d, revision.current, viewport.current ?? rf.getViewport(), forceIt), background: true });
      revision.current = c.revision; saved.current = body; setSavedAt(new Date());
      localStorage.removeItem(backupKey);
      setStatus(payload(docRef.current!) === body ? "saved" : "dirty"); setSaveErr("");
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setStatus("conflict");
      else { setStatus("error"); setSaveErr(e instanceof Error ? e.message : "Could not save"); }
      again.current = false;
    } finally {
      flight.current = false;
      if (again.current) { again.current = false; void save(); }
    }
  }, [meta, url, side, rf, backupKey]);
  useEffect(() => {
    if (!doc || !edit) return;
    const body = payload(doc);
    if (body === saved.current) { if (status !== "saving") setStatus("saved"); return; }
    try { localStorage.setItem(backupKey, JSON.stringify({ revision: revision.current, body, doc, at: new Date().toISOString() })); } catch { /* storage full: the server copy still counts */ }
    if (status === "conflict") return;
    if (errors.length) { setStatus("invalid"); return; }
    setStatus((s) => (s === "saving" ? s : "dirty"));
    const t = setTimeout(() => void save(), 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, edit, errors.length]);
  useDirtyGuard(edit && (status === "dirty" || status === "saving" || status === "invalid" || status === "error" || status === "conflict"));
  const vpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onMoveEnd = useCallback((_: unknown, vp: { x: number; y: number; zoom: number }) => {
    viewport.current = vp; setInitView(vp); // full screen re-mounts the canvas: it opens where you were
    if (!edit) return;
    if (vpTimer.current) clearTimeout(vpTimer.current);
    vpTimer.current = setTimeout(() => { if (status === "saved") void save(); }, 5000);
  }, [edit, save, status]);

  // ------------------------------------------------------------------------------------------------ what is drawn
  const hidden = useMemo(() => (doc ? hiddenSet(doc) : new Set<string>()), [doc]);
  const names = useMemo(() => { const m = new Map(people.map((p) => [p.id, p.name])); doc?.nodes.forEach((n) => n.user_id && n.user_name && !m.has(n.user_id) && m.set(n.user_id, n.user_name)); return m; }, [people, doc]);
  const roles = useMemo(() => new Map(people.filter((p) => p.designation).map((p) => [p.id, p.designation!])), [people]);
  const teamNames = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);
  const q = query.trim().toLowerCase();
  const matches = useMemo(() => (doc && q ? doc.nodes.filter((n) => [title(n, names), n.subtitle, n.label, KIND_LABEL[n.kind], n.description].some((s) => s?.toLowerCase().includes(q))) : []), [doc, q, names]);
  const pathSet = useMemo(() => {
    const s = new Set<string>(); if (!doc || !focusKey) return s;
    const chain = [focusKey, ...above(doc, focusKey)];
    chain.forEach((k) => { s.add(k); s.add(treeEdgeId(k)); });
    return s;
  }, [doc, focusKey]);
  const spot = useMemo(() => {
    if (focusKey) { const s = new Set(pathSet); s.add("root"); if (doc) below(doc, focusKey).forEach((k) => { s.add(k); s.add(treeEdgeId(k)); }); return s; }
    if (q) return new Set(matches.map((m) => m.key));
    return null;
  }, [focusKey, pathSet, q, matches, doc]);

  const nodes: Node[] = useMemo(() => {
    if (!doc) return [];
    const S = new Set(sel);
    return [
      ...doc.sections.map((s) => ({
        id: s.key, type: "section", position: { x: s.x, y: s.y }, width: s.w, height: s.collapsed ? SECTION_HEAD : s.h, zIndex: s.kind === "note" ? 5 : -1, selected: S.has(s.key), data: {},
        className: s.kind === "section" ? "org-section" : undefined, dragHandle: s.kind === "section" ? ".org-section-head" : undefined, draggable: edit,
      })),
      { id: ROOT, type: "root", position: doc.root, width: ROOT_W, height: ROOT_H, selected: S.has(ROOT), data: {}, zIndex: 2, draggable: edit },
      ...doc.nodes.filter((n) => !hidden.has(n.key)).map((n) => ({ id: n.key, type: "box", position: { x: n.x, y: n.y }, width: n.w, height: n.h, selected: S.has(n.key), data: {}, zIndex: 2, draggable: edit })),
    ];
  }, [doc, sel, hidden, edit]);
  const edges: Edge[] = useMemo(() => {
    if (!doc) return [];
    const vis = (k: string) => k === ROOT || (!hidden.has(k) && doc.nodes.some((n) => n.key === k));
    return [
      ...doc.nodes.filter((n) => vis(n.key) && vis(n.parent ?? ROOT)).map((n) => ({ id: treeEdgeId(n.key), source: n.parent ?? ROOT, target: n.key, type: "conn", data: { rel: "tree", key: n.key }, selected: edge === treeEdgeId(n.key), zIndex: 1 })),
      ...doc.links.filter((l) => vis(l.source) && vis(l.target)).map((l) => ({ id: linkEdgeId(l.key), source: l.source, target: l.target, type: "conn", data: { rel: "link", key: l.key }, selected: edge === linkEdgeId(l.key), zIndex: 1 })),
    ];
  }, [doc, hidden, edge]);
  const obstacles = useMemo(() => (doc ? [{ key: ROOT, x: doc.root.x, y: doc.root.y, w: ROOT_W, h: ROOT_H }, ...doc.nodes.filter((n) => !hidden.has(n.key)).map((n) => ({ key: n.key, x: n.x, y: n.y, w: n.w, h: n.h }))] : []), [doc, hidden]);
  const kidCount = useMemo(() => { const m = new Map<string, number>(); doc?.nodes.forEach((n) => n.parent && m.set(n.parent, (m.get(n.parent) ?? 0) + 1)); return m; }, [doc]);
  const memberCount = useMemo(() => { const m = new Map<string, number>(); doc?.links.forEach((l) => l.kind === "membership" && m.set(l.target, (m.get(l.target) ?? 0) + 1)); return m; }, [doc]);

  // ------------------------------------------------------------------------------------------------ actions
  const place = useCallback((d: Doc, parent: string | null, after?: string): { x: number; y: number } => {
    const vertical = d.settings.direction === "DOWN" || d.settings.direction === "UP" || d.settings.direction === "RADIAL";
    const up = d.settings.direction === "UP", left = d.settings.direction === "LEFT";
    const p = parent ? d.nodes.find((n) => n.key === parent)! : { x: d.root.x, y: d.root.y, w: ROOT_W, h: ROOT_H };
    const sibs = d.nodes.filter((n) => n.parent === parent && (!after || n.key !== after));
    if (vertical) {
      const y = up ? p.y - GAP_Y - BOX_H : p.y + p.h + GAP_Y;
      const x = sibs.length ? Math.max(...sibs.map((s) => s.x + s.w)) + GAP_X : p.x + p.w / 2 - BOX_W / 2;
      return { x, y: sibs.length ? sibs[sibs.length - 1].y : y };
    }
    const x = left ? p.x - GAP_Y - BOX_W : p.x + p.w + GAP_Y;
    const y = sibs.length ? Math.max(...sibs.map((s) => s.y + s.h)) + GAP_X : p.y + p.h / 2 - BOX_H / 2;
    return { x: sibs.length ? sibs[sibs.length - 1].x : x, y };
  }, []);
  const addBox = useCallback((parent: string | null, kind: NodeKind, at?: { x: number; y: number }) => {
    const d = docRef.current; if (!d) return;
    const pos = at ?? place(d, parent);
    const p = parent ? d.nodes.find((n) => n.key === parent) : null;
    const b = blank(kind, parent, pos, { label: kind === "person" ? "" : `New ${KIND_LABEL[kind].toLowerCase()}`, section: p?.section ?? null });
    let next: Doc = { ...d, nodes: [...d.nodes, b] };
    if (p?.collapsed) next = patchBox(next, p.key, { collapsed: false });
    commitTree(next, b.key); setSel([b.key]); setEdge(null);
    if (kind !== "person") setFresh(b.key); else setPanel(true);
  }, [commitTree, place]);
  const addPeople = useCallback((parent: string | null, ids: string[]) => {
    const d = docRef.current; if (!d || !ids.length) return;
    const placed = new Map(d.nodes.filter((n) => n.user_id).map((n) => [n.user_id!, n.key]));
    const pos = place(d, parent);
    let next: Doc = d; let made = 0, linked = 0; let last: string | undefined;
    ids.forEach((uid, i) => {
      const who = people.find((x) => x.id === uid);
      const at = placed.get(uid);
      if (at) { // already in the tree: one person, one box, so they join this team as a member
        if (!parent) return;
        const r = addLink(next, at, parent, "membership");
        if (!("error" in r)) { next = r.doc; linked++; }
        return;
      }
      const b = blank("person", parent, { x: pos.x + i * (BOX_W + GAP_X), y: pos.y }, { user_id: uid, user_name: who?.name ?? null, user_status: "ACTIVE", section: parent ? d.nodes.find((n) => n.key === parent)?.section ?? null : null });
      next = { ...next, nodes: [...next.nodes, b] }; made++; last = b.key;
    });
    if (parent && next.nodes.find((n) => n.key === parent)?.collapsed) next = patchBox(next, parent, { collapsed: false });
    if (next === d) { toast.info("They are already in this team."); return; }
    commitTree(next, last);
    toast.success([made ? `${made} ${made === 1 ? "person" : "people"} added` : "", linked ? `${linked} linked as member${linked === 1 ? "" : "s"} (already elsewhere in the tree)` : ""].filter(Boolean).join(", ") + ".", { action: { label: "Undo", onClick: () => undoRef.current() } });
  }, [commitTree, place, people, toast]);
  const addMembership = useCallback((person: string, team: string) => {
    const d = docRef.current; if (!d) return;
    const r = addLink(d, person, team, "membership");
    if ("error" in r) { toast.error(r.error); return; }
    commit(r.doc);
    const t = d.nodes.find((n) => n.key === team);
    toast.success(`Also a member of ${t ? title(t, names) : "that team"} now.`);
  }, [commit, names, toast]);
  const toFlow = useCallback((p: { x: number; y: number }) => rf.screenToFlowPosition(p), [rf]);
  const reparent = useCallback((child: string, parent: string | null) => {
    const d = docRef.current; if (!d) return;
    try { commitTree(reparentDoc(d, child, parent)); } catch (e) { toast.error(e instanceof Error ? e.message : "Not possible"); }
  }, [commitTree, toast]);
  const doRemove = useCallback((keys: string[], mode: "branch" | "lift") => {
    const d = docRef.current; if (!d) return;
    const boxes = keys.filter((k) => d.nodes.some((n) => n.key === k));
    const secs = new Set(keys.filter((k) => d.sections.some((s) => s.key === k)));
    let next = removeBoxes(d, boxes, mode);
    if (secs.size) next = { ...next, sections: next.sections.filter((s) => !secs.has(s.key)), nodes: next.nodes.map((n) => (n.section && secs.has(n.section) ? { ...n, section: null } : n)) };
    commitTree(next); setSel([]); setEdge(null); setDel(null);
    toast.success(`${d.nodes.length - next.nodes.length ? `${d.nodes.length - next.nodes.length} box${d.nodes.length - next.nodes.length === 1 ? "" : "es"}` : "Removed"}${d.nodes.length - next.nodes.length ? " removed" : ""}.`, { action: { label: "Undo", onClick: undo } });
  }, [commitTree, toast, undo]);
  const remove = useCallback((keys: string[]) => {
    const d = docRef.current; if (!d || !edit) return;
    const boxes = keys.filter((k) => d.nodes.some((n) => n.key === k));
    if (boxes.some((k) => below(d, k).size > 0)) { setDel({ keys }); return; }
    if (boxes.length || keys.some((k) => d.sections.some((s) => s.key === k))) doRemove(keys, "branch");
  }, [edit, doRemove]);
  const removeEdge = useCallback((id: string) => {
    const d = docRef.current; if (!d) return;
    const key = id.slice(2);
    if (id.startsWith("l:")) commit({ ...d, links: d.links.filter((l) => l.key !== key) });
    else commitTree(patchBox(d, key, { parent: null }));
    setEdge(null);
  }, [commit, commitTree]);
  const setEdgeStyle = useCallback((id: string, p: Partial<EdgeStyle>, merge?: string) => {
    const key = id.slice(2);
    change((d) => {
      if (id.startsWith("l:")) { const l = d.links.find((x) => x.key === key); return l ? patchLink(d, key, { style: { ...(l.style ?? {}), ...p } }) : d; }
      const b = d.nodes.find((n) => n.key === key); return b ? patchBox(d, key, { edge: { ...(b.edge ?? {}), ...p } }) : d;
    }, merge ? `${merge}:${id}` : undefined);
  }, [change]);
  const newLink = useCallback((s: string, t: string, kind: LinkKind) => {
    const d = docRef.current; if (!d) return;
    const r = addLink(d, s, t, kind);
    if ("error" in r) { toast.error(r.error); return; }
    commit(r.doc); setEdge(linkEdgeId(r.key)); setSel([]);
  }, [commit, toast]);
  const focus = useCallback((key: string) => {
    const d = docRef.current; if (!d) return;
    const up = above(d, key);
    const closed = up.filter((k) => d.nodes.find((n) => n.key === k)?.collapsed);
    const b = d.nodes.find((n) => n.key === key);
    if (b?.section && d.sections.find((s) => s.key === b.section)?.collapsed) change((x) => patchSection(x, b.section!, { collapsed: false }));
    if (closed.length) change((x) => ({ ...x, nodes: x.nodes.map((n) => (closed.includes(n.key) ? { ...n, collapsed: false } : n)) }));
    if (b) rf.setCenter(b.x + b.w / 2, b.y + b.h / 2, { zoom: Math.max(rf.getZoom(), 1), duration: 400 });
    setSel([key]); setEdge(null); setFocusKey(key);
  }, [change, rf]);
  const runLayout = useCallback(async (dir: Direction) => {
    const d = docRef.current; if (!d) return;
    setPrevLayout(d);
    commit(await autoLayout(d, dir));
    setTimeout(() => fitAll({ duration: 400, maxZoom: 1 }), 60);
  }, [commit, fitAll]);
  const revertLayout = useCallback(() => {
    const d = docRef.current, p = prevLayout; if (!d || !p) return;
    const pos = new Map(p.nodes.map((n) => [n.key, n]));
    commit({ ...d, root: p.root, settings: { ...d.settings, direction: p.settings.direction }, nodes: d.nodes.map((n) => { const o = pos.get(n.key); return o ? { ...n, x: o.x, y: o.y } : n; }), sections: d.sections.map((s) => p.sections.find((o) => o.key === s.key) ?? s) });
    setPrevLayout(null);
  }, [commit, prevLayout]);
  const selBoxes = useCallback(() => { const d = docRef.current; return d ? d.nodes.filter((n) => sel.includes(n.key)) : []; }, [sel]);
  const align = useCallback((a: Align) => {
    const bs = selBoxes(); if (bs.length < 2) return;
    const x0 = Math.min(...bs.map((b) => b.x)), x1 = Math.max(...bs.map((b) => b.x + b.w)), y0 = Math.min(...bs.map((b) => b.y)), y1 = Math.max(...bs.map((b) => b.y + b.h));
    const f = (b: Doc["nodes"][number]) => a === "left" ? { x: x0 } : a === "right" ? { x: x1 - b.w } : a === "hcenter" ? { x: (x0 + x1) / 2 - b.w / 2 } : a === "top" ? { y: y0 } : a === "bottom" ? { y: y1 - b.h } : { y: (y0 + y1) / 2 - b.h / 2 };
    change((d) => ({ ...d, nodes: d.nodes.map((n) => (sel.includes(n.key) ? { ...n, ...f(n) } : n)) }));
  }, [change, sel, selBoxes]);
  const distribute = useCallback((axis: "h" | "v") => {
    const bs = [...selBoxes()].sort((a, b) => (axis === "h" ? a.x - b.x : a.y - b.y)); if (bs.length < 3) { toast.info("Select three or more boxes to space them evenly."); return; }
    const span = axis === "h" ? bs[bs.length - 1].x + bs[bs.length - 1].w - bs[0].x : bs[bs.length - 1].y + bs[bs.length - 1].h - bs[0].y;
    const total = bs.reduce((s, b) => s + (axis === "h" ? b.w : b.h), 0), gap = (span - total) / (bs.length - 1);
    let cur = axis === "h" ? bs[0].x : bs[0].y; const at = new Map<string, number>();
    bs.forEach((b) => { at.set(b.key, cur); cur += (axis === "h" ? b.w : b.h) + gap; });
    change((d) => ({ ...d, nodes: d.nodes.map((n) => (at.has(n.key) ? { ...n, [axis === "h" ? "x" : "y"]: at.get(n.key)! } : n)) }));
  }, [change, selBoxes, toast]);
  const addSection = useCallback((kind: "section" | "note", around?: Doc["nodes"]) => {
    const d = docRef.current; if (!d) return;
    const c = rf.screenToFlowPosition({ x: (wrap.current?.getBoundingClientRect().left ?? 0) + (wrap.current?.clientWidth ?? 800) / 2, y: (wrap.current?.getBoundingClientRect().top ?? 0) + (wrap.current?.clientHeight ?? 600) / 2 });
    let s: Section = { key: newKey("s"), kind, name: kind === "note" ? "" : "New section", description: "", color: kind === "note" ? null : "#4f6bed", x: c.x - (kind === "note" ? 100 : 240), y: c.y - (kind === "note" ? 70 : 160), w: kind === "note" ? 200 : 480, h: kind === "note" ? 140 : 320, collapsed: false };
    if (around?.length) {
      const x0 = Math.min(...around.map((b) => b.x)) - 24, y0 = Math.min(...around.map((b) => b.y)) - SECTION_HEAD - 16;
      s = { ...s, x: x0, y: y0, w: Math.max(...around.map((b) => b.x + b.w)) + 24 - x0, h: Math.max(...around.map((b) => b.y + b.h)) + 24 - y0 };
    }
    const keys = new Set(around?.map((b) => b.key));
    commit({ ...d, sections: [...d.sections, s], nodes: d.nodes.map((n) => (keys.has(n.key) ? { ...n, section: s.key } : n)) });
    setSel([s.key]); setEdge(null);
  }, [commit, rf]);
  const copy = useCallback(() => {
    const d = docRef.current; if (!d) return;
    const keys = new Set(sel.filter((k) => d.nodes.some((n) => n.key === k)));
    if (!keys.size) return;
    clip.current = { nodes: d.nodes.filter((n) => keys.has(n.key)), links: d.links.filter((l) => keys.has(l.source) && keys.has(l.target)) };
    toast.info(`${keys.size} box${keys.size === 1 ? "" : "es"} copied.`);
  }, [sel, toast]);
  const paste = useCallback(() => {
    const d = docRef.current, c = clip.current; if (!d || !c) return;
    const placed = new Set(d.nodes.map((n) => n.user_id).filter(Boolean));
    const take = c.nodes.filter((n) => !n.user_id || !placed.has(n.user_id));
    const skipped = c.nodes.length - take.length;
    const map = new Map(take.map((n) => [n.key, newKey()]));
    const exists = new Set(d.nodes.map((n) => n.key));
    const nodes = take.map((n) => ({ ...n, key: map.get(n.key)!, parent: n.parent && map.has(n.parent) ? map.get(n.parent)! : n.parent && exists.has(n.parent) ? n.parent : null, x: n.x + 40, y: n.y + 40 }));
    const links = c.links.filter((l) => map.has(l.source) && map.has(l.target)).map((l) => ({ ...l, key: newKey("l"), source: map.get(l.source)!, target: map.get(l.target)! }));
    if (!nodes.length) { toast.info("Nothing to paste: a person can be in one box only. Link them as a member of another team instead."); return; }
    commitTree({ ...d, nodes: [...d.nodes, ...nodes], links: [...d.links, ...links] });
    setSel(nodes.map((n) => n.key)); setEdge(null);
    clip.current = { nodes: nodes, links };
    if (skipped) toast.info(`${skipped} person box${skipped === 1 ? " was" : "es were"} not copied: one person, one box. Link them as a member instead.`);
  }, [commitTree, toast]);
  const duplicate = useCallback(() => { copy(); paste(); }, [copy, paste]);
  const reconnect = useCallback((id: string, end: "source" | "target", nodeId: string) => {
    const d = docRef.current; if (!d) return;
    const key = id.slice(2);
    if (id.startsWith("t:")) {
      if (end === "target") { toast.info("To move the box, drag the other end of the line: the end at its parent."); return; }
      reparent(key, nodeId === ROOT ? null : nodeId); return;
    }
    const l = d.links.find((x) => x.key === key); if (!l || nodeId === ROOT) return;
    const next = { ...l, [end]: nodeId };
    if (next.source === next.target) { toast.error("A box cannot be connected to itself."); return; }
    const s = d.nodes.find((n) => n.key === next.source), t = d.nodes.find((n) => n.key === next.target);
    if (l.kind === "membership" && (!s?.user_id || t?.user_id)) { toast.error("A membership goes from a person to a team."); return; }
    if (d.links.some((x) => x.key !== key && x.source === next.source && x.target === next.target && x.kind === l.kind)) { toast.error("That connection is already there."); return; }
    commit(patchLink(d, key, { [end]: nodeId, style: l.style ? { ...l.style, waypoints: undefined } : null }));
  }, [commit, reparent, toast]);

  const actions: Actions = useMemo(() => ({
    addChild: (key, kind) => { const d = docRef.current; if (!d) return; addBox(key === ROOT ? null : key, kind ?? childKind(key === ROOT ? "root" : d.nodes.find((n) => n.key === key)?.kind ?? "team")); },
    addSibling: (key) => { const d = docRef.current; const b = d?.nodes.find((n) => n.key === key); if (b) addBox(b.parent, b.kind === "person" ? "role" : b.kind); },
    toggleCollapse: (key) => change((d) => patchBox(d, key, { collapsed: !d.nodes.find((n) => n.key === key)?.collapsed })),
    toggleSection: (key) => change((d) => patchSection(d, key, { collapsed: !d.sections.find((s) => s.key === key)?.collapsed })),
    setColor: (keys, color) => change((d) => ({ ...d, nodes: d.nodes.map((n) => (keys.includes(n.key) ? { ...n, color } : n)) })),
    tidy: async (key) => { const d = docRef.current; if (!d) return; setPrevLayout(d); commit(await tidyUp(d, key)); },
    remove, change, setEdgeStyle, toFlow, reconnect,
    select: (keys, e) => { setSel(keys); setEdge(e ?? null); },
    addPeople, addMembership, doneRenaming: () => setFresh(null),
  }), [addBox, change, commit, remove, setEdgeStyle, toFlow, reconnect, addPeople, addMembership]);
  const panelApi: PanelApi = useMemo(() => ({
    change, setEdgeStyle, remove, removeEdge, reparent, addLink: newLink, align, distribute, duplicate, focus,
    sectionFromSelection: () => addSection("section", selBoxes()), selectEdge: (id) => { setEdge(id); setSel([]); },
  }), [change, setEdgeStyle, remove, removeEdge, reparent, newLink, align, distribute, duplicate, focus, addSection, selBoxes]);

  const vertical = !doc || doc.settings.direction === "DOWN" || doc.settings.direction === "UP" || doc.settings.direction === "RADIAL";
  const ctx: CanvasCtx | null = useMemo(() => (doc && meta ? {
    doc, project: meta.project, edit, names, teams: teamNames, vertical, dragging, obstacles, spot, path: pathSet, zoom, kidCount, memberCount, act: actions, people, roles, fresh,
    boxOf: (k: string) => doc.nodes.find((n) => n.key === k),
  } : null), [doc, meta, edit, names, teamNames, vertical, dragging, obstacles, spot, pathSet, zoom, kidCount, memberCount, actions, people, roles, fresh]);

  // ------------------------------------------------------------------------------------------------ React Flow events
  const dragStart = useRef<Doc | null>(null);
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const d = docRef.current; if (!d) return;
    let next: Doc = d, selNext: string[] | null = null, resized = false;
    const moves = changes.filter((c): c is Extract<NodeChange, { type: "position" }> => c.type === "position" && !!c.position);
    let snapped: { x?: number; y?: number }[] = [];
    for (const c of changes) {
      if (c.type === "select") { const cur: Set<string> = new Set<string>(selNext ?? sel); if (c.selected) cur.add(c.id); else cur.delete(c.id); selNext = [...cur]; }
      if (c.type === "dimensions" && c.resizing && c.dimensions) {
        resized = true;
        const { width, height } = c.dimensions;
        if (next.nodes.some((n) => n.key === c.id)) next = patchBox(next, c.id, { w: Math.round(width), h: Math.round(height) });
        else if (next.sections.some((s) => s.key === c.id)) next = patchSection(next, c.id, { w: Math.round(width), h: Math.round(height) });
      }
    }
    for (const c of moves) {
      let { x, y } = c.position!;
      if (c.id === ROOT) { next = { ...next, root: { x, y } }; continue; }
      const sec = next.sections.find((s) => s.key === c.id);
      if (sec) {
        const dx = x - sec.x, dy = y - sec.y;
        const moving = new Set(moves.map((m) => m.id));
        next = { ...patchSection(next, sec.key, { x, y }), nodes: next.nodes.map((n) => (n.section === sec.key && !moving.has(n.key) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) };
        continue;
      }
      const b = next.nodes.find((n) => n.key === c.id); if (!b) continue;
      if (moves.length === 1 && c.dragging) { // alignment guides and snapping for a single box
        const others = obstacles.filter((o) => o.key !== b.key);
        const tol = SNAP / zoom;
        const xs = [x, x + b.w / 2, x + b.w], ys = [y, y + b.h / 2, y + b.h];
        type G = { d: number; v: number; off: number } | null;
        let bx: G = null as G, by: G = null as G;
        for (const o of others) {
          for (const [i, v] of [o.x, o.x + o.w / 2, o.x + o.w].entries()) xs.forEach((cand, j) => { const dd = Math.abs(cand - v); if (dd < tol && (!bx || dd < bx.d) && (i === j || i !== 1)) bx = { d: dd, v, off: cand - x }; });
          for (const [i, v] of [o.y, o.y + o.h / 2, o.y + o.h].entries()) ys.forEach((cand, j) => { const dd = Math.abs(cand - v); if (dd < tol && (!by || dd < by.d) && (i === j || i !== 1)) by = { d: dd, v, off: cand - y }; });
        }
        const gx = bx as G, gy = by as G;
        if (gx) { x = gx.v - gx.off; snapped.push({ x: gx.v }); } else if (next.settings.snap) x = Math.round(x / 10) * 10;
        if (gy) { y = gy.v - gy.off; snapped.push({ y: gy.v }); } else if (next.settings.snap) y = Math.round(y / 10) * 10;
      } else if (next.settings.snap && c.dragging) { x = Math.round(x / 10) * 10; y = Math.round(y / 10) * 10; }
      next = patchBox(next, b.key, { x, y });
    }
    if (!moves.some((m) => m.dragging)) snapped = [];
    setGuides(snapped);
    if (selNext) { setSel(selNext); if (selNext.length) setEdge(null); }
    if (next !== d) {
      if (resized || moves.some((m) => !m.dragging)) commit(next, `resize:${changes[0]?.type === "dimensions" || changes[0]?.type === "position" ? changes[0].id : ""}`);
      else { docRef.current = next; setDoc(next); }
    }
  }, [sel, obstacles, zoom, commit]);
  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    for (const c of changes) if (c.type === "select") { if (c.selected) { setEdge(c.id); setSel([]); } else setEdge((e) => (e === c.id ? null : e)); }
  }, []);
  const onNodeDragStart = useCallback(() => { dragStart.current = docRef.current; setDragging(true); }, []);
  const onNodeDragStop = useCallback((_: unknown, __: Node, dragged: Node[]) => {
    setDragging(false); setGuides([]);
    const d = docRef.current; if (!d) return;
    if (dragStart.current && dragStart.current !== d) hist.current.push(dragStart.current);
    dragStart.current = null;
    // a box dropped into a section joins it; dragged out, it leaves
    const secs = d.sections.filter((s) => s.kind === "section" && !s.collapsed);
    let next = d;
    for (const n of dragged) {
      const b = next.nodes.find((x) => x.key === n.id); if (!b) continue;
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const inside = secs.filter((s) => cx > s.x && cx < s.x + s.w && cy > s.y + SECTION_HEAD && cy < s.y + s.h).sort((a, z) => a.w * a.h - z.w * z.h)[0];
      if ((inside?.key ?? null) !== b.section) next = patchBox(next, b.key, { section: inside?.key ?? null });
    }
    if (next !== d) { docRef.current = next; setDoc(next); }
    syncHist();
  }, [syncHist]);
  const selBefore = useRef<string[]>([]);
  /** Shift / Ctrl / Cmd + click adds a box to the selection or takes it out (also when the key press itself was not seen). */
  const onNodeClick = useCallback((e: React.MouseEvent, n: Node) => {
    if (!(e.shiftKey || e.ctrlKey || e.metaKey)) return;
    const before = selBefore.current;
    setSel(before.includes(n.id) && before.length > 1 ? before.filter((k) => k !== n.id) : [...new Set([...before, n.id])]);
    setEdge(null);
  }, []);
  const onConnect: OnConnect = useCallback((c) => {
    if (!c.source || !c.target || c.source === c.target) return;
    setPending({ source: c.source, target: c.target, x: lastPointer.current.x, y: lastPointer.current.y });
  }, []);
  const onConnectEnd = useCallback((e: MouseEvent | TouchEvent, s: FinalConnectionState) => {
    if (s.isValid || !s.fromNode) return;
    const pt = "changedTouches" in e ? e.changedTouches[0] : e;
    const over = document.elementsFromPoint(pt.clientX, pt.clientY).map((x) => x.closest(".react-flow__node")).find(Boolean) as HTMLElement | undefined;
    if (over) { // dropped anywhere on a box, not only on one of its dots
      const id = over.dataset.id;
      if (id && id !== s.fromNode.id && !over.classList.contains("org-section")) setPending({ source: s.fromNode.id, target: id, x: pt.clientX, y: pt.clientY });
      return;
    }
    const at = rf.screenToFlowPosition({ x: pt.clientX, y: pt.clientY });
    setPending({ source: s.fromNode.id, target: null, x: pt.clientX, y: pt.clientY, at: { x: at.x - BOX_W / 2, y: at.y - BOX_H / 2 } });
  }, [rf]);

  // ------------------------------------------------------------------------------------------------ toolbar height
  const loaded = doc !== null && meta !== null && initView !== undefined;
  useLayoutEffect(() => {
    const el = bar.current; if (!el) return;
    const ro = new ResizeObserver(() => setBarH(Math.ceil(el.getBoundingClientRect().height) + 12));
    ro.observe(el);
    return () => ro.disconnect();
  }, [full, loaded]); // the toolbar is mounted again on entering or leaving full screen

  // ------------------------------------------------------------------------------------------------ fit on resize
  // While the whole tree is on screen (it opened that way, or you pressed Fit), a bigger or smaller window or full screen
  // fits it again. Once you pan or zoom yourself, a resize leaves your view alone.
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    let t = 0, w = el.clientWidth, h = el.clientHeight;
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - w) < 40 && Math.abs(el.clientHeight - h) < 40) return;
      if (el.clientWidth < 900 && w >= 900) setPanel(false); // shrunk too far for the panel to sit beside the tree
      w = el.clientWidth; h = el.clientHeight;
      clearTimeout(t); t = window.setTimeout(() => { if (fitted.current) fitAll({ duration: 200 }); }, 150);
    });
    ro.observe(el);
    return () => { clearTimeout(t); ro.disconnect(); };
  }, [full, loaded, fitAll]);

  // ------------------------------------------------------------------------------------------------ full screen
  // The canvas moves to <body> and back, so React mounts it afresh: hand the keyboard back to it, stop the page behind
  // from scrolling, and let Esc leave full screen even when focus has wandered outside the canvas.
  useEffect(() => {
    const t = requestAnimationFrame(() => wrap.current?.focus({ preventScroll: true }));
    if (!full) return () => cancelAnimationFrame(t);
    const html = document.documentElement, before = html.style.overflow;
    html.style.overflow = "hidden";
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || wrap.current?.contains(e.target as HTMLElement)) return;
      if (document.querySelector("[role=dialog][data-state=open],[role=menu][data-state=open]")) return; // a menu or dialog closes first
      setFull(false);
    };
    window.addEventListener("keydown", esc);
    return () => { cancelAnimationFrame(t); html.style.overflow = before; window.removeEventListener("keydown", esc); };
  }, [full]);

  // ------------------------------------------------------------------------------------------------ keyboard
  const onKey = useCallback((e: React.KeyboardEvent) => {
    if (typing(e.target)) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    const one = sel.length === 1 && docRef.current?.nodes.some((n) => n.key === sel[0]) ? sel[0] : null;
    const hit = (fn: () => void) => { e.preventDefault(); fn(); };
    if (mod && k === "z" && !e.shiftKey) return hit(undo);
    if (mod && (k === "y" || (k === "z" && e.shiftKey))) return hit(redo);
    if (mod && k === "f") return hit(() => searchRef.current?.focus());
    if (mod && k === "a") return hit(() => { const d = docRef.current; if (d) setSel(d.nodes.filter((n) => !hidden.has(n.key)).map((n) => n.key)); });
    if (e.key === "Escape") {
      // Esc first clears what is selected; with nothing left to clear it leaves full screen
      const busy = sel.length || edge || focusKey || query || pending;
      return hit(() => { if (!busy && full) setFull(false); setSel([]); setEdge(null); setFocusKey(null); setQuery(""); setPending(null); });
    }
    if (e.shiftKey && (e.key === "!" || e.code === "Digit1")) return hit(() => fitAll({ duration: 300, maxZoom: 1 }));
    if (e.shiftKey && (e.key === "@" || e.code === "Digit2")) return hit(() => rf.fitView({ nodes: sel.map((id) => ({ id })), padding: 0.3, duration: 300, maxZoom: 1.4 }));
    if (!edit) return;
    if (!mod && k === "v") return hit(() => setTool("select"));
    if (!mod && k === "h") return hit(() => setTool("hand"));
    if (mod && k === "c") return hit(copy);
    if (mod && k === "v") return hit(paste);
    if (mod && k === "d") return hit(duplicate);
    if (e.key === "Delete" || e.key === "Backspace") return hit(() => (edge ? removeEdge(edge) : remove(sel.filter((s) => s !== ROOT))));
    if (e.key === "Tab" && (one || sel[0] === ROOT)) return hit(() => actions.addChild(one ?? ROOT));
    if (e.key === "Enter" && one) return hit(() => actions.addSibling(one));
  }, [sel, edge, focusKey, query, pending, full, edit, hidden, undo, redo, copy, paste, duplicate, remove, removeEdge, actions, rf, fitAll]);

  // eslint-disable-next-line react-hooks/refs -- the canvas actions read the doc ref only when they are called, never while drawing
  if (!doc || !meta || !ctx || initView === undefined) return <Skeleton className="h-[640px] w-full rounded-xl" />;
  const sb = status === "saved" ? { t: savedAt ? `Saved ${savedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "All changes saved", c: "text-fg-muted" }
    : status === "saving" ? { t: "Saving…", c: "text-fg-muted" } : status === "dirty" ? { t: "Unsaved changes", c: "text-fg-muted" }
      : status === "invalid" ? { t: `Fix ${errors.length} problem${errors.length === 1 ? "" : "s"} to save`, c: "text-warning" } : status === "conflict" ? { t: "Changed elsewhere", c: "text-danger" } : { t: "Not saved", c: "text-danger" };
  const oneBox = sel.length === 1 ? doc.nodes.find((n) => n.key === sel[0]) : undefined;
  const picked = doc.nodes.filter((n) => sel.includes(n.key));

  const view = (
    <Ctx.Provider value={ctx}>
      <section aria-label="Project hierarchy canvas" className={cn("org-canvas relative overflow-clip rounded-xl border border-line bg-app", full ? "fixed inset-0 z-[45] rounded-none" : "h-[calc(100dvh-210px)] min-h-[600px]")}
        ref={wrap} tabIndex={-1} onKeyDown={onKey}
        onPointerDown={(e) => { lastPointer.current = { x: e.clientX, y: e.clientY }; if (!typing(e.target) && document.activeElement !== wrap.current && !(document.activeElement as HTMLElement | null)?.closest?.(".org-canvas input,.org-canvas textarea")) wrap.current?.focus({ preventScroll: true }); }}
        onPointerDownCapture={() => { selBefore.current = sel; }}
        onWheel={(e) => { if (!full && !e.ctrlKey && !e.metaKey) { setWheelHint(true); clearTimeout(wheelT.current); wheelT.current = window.setTimeout(() => setWheelHint(false), 1400); } }}
        onPointerUp={(e) => { lastPointer.current = { x: e.clientX, y: e.clientY }; }}>
        <style>{`
          .org-canvas .react-flow__node.org-section{pointer-events:none!important}
          .org-canvas .react-flow__node.org-section .org-section-head,.org-canvas .react-flow__node.org-section .react-flow__resize-control{pointer-events:all}
          .org-canvas .react-flow__node{cursor:${tool === "hand" ? "grab" : "default"}}
          .org-canvas .react-flow__pane{cursor:${tool === "hand" ? "grab" : "default"}}
          .org-canvas .react-flow__edge.selected .react-flow__edge-path{filter:none}
          .org-canvas .react-flow__attribution{background:transparent;font-size:9px;opacity:.6}
        `}</style>

        {/* top toolbar */}
        <div ref={bar} className="absolute left-3 right-3 top-3 z-20 flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-xl border border-line bg-elevated p-1 shadow-md">
            <TB label="Select (V)" on={() => setTool("select")} active={tool === "select"}><MousePointer2 className="size-4" /></TB>
            <TB label="Hand: drag to move around (H, or hold Space)" on={() => setTool("hand")} active={tool === "hand"}><Hand className="size-4" /></TB>
            {edit && <>
              <Sep />
              <DropdownMenu>
                <DropdownMenuTrigger asChild><button type="button" className="flex h-8 items-center gap-1 rounded-lg px-2 text-small font-medium text-fg hover:bg-surface-2"><Plus className="size-4" />Add<ChevronDown className="size-3.5 text-fg-subtle" /></button></DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuLabel>{oneBox ? `Under ${title(oneBox, names)}` : `Under the ${(meta.project.kind ?? "project").toLowerCase()}`}</DropdownMenuLabel>
                  {KIND_ORDER.map((k) => { const I = KIND_ICON[k]; return <DropdownMenuItem key={k} onSelect={() => addBox(oneBox?.key ?? null, k)}><I className="size-4" />{KIND_LABEL[k]}</DropdownMenuItem>; })}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => addSection("section", picked.length ? picked : undefined)}><Frame className="size-4" />Section{picked.length ? " around the selection" : ""}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => addSection("note")}><StickyNote className="size-4" />Note</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><button type="button" className="flex h-8 items-center gap-1 rounded-lg px-2 text-small font-medium text-fg hover:bg-surface-2"><LayoutDashboard className="size-4" />Layout<ChevronDown className="size-3.5 text-fg-subtle" /></button></DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuLabel>Arrange the whole tree</DropdownMenuLabel>
                  {([["DOWN", "Top to bottom"], ["UP", "Bottom to top"], ["RIGHT", "Left to right"], ["LEFT", "Right to left"], ["RADIAL", "Radial"]] as [Direction, string][]).map(([d, l]) => (
                    <DropdownMenuItem key={d} onSelect={() => void runLayout(d)}>{l}{doc.settings.direction === d ? " ✓" : ""}</DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={!oneBox || !kidCount.get(oneBox.key)} onSelect={() => oneBox && void actions.tidy(oneBox.key)}>Tidy up the selected branch</DropdownMenuItem>
                  <DropdownMenuItem disabled={!prevLayout} onSelect={revertLayout}>Put the boxes back where they were</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => change((d) => ({ ...d, settings: { ...d.settings, autoArrange: !d.settings.autoArrange } }))}>Arrange automatically after each change{doc.settings.autoArrange ? " ✓" : ""}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => change((d) => ({ ...d, settings: { ...d.settings, snap: !d.settings.snap } }))}>Snap to grid{doc.settings.snap ? " ✓" : ""}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Sep />
              <TB label="Undo (Ctrl+Z)" on={undo} disabled={!hs.u}><Undo2 className="size-4" /></TB>
              <TB label="Redo (Ctrl+Shift+Z)" on={redo} disabled={!hs.r}><Redo2 className="size-4" /></TB>
            </>}
          </div>

          <div className="relative min-w-[200px] max-w-[320px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
            <Input ref={searchRef} value={query} onChange={(e) => { setQuery(e.target.value); setFocusKey(null); }} placeholder="Find a person, team or role…" aria-label="Find in the hierarchy"
              className="h-10 rounded-xl bg-elevated pl-8 pr-8 shadow-md" onKeyDown={(e) => { if (e.key === "Enter" && matches[0]) { focus(matches[0].key); setQuery(""); } if (e.key === "Escape") { setQuery(""); setFocusKey(null); } }} />
            {(query || focusKey) && <button type="button" aria-label="Clear the search" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-subtle hover:text-fg" onClick={() => { setQuery(""); setFocusKey(null); }}><X className="size-4" /></button>}
            {q && (
              <ul className="absolute left-0 right-0 top-11 max-h-72 overflow-y-auto rounded-xl border border-line bg-elevated p-1 shadow-lg" role="listbox" aria-label="Matches">
                {matches.length === 0 && <li className="px-2 py-1.5 text-small text-fg-muted">No match</li>}
                {matches.slice(0, 12).map((m) => {
                  const I = KIND_ICON[m.kind];
                  return (
                    <li key={m.key}><button type="button" role="option" aria-selected={false} onClick={() => { focus(m.key); setQuery(""); }} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-small hover:bg-surface-2">
                      <I className="size-4 shrink-0" style={{ color: accent(doc, m) }} /><span className="truncate font-medium">{title(m, names)}</span>
                      <span className="ml-auto truncate text-[11px] text-fg-subtle">{above(doc, m.key).slice(0, 2).map((k) => title(doc.nodes.find((n) => n.key === k)!, names)).join(" ‹ ") || "Project"}</span>
                    </button></li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
            {edit && (
              <span className={cn("flex items-center gap-1.5 rounded-lg bg-elevated/90 px-2 py-1 text-[12px] shadow-sm", sb.c)} role="status" aria-live="polite">
                <span className={cn("size-2 rounded-full", status === "saved" ? "bg-success" : status === "saving" || status === "dirty" ? "bg-warning animate-pulse" : "bg-danger")} />{sb.t}
                {status === "error" && <button type="button" className="ml-1 font-semibold underline" onClick={() => void save()} title={saveErr}>Retry</button>}
              </span>
            )}
            <div className="flex max-w-full flex-wrap items-center gap-0.5 rounded-xl border border-line bg-elevated p-1 shadow-md">
              <TB label="Zoom out" on={() => rf.zoomOut({ duration: 150 })}><Minus className="size-4" /></TB>
              <button type="button" className="h-8 min-w-12 rounded-lg px-1 text-[12px] font-medium tabular-nums hover:bg-surface-2" title="Zoom to 100%" onClick={() => rf.zoomTo(1, { duration: 200 })}>{Math.round(zoom * 100)}%</button>
              <TB label="Zoom in" on={() => rf.zoomIn({ duration: 150 })}><Plus className="size-4" /></TB>
              <TB label="Fit everything (Shift+1)" on={() => fitAll({ duration: 300, maxZoom: 1 })}><Expand className="size-4" /></TB>
              <TB label="Fit the selection (Shift+2)" on={() => rf.fitView({ nodes: sel.map((id) => ({ id })), padding: 0.3, duration: 300, maxZoom: 1.4 })} disabled={!sel.length}><Frame className="size-4" /></TB>
              <Sep />
              <TB label="Minimap" active={doc.settings.minimap} on={() => edit ? change((d) => ({ ...d, settings: { ...d.settings, minimap: !d.settings.minimap } })) : setDoc({ ...doc, settings: { ...doc.settings, minimap: !doc.settings.minimap } })}><MapIcon className="size-4" /></TB>
              <TB label="Version history" on={() => setVersions(true)}><HistoryIcon className="size-4" /></TB>
              <TB label="How to use the canvas" active={help} on={() => setHelp((h) => !h)}><CircleHelp className="size-4" /></TB>
              <TB label="Properties panel" active={panel} on={() => setPanel((p) => !p)}><PanelRight className="size-4" /></TB>
              <TB label={full ? "Exit full screen (Esc)" : "Full screen"} on={() => setFull((f) => !f)}>{full ? <Minimize className="size-4" /> : <Maximize className="size-4" />}</TB>
            </div>
          </div>
        </div>

        {(status === "conflict" || recovery) && (
          <div role="alert" className="absolute left-1/2 top-16 z-20 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-warning-line bg-warning-soft px-3 py-2 text-small shadow-lg">
            {status === "conflict" ? <>
              <span>Someone else changed this hierarchy since you opened it.</span>
              <Button size="sm" variant="secondary" onClick={() => { localStorage.removeItem(backupKey); void load(true); }}>Load their version</Button>
              <Button size="sm" onClick={() => void save(true)}>Keep mine</Button>
            </> : recovery && <>
              <span>Changes from {new Date(recovery.at).toLocaleString()} were not saved.</span>
              <Button size="sm" onClick={() => { commit(recovery.doc); setRecovery(null); }}>Restore them</Button>
              <Button size="sm" variant="ghost" onClick={() => { localStorage.removeItem(backupKey); setRecovery(null); }}>Discard</Button>
            </>}
          </div>
        )}

        <ReactFlow
          nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
          onConnect={onConnect} onNodeClick={onNodeClick} onConnectEnd={onConnectEnd} onNodeDragStart={onNodeDragStart} onNodeDragStop={onNodeDragStop} onMoveEnd={onMoveEnd} onMoveStart={(ev) => { if (ev) fitted.current = false; }}
          onPaneClick={() => { setSel([]); setEdge(null); setPending(null); }}
          connectionMode={ConnectionMode.Loose} connectionLineType={ConnectionLineType.SmoothStep} connectionLineStyle={{ stroke: "var(--color-primary)", strokeWidth: 2, strokeDasharray: "5 4" }}
          deleteKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={["Shift", "Meta", "Control"]} selectionMode={SelectionMode.Partial}
          panOnDrag={tool === "hand" ? true : [1, 2]} selectionOnDrag={tool === "select"} panActivationKeyCode="Space" zoomOnScroll={full} preventScrolling={full} zoomOnDoubleClick={false}
          nodesDraggable={edit && tool === "select"} nodesConnectable={edit} elementsSelectable={tool === "select"} elevateNodesOnSelect={false} elevateEdgesOnSelect
          colorMode={dark ? "dark" : "light"} minZoom={0.08} maxZoom={2.5} onlyRenderVisibleElements={doc.nodes.length > 250} defaultViewport={initView ?? { x: 0, y: 0, zoom: 1 }} fitView={!initView} fitViewOptions={{ padding: fitPad, maxZoom: 1 }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.3} color="var(--color-line-strong)" />
          {doc.settings.minimap && (
            <MiniMap pannable zoomable position="bottom-left" ariaLabel="Overview of the canvas" className="!rounded-lg !border !border-line !bg-elevated !shadow-md"
              nodeColor={(n) => (n.type === "root" ? "#1f2a44" : n.type === "section" ? "transparent" : accent(doc, doc.nodes.find((x) => x.key === n.id) ?? doc.nodes[0]))}
              nodeStrokeColor={(n) => (n.type === "section" ? "#94a3b8" : "transparent")} nodeBorderRadius={6} maskColor="rgba(31,42,68,0.08)" />
          )}
          <ViewportPortal>
            {guides.map((g, i) => (
              <div key={i} className="pointer-events-none absolute bg-[#e5487a]"
                style={g.x !== undefined ? { left: g.x, top: -100000, width: 1 / zoom, height: 200000 } : { top: g.y, left: -100000, height: 1 / zoom, width: 200000 }} />
            ))}
          </ViewportPortal>
        </ReactFlow>

        {doc.nodes.length === 0 && (
          <div className="absolute left-1/2 top-[58%] z-[5] w-[360px] -translate-x-1/2 rounded-xl border border-line bg-elevated p-4 text-center shadow-lg">
            {edit ? <>
              <p className="font-semibold">Start the {side === "customer" ? "customer side of the " : ""}hierarchy</p>
              <p className="mt-1 text-small text-fg-muted">Add the departments or teams first, then put people in them. You can also add people straight under the top card.</p>
              <div className="mt-3 flex justify-center gap-2">
                <Button size="sm" onClick={() => addBox(null, "department")}><Plus className="size-4" />Add a department</Button>
                <PeoplePicker people={people} placedIn={new Map()} linkedHere={new Set()} onAdd={(ids) => addPeople(null, ids)} align="center">
                  <Button size="sm" variant="secondary"><UserPlus className="size-4" />Add people</Button>
                </PeoplePicker>
              </div>
            </> : <p className="text-small text-fg-muted">No hierarchy yet.</p>}
          </div>
        )}
        {wheelHint && (
          <div className="pointer-events-none absolute inset-x-0 bottom-6 z-20 mx-auto w-fit rounded-lg bg-black/75 px-3 py-1.5 text-small text-white shadow-lg" role="status">
            Hold Ctrl and scroll to zoom, or open full screen
          </div>
        )}
        {help && <HelpCard top={barH} onClose={() => setHelp(false)} />}

        {panel && <Panel doc={doc} edit={edit} sel={sel} edge={edge} people={people} teams={teams} names={names} issues={issues} api={panelApi} onClose={() => setPanel(false)} top={barH} />}

        {pending && (
          <ConnectMenu doc={doc} pending={pending} names={names} onClose={() => setPending(null)}
            onHang={(child, parent) => { reparent(child, parent); setPending(null); }}
            onLink={(s, t, k) => { newLink(s, t, k); setPending(null); }}
            onCreate={(kind) => { const src = pending.source; addBox(src === ROOT ? null : src, kind, pending.at); setPending(null); }} />
        )}
        {del && <DeleteDialog doc={doc} keys={del.keys} names={names} onClose={() => setDel(null)} onDelete={(mode) => doRemove(del.keys, mode)} />}
        <Versions open={versions} onOpenChange={setVersions} url={url} side={side} edit={edit}
          onRestore={(snap) => { const { doc: r } = fromApi({ ...snap, can_edit: edit, project: meta.project } as CanvasOut); commit(r); setVersions(false); toast.success("That version is back on the canvas. It saves like any change, and Undo brings yours back.", { action: { label: "Undo", onClick: undo } }); }} />
      </section>
    </Ctx.Provider>
  );
  return full ? <>{createPortal(view, document.body)}<div className="h-[calc(100dvh-210px)] min-h-[600px] rounded-xl border border-dashed border-line" /></> : view;
}

/** What can be done and how, in plain words, with the keyboard shortcuts. */
function HelpCard({ onClose, top }: { onClose: () => void; top: number }) {
  const rows: [string, string][] = [
    ["Add a box under another", "Click the box, then Add sub-team (or press Tab)"],
    ["Add a box beside it", "Press Enter on a selected box"],
    ["Put people in a team", "Click the team, then Add people, tick several and Add"],
    ["Same person in two teams", "Click the person, then Also in team"],
    ["Rename", "Double-click the box, or edit Name on the right"],
    ["Move a box under another", "Change Reports to on the right, or drag the line's top end"],
    ["Link two boxes", "Drag from a dot on a box's edge onto the other box"],
    ["Select several", "Drag on empty canvas, or Shift + click"],
    ["Move around", "Hold Space and drag, drag with the right mouse button, or use the hand tool (H)"],
    ["Full screen", "The square button at the top right; Esc to come back"],
    ["Zoom", "Ctrl + mouse wheel (just the wheel in full screen), or Shift+1 to see everything"],
    ["Undo / redo", "Ctrl+Z / Ctrl+Shift+Z"],
    ["Find someone", "Ctrl+F, type, Enter"],
  ];
  return (
    <div role="dialog" aria-label="How to use the canvas" style={{ top: top + 4 }} className="absolute left-3 z-20 max-h-[calc(100%-90px)] w-[min(380px,calc(100%-24px))] overflow-y-auto rounded-xl border border-line bg-elevated p-3 shadow-xl">
      <div className="mb-2 flex items-center justify-between"><p className="font-semibold">How to use the canvas</p>
        <button type="button" aria-label="Close" onClick={onClose} className="rounded p-1 text-fg-muted hover:bg-surface-2"><X className="size-4" /></button></div>
      <dl className="divide-y divide-line text-[12px]">
        {rows.map(([a, b]) => <div key={a} className="grid grid-cols-[140px_1fr] gap-2 py-1.5"><dt className="font-medium">{a}</dt><dd className="text-fg-muted">{b}</dd></div>)}
      </dl>
      <p className="mt-2 text-[11px] text-fg-subtle">Every change saves by itself. Version history keeps earlier states.</p>
    </div>
  );
}

const Sep = () => <span className="mx-0.5 h-5 w-px bg-line" aria-hidden="true" />;
function TB({ label, on, children, active, disabled }: { label: string; on: () => void; children: React.ReactNode; active?: boolean; disabled?: boolean }) {
  return (
    <Tooltip content={label}>
      <button type="button" aria-label={label} aria-pressed={active} disabled={disabled} onClick={on}
        className={cn("grid size-8 place-items-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent", active && "bg-brand-soft text-primary")}>
        {children}
      </button>
    </Tooltip>
  );
}

/** After dragging from one box to another: what the connection means. Dragged onto empty canvas: what to add there. */
function ConnectMenu({ doc, pending, names, onClose, onHang, onLink, onCreate }: {
  doc: Doc; pending: { source: string; target: string | null; x: number; y: number }; names: Map<string, string>; onClose: () => void;
  onHang: (child: string, parent: string | null) => void; onLink: (s: string, t: string, k: LinkKind) => void; onCreate: (k: NodeKind) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const out = (e: PointerEvent) => { if (!ref.current?.contains(e.target as HTMLElement)) onClose(); };
    const t = setTimeout(() => window.addEventListener("pointerdown", out), 0);
    return () => { clearTimeout(t); window.removeEventListener("pointerdown", out); };
  }, [onClose]);
  const name = (k: string) => (k === ROOT ? "the project" : title(doc.nodes.find((n) => n.key === k)!, names));
  const style = { left: Math.min(pending.x + 8, window.innerWidth - 290), top: Math.min(pending.y + 8, window.innerHeight - 380) };
  const item = "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-small hover:bg-surface-2";
  if (!pending.target) {
    const parentKind = pending.source === ROOT ? "root" : doc.nodes.find((n) => n.key === pending.source)?.kind ?? "team";
    return (
      <div ref={ref} role="menu" aria-label="Add a box here" className="fixed z-[70] w-64 rounded-xl border border-line bg-elevated p-1 shadow-xl" style={style}>
        <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">Add under {name(pending.source)}</p>
        {KIND_ORDER.map((k) => { const I = KIND_ICON[k]; return <button key={k} type="button" role="menuitem" className={item} onClick={() => onCreate(k)}><I className="mt-0.5 size-4" />{KIND_LABEL[k]}{k === childKind(parentKind) ? <span className="ml-auto text-[10px] text-fg-subtle">suggested</span> : null}</button>; })}
      </div>
    );
  }
  const s = pending.source, t = pending.target;
  const sb = doc.nodes.find((n) => n.key === s), tb = doc.nodes.find((n) => n.key === t);
  const opts: { label: string; hint: string; on: () => void; disabled?: boolean }[] = [];
  if (t !== ROOT) opts.push({ label: `Put ${name(t)} under ${name(s)}`, hint: "Hierarchy: escalation, access and management follow it.", on: () => onHang(t, s === ROOT ? null : s), disabled: s !== ROOT && below(doc, t).has(s) });
  if (s !== ROOT && t !== ROOT && sb && tb) {
    for (const k of LINK_KINDS) {
      if (k === "membership") {
        const person = sb.user_id && !tb.user_id ? [s, t] : tb.user_id && !sb.user_id ? [t, s] : null;
        if (person) opts.push({ label: `${name(person[0])} is a member of ${name(person[1])}`, hint: LINK_HINT.membership, on: () => onLink(person[0], person[1], "membership") });
        continue;
      }
      opts.push({ label: LINK_LABEL[k], hint: LINK_HINT[k], on: () => onLink(s, t, k) });
    }
  }
  return (
    <div ref={ref} role="menu" aria-label="What is this connection?" className="fixed z-[70] max-h-[380px] w-72 overflow-y-auto rounded-xl border border-line bg-elevated p-1 shadow-xl" style={style}>
      <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">{name(s)} → {name(t)}</p>
      {opts.map((o, i) => (
        <button key={i} type="button" role="menuitem" disabled={o.disabled} className={cn(item, "flex-col gap-0 disabled:opacity-40", i === 0 && t !== ROOT && "border-b border-line")} onClick={o.on}>
          <span className="font-medium">{o.label}</span><span className="text-[11px] text-fg-muted">{o.hint}</span>
        </button>
      ))}
    </div>
  );
}

function DeleteDialog({ doc, keys, names, onClose, onDelete }: { doc: Doc; keys: string[]; names: Map<string, string>; onClose: () => void; onDelete: (m: "branch" | "lift") => void }) {
  const boxes = keys.filter((k) => doc.nodes.some((n) => n.key === k));
  const all = new Set(boxes); boxes.forEach((k) => below(doc, k).forEach((x) => all.add(x)));
  const under = all.size - boxes.length;
  const people = doc.nodes.filter((n) => all.has(n.key) && n.user_id).length;
  const links = doc.links.filter((l) => all.has(l.source) || all.has(l.target)).length;
  const first = doc.nodes.find((n) => n.key === boxes[0]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={boxes.length === 1 && first ? `Delete ${title(first, names)}?` : `Delete ${boxes.length} boxes?`} description="Choose what happens to the boxes under it.">
        <ul className="mb-4 list-disc space-y-1 pl-5 text-small text-fg-muted">
          <li>{under} box{under === 1 ? "" : "es"} sit under {boxes.length === 1 ? "it" : "them"}{people ? `, with ${people} ${people === 1 ? "person" : "people"} in the branch` : ""}.</li>
          <li>People taken out of the tree are no longer escalated to or managed through it. Their access to the project stays.</li>
          {links > 0 && <li>{links} relationship{links === 1 ? "" : "s"} to the deleted boxes will go too.</li>}
          <li>You can undo this, and every earlier state is kept in Version history.</li>
        </ul>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="secondary" onClick={() => onDelete("lift")}>Delete only {boxes.length === 1 ? "this box" : "these boxes"}: move the rest up</Button>
          <Button variant="danger" onClick={() => onDelete("branch")}>Delete the whole branch ({all.size})</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Versions({ open, onOpenChange, url, side, edit, onRestore }: { open: boolean; onOpenChange: (o: boolean) => void; url: string; side: Side; edit: boolean; onRestore: (snap: Record<string, unknown>) => void }) {
  const toast = useToast();
  const [items, setItems] = useState<Version[] | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<{ items: Version[] }>(`${url}/versions?side=${side}`).then((r) => setItems(r.items)).catch(() => setItems([])), [url, side]);
  useEffect(() => { if (open) void load(); }, [open, load]);
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Version history" description="The hierarchy as it was before each change to the tree, plus versions you saved by name.">
      {edit && (
        <form className="mb-4 flex gap-2" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true);
          try { await api(`${url}/versions?side=${side}`, { method: "POST", body: { label: label.trim() || null } }); setLabel(""); toast.success("Version saved."); void load(); }
          catch (er) { toast.error(er instanceof Error ? er.message : "Could not save the version"); } finally { setBusy(false); }
        }}>
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name this version, e.g. Before go-live" aria-label="Version name" className="h-9" />
          <Button size="sm" type="submit" loading={busy}><FileStack className="size-4" />Save</Button>
        </form>
      )}
      {!items ? <Skeleton className="h-40 w-full" /> : items.length === 0 ? <p className="text-small text-fg-muted">No versions yet. One is kept automatically before each change to the tree.</p> : (
        <ul className="space-y-2">
          {items.map((v) => (
            <li key={v.id} className="rounded-lg border border-line p-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-small font-medium">{v.label ?? "Automatic"}</p>
                  <p className="text-[11px] text-fg-muted">{new Date(v.created_at).toLocaleString()}{v.by ? ` · ${v.by}` : ""}</p>
                  {v.summary && <p className="text-[11px] text-fg-subtle">{v.summary.boxes} boxes · {v.summary.people} people · {v.summary.links} links · {v.summary.sections} sections</p>}
                </div>
                {edit && <Button size="sm" variant="secondary" onClick={async () => {
                  try { const r = await api<{ snapshot: Record<string, unknown> }>(`${url}/versions/${v.id}`); onRestore(r.snapshot); }
                  catch (er) { toast.error(er instanceof Error ? er.message : "Could not open the version"); }
                }}>Restore</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Drawer>
  );
}
