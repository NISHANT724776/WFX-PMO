"use client";

import { useEffect } from "react";
import { api } from "@/lib/api";

/**
 * Every table in the app gets draggable column headings: grab a heading with the cursor and drop it where you want it. The order is saved per person
 * (and per table) in their preferences, so it is the same next time. Shift + double-click a heading to go back to the original order.
 * Columns with no heading text (selectors, action buttons) stay where they are. Tables that already manage their own columns are left alone.
 */
const hash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); };
const pathKey = () => `${location.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "_").replace(/[^A-Za-z0-9]+/g, "-")}${new URLSearchParams(location.search).get("tab") ?? ""}`.slice(0, 60);

type Info = { key: string; orig: string[]; saved: string[] | null; ready: boolean };
const labelOf = (c: HTMLTableCellElement) => (c.dataset.label ?? c.textContent ?? "").replace(/\s+/g, " ").trim();

function headerCells(t: HTMLTableElement): HTMLTableCellElement[] | null {
  const row = t.tHead?.rows[0] ?? Array.from(t.rows).find((r) => r.cells.length > 1 && Array.from(r.cells).every((c) => c.tagName === "TH"));
  if (!row) return null;
  const cells = Array.from(row.cells);
  return cells.some((c) => c.colSpan > 1) ? null : cells;
}
function movable(cells: HTMLTableCellElement[]): number[] {
  const labels = cells.map(labelOf);
  return labels.flatMap((l, i) => (l && labels.indexOf(l) === labels.lastIndexOf(l) && !cells[i].querySelector("input,select") ? [i] : []));
}

/** Puts the columns in the wanted order (labels first to last); rows that do not line up with the heading are left alone. */
function apply(t: HTMLTableElement, order: string[]) {
  const head = headerCells(t);
  if (!head) return;
  const mv = movable(head);
  if (mv.length < 2) return;
  const byLabel = new Map(mv.map((i) => [labelOf(head[i]), i] as const));
  const wanted = [...order.filter((l) => byLabel.has(l)), ...mv.map((i) => labelOf(head[i])).filter((l) => !order.includes(l))];
  const from = wanted.map((l) => byLabel.get(l)!); // for each movable slot, the column that should sit there
  Array.from(t.rows).forEach((row) => {
    const cells = Array.from(row.cells);
    if (cells.length !== head.length || cells.some((c) => c.colSpan > 1)) return;
    const next = cells.slice();
    mv.forEach((slot, k) => { next[slot] = cells[from[k]]; });
    if (next.some((c, i) => c !== cells[i])) row.append(...next);
  });
}

export default function TableColumns() {
  useEffect(() => {
    const infos = new WeakMap<HTMLTableElement, Info>();
    let drag: { table: HTMLTableElement; label: string } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => document.querySelectorAll(".col-drop-left,.col-drop-right,.col-dragging").forEach((e) => e.classList.remove("col-drop-left", "col-drop-right", "col-dragging"));

    const order = (t: HTMLTableElement): string[] => { const h = headerCells(t); return h ? movable(h).map((i) => labelOf(h[i])) : []; };
    const save = (info: Info, value: string[] | null) => { info.saved = value; void api(`/prefs/${info.key}`, { method: "PUT", body: { value } }).catch(() => {}); };

    function setup(t: HTMLTableElement) {
      if (t.dataset.colorder === "off" || t.closest("[data-no-colorder]")) return;
      const head = headerCells(t);
      if (!head || head.some((c) => c.getAttribute("draggable") === "true" && !c.dataset.colmove)) return; // it already moves its own columns
      const mv = movable(head);
      if (mv.length < 2) return;
      let info = infos.get(t);
      if (!info) {
        info = { key: `cols.${pathKey()}.${hash(mv.map((i) => labelOf(head[i])).join("|"))}`, orig: mv.map((i) => labelOf(head[i])), saved: null, ready: false };
        infos.set(t, info);
        const mine = info;
        api<{ value: string[] | null }>(`/prefs/${mine.key}`).then((r) => { mine.saved = Array.isArray(r.value) ? r.value : null; }).catch(() => {}).finally(() => { mine.ready = true; if (mine.saved) apply(t, mine.saved); });
      } else if (info.saved) apply(t, info.saved);
      mv.forEach((i) => { const c = head[i]; if (!c.dataset.colmove) { c.dataset.colmove = "1"; c.draggable = true; c.title = c.title || "Drag to move this column. Shift + double-click to restore the original order."; } });
    }
    const scan = () => document.querySelectorAll("table").forEach((t) => setup(t as HTMLTableElement));
    const queue = () => { clearTimeout(timer); timer = setTimeout(scan, 150); };
    scan();
    const obs = new MutationObserver(queue);
    obs.observe(document.body, { childList: true, subtree: true });

    const th = (e: Event) => (e.target instanceof Element ? (e.target.closest("th[data-colmove]") as HTMLTableCellElement | null) : null);
    const onStart = (e: DragEvent) => {
      const c = th(e); if (!c) return;
      const t = c.closest("table") as HTMLTableElement;
      drag = { table: t, label: labelOf(c) };
      c.classList.add("col-dragging");
      e.dataTransfer?.setData("text/plain", labelOf(c));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    };
    const onOver = (e: DragEvent) => {
      const c = th(e); if (!c || !drag || c.closest("table") !== drag.table) return;
      e.preventDefault();
      document.querySelectorAll(".col-drop-left,.col-drop-right").forEach((x) => x.classList.remove("col-drop-left", "col-drop-right"));
      const r = c.getBoundingClientRect();
      c.classList.add(e.clientX < r.left + r.width / 2 ? "col-drop-left" : "col-drop-right");
    };
    const onDrop = (e: DragEvent) => {
      const c = th(e); if (!c || !drag || c.closest("table") !== drag.table) { clear(); drag = null; return; }
      e.preventDefault();
      const t = drag.table, info = infos.get(t), to = labelOf(c), r = c.getBoundingClientRect(), after = e.clientX >= r.left + r.width / 2;
      if (info && to !== drag.label) {
        const cur = order(t).filter((l) => l !== drag!.label);
        cur.splice(cur.indexOf(to) + (after ? 1 : 0), 0, drag.label);
        apply(t, cur);
        save(info, order(t));
      }
      clear(); drag = null;
    };
    const onEnd = () => { clear(); drag = null; };
    const onDbl = (e: MouseEvent) => {
      const c = th(e); if (!c || !e.shiftKey) return;
      const t = c.closest("table") as HTMLTableElement, info = infos.get(t);
      if (info) { apply(t, info.orig); save(info, null); }
    };
    document.addEventListener("dragstart", onStart); document.addEventListener("dragover", onOver); document.addEventListener("drop", onDrop); document.addEventListener("dragend", onEnd); document.addEventListener("dblclick", onDbl);
    return () => { obs.disconnect(); clearTimeout(timer); document.removeEventListener("dragstart", onStart); document.removeEventListener("dragover", onOver); document.removeEventListener("drop", onDrop); document.removeEventListener("dragend", onEnd); document.removeEventListener("dblclick", onDbl); };
  }, []);
  return null;
}
