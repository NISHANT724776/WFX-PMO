"use client";

import { CheckCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { radarHref, type Radar } from "./parts";

type Alerts = { count: number; items: Radar[]; red: number; amber: number };
const SEV = { high: "bg-danger-soft text-danger", medium: "bg-warning-soft text-warning", low: "bg-info-soft text-primary" } as const;
const SEEN = "wfx_alerts_seen";
// an alert is the same alert until its number changes, so a growing problem shows up as unread again
const keyOf = (r: Radar) => `${r.project_id}:${r.id}:${r.count}`;
const readSeen = (): string[] => { try { const v = JSON.parse(window.localStorage.getItem(SEEN) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const writeSeen = (v: string[]) => { try { window.localStorage.setItem(SEEN, JSON.stringify(v.slice(-400))); } catch { /* the read marks are a convenience */ } };

/** Header alerts: the risk-radar signals across your projects, each marked read or unread. The number is how many you have not looked at yet. */
export default function AlertsBell() {
  const [a, setA] = useState<Alerts | null>(null);
  const [seen, setSeen] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(() => api<Alerts>("/insights/alerts", { background: true }).then(setA).catch(() => setA(null)), []);
  useEffect(() => { setSeen(readSeen()); void load(); const id = setInterval(load, 300000); return () => clearInterval(id); }, [load]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (!a) return null;
  const unread = a.items.filter((r) => !seen.includes(keyOf(r))).length;
  const mark = (keys: string[]) => { const next = [...new Set([...seen, ...keys])]; setSeen(next); writeSeen(next); };
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => { setOpen((o) => !o); if (!open) void load(); }} aria-haspopup="dialog" aria-label={unread ? `Alerts: ${unread} unread` : "Alerts"} aria-expanded={open} title="Alerts" className="relative grid size-11 place-items-center rounded-full text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:shadow-glow">
        <Icon name="alert" size={17} />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-danger-solid px-1 text-[10px] font-semibold text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="Alerts" className="wfx-enter absolute right-0 top-full z-50 mt-2 w-[min(26rem,92vw)] overflow-hidden rounded-card border border-line bg-elevated shadow-modal">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div><h3 className="text-body font-semibold text-fg">Alerts <span className="ml-1 text-caption font-normal text-fg-muted">{unread} unread</span></h3><p className="text-caption text-fg-muted">{a.red} off track · {a.amber} at risk</p></div>
            <button type="button" onClick={() => mark(a.items.map(keyOf))} disabled={!unread} className="inline-flex items-center gap-1 rounded-ctl px-2 py-1 text-small font-medium text-primary hover:bg-surface-2 disabled:opacity-40"><CheckCheck className="size-4" aria-hidden="true" />Mark all read</button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {a.items.length === 0 ? <p className="px-4 py-8 text-center text-small text-fg-muted">All clear. No alerts.</p> : (
              <ul className="divide-y divide-line">
                {a.items.map((r) => {
                  const isRead = seen.includes(keyOf(r));
                  return (
                    <li key={keyOf(r)}>
                      <Link href={radarHref(r)} onClick={() => { mark([keyOf(r)]); setOpen(false); }} className={cn("flex items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-2", !isRead && "bg-danger-soft/40")}>
                        <span aria-hidden="true" className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", isRead ? "bg-line-strong" : "bg-danger-solid")} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2"><span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide", SEV[r.severity])}>{r.severity}</span><span className={cn("truncate text-small text-fg", !isRead && "font-semibold")}>{r.title}</span></span>
                          <span className="mt-0.5 block text-caption text-fg-muted"><b className="font-medium text-fg-muted">{r.project}</b> · {r.detail}</span>
                          <span className="mt-0.5 block text-caption text-fg-subtle">{isRead ? "read" : "unread"}</span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
