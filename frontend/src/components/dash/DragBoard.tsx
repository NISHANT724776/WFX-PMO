"use client";

import { GripVertical } from "lucide-react";
import { Children, isValidElement, useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";

const read = (k: string): string[] => { try { const v = JSON.parse(window.localStorage.getItem(k) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };
const write = (k: string, v: string[]) => { try { window.localStorage.setItem(k, JSON.stringify(v)); } catch { /* the order is a convenience */ } };

/**
 * Widgets laid out like bricks (columns), so a short card never leaves a hole beside a tall one. Each widget can be dragged by its grip to a new place
 * (or moved with the arrow keys on the grip), and the order is remembered per board on this device. Give every child a unique key.
 */
export default function DragBoard({ id, cols = "lg:columns-2", children }: { id: string; cols?: string; children: React.ReactNode }) {
  const key = `wfx_board_${id}`;
  const kids = useMemo(() => Children.toArray(children).filter(isValidElement).map((el) => ({ id: String(el.key ?? "").replace(/^\.\$/, ""), el })), [children]);
  const [order, setOrder] = useState<string[]>([]);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => { setOrder(read(key)); }, [key]);

  const ids = kids.map((k) => k.id);
  const sorted = [...kids].sort((a, b) => { const ia = order.indexOf(a.id), ib = order.indexOf(b.id); return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || ids.indexOf(a.id) - ids.indexOf(b.id); });
  const current = sorted.map((k) => k.id);
  const move = (from: string, to: string) => {
    if (from === to) return;
    const next = current.filter((x) => x !== from);
    next.splice(next.indexOf(to) + (current.indexOf(from) < current.indexOf(to) ? 1 : 0), 0, from);
    setOrder(next); write(key, next);
  };
  const nudge = (idv: string, d: number) => {
    const i = current.indexOf(idv), j = i + d;
    if (j < 0 || j >= current.length) return;
    const next = [...current]; [next[i], next[j]] = [next[j], next[i]];
    setOrder(next); write(key, next);
  };

  return (
    <div className={cn("columns-1 gap-4", cols)}>
      {sorted.map((k) => (
        <div key={k.id} draggable={armed === k.id}
          onDragStart={(e) => { setDrag(k.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", k.id); }}
          onDragEnd={() => { setDrag(null); setOver(null); setArmed(null); }}
          onDragOver={(e) => { if (drag && drag !== k.id) { e.preventDefault(); setOver(k.id); } }}
          onDrop={(e) => { e.preventDefault(); if (drag) move(drag, k.id); setDrag(null); setOver(null); setArmed(null); }}
          className={cn("group relative mb-4 break-inside-avoid transition-opacity", drag === k.id && "opacity-40", over === k.id && "rounded-card ring-2 ring-brand")}>
          <button type="button" aria-label="Move this widget (drag it, or use the arrow keys)" title="Drag to move"
            onPointerDown={() => setArmed(k.id)}
            onPointerUp={() => { if (!drag) setArmed(null); }}
            onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); nudge(k.id, -1); } else if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); nudge(k.id, 1); } }}
            className="absolute right-2 top-2 z-10 grid size-7 cursor-grab place-items-center rounded-md text-fg-subtle opacity-0 transition-opacity hover:bg-surface-2 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 active:cursor-grabbing print:hidden">
            <GripVertical className="size-4" aria-hidden="true" />
          </button>
          {k.el}
        </div>
      ))}
    </div>
  );
}
