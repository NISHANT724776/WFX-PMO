"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { api } from "@/lib/api";
import { RadarList, type Radar } from "./parts";

type Alerts = { count: number; items: Radar[]; red: number; amber: number };

/** Header bell: high and medium risk-radar signals across the user's projects. Refreshes when opened and every few minutes. */
export default function AlertsBell() {
  const [a, setA] = useState<Alerts | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const load = () => api<Alerts>("/insights/alerts", { background: true }).then(setA).catch(() => setA(null));
  useEffect(() => { void load(); const id = setInterval(load, 300000); return () => clearInterval(id); }, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (!a) return null;
  return (
    <div ref={box} className="relative">
      <button onClick={() => { setOpen((o) => !o); if (!open) void load(); }} aria-label={`Alerts: ${a.count} high priority`} aria-expanded={open} title="Alerts" className="relative grid size-11 place-items-center rounded-full text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900">
        <Icon name="alert" size={17} />
        {a.count > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">{a.count > 9 ? "9+" : a.count}</span>}
      </button>
      {open && (
        <div className="wfx-enter absolute right-0 top-full z-50 mt-2 w-[min(24rem,90vw)] rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold text-blue-950">Alerts</h3><span className="text-[11px] text-slate-500">{a.red} off track · {a.amber} at risk</span></div>
          <div className="max-h-[60vh] overflow-y-auto" onClick={() => setOpen(false)}><RadarList items={a.items} empty="All clear. No alerts." /></div>
        </div>
      )}
    </div>
  );
}
