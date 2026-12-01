"use client";

import { Bell, CheckCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

type N = { id: string; kind: string; title: string; body: string | null; link: string | null; project_id: string | null; created_at: string; read: boolean };
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

/** Header bell: the unread count, and a pop-up with your latest notifications. Click one to read it and go to what it is about; unread ones are marked. */
export default function NotificationsBell() {
  const router = useRouter();
  const [unread, setUnread] = useState<number | null>(null);
  const [items, setItems] = useState<N[] | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const count = useCallback(() => api<{ unread: number }>("/notifications/unread-count", { background: true }).then((r) => setUnread(r.unread)).catch(() => setUnread(null)), []);
  const load = useCallback(() => api<{ items: N[]; unread: number }>("/notifications?size=15", { background: true }).then((r) => { setItems(r.items); setUnread(r.unread); }).catch(() => setItems([])), []);
  useEffect(() => {
    void count();
    const id = setInterval(() => void (open ? load() : count()), 30000);
    const onRead = () => void (open ? load() : count());
    window.addEventListener("wfx:notifications-read", onRead);
    return () => { clearInterval(id); window.removeEventListener("wfx:notifications-read", onRead); };
  }, [count, load, open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  async function go(n: N) {
    setOpen(false);
    if (!n.read) { setItems((l) => (l ?? []).map((x) => (x.id === n.id ? { ...x, read: true } : x))); setUnread((u) => Math.max(0, (u ?? 1) - 1)); api(`/notifications/${n.id}/read`, { method: "POST" }).then(() => window.dispatchEvent(new Event("wfx:notifications-read"))).catch(() => {}); }
    if (n.link) router.push(n.link);
  }
  async function readAll() {
    setItems((l) => (l ?? []).map((x) => ({ ...x, read: true }))); setUnread(0);
    await api("/notifications/read-all", { method: "POST" }).catch(() => {});
    window.dispatchEvent(new Event("wfx:notifications-read"));
  }

  if (unread === null) return null;
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => { setOpen((o) => !o); if (!open) void load(); }} aria-haspopup="dialog" aria-expanded={open} aria-label={unread ? `Notifications: ${unread} unread` : "Notifications"} title="Notifications"
        className="relative grid size-11 place-items-center rounded-full text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:shadow-glow">
        <Bell size={17} aria-hidden="true" />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--orange)] px-1 text-[10px] font-semibold text-primary">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="Notifications" className="wfx-enter absolute right-0 top-full z-50 mt-2 w-[min(26rem,92vw)] overflow-hidden rounded-card border border-line bg-elevated shadow-modal">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h3 className="text-body font-semibold text-fg">Notifications <span className="ml-1 text-caption font-normal text-fg-muted">{unread} unread</span></h3>
            <button type="button" onClick={() => void readAll()} disabled={!unread} className="inline-flex items-center gap-1 rounded-ctl px-2 py-1 text-small font-medium text-primary hover:bg-surface-2 disabled:opacity-40"><CheckCheck className="size-4" aria-hidden="true" />Mark all read</button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {items === null ? <p className="px-4 py-6 text-center text-small text-fg-muted">Loading…</p> : items.length === 0 ? <p className="px-4 py-8 text-center text-small text-fg-muted">You have no notifications.</p> : (
              <ul className="divide-y divide-line">
                {items.map((n) => (
                  <li key={n.id}>
                    <button type="button" onClick={() => void go(n)} className={cn("flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2", !n.read && "bg-brand-soft/50")}>
                      <span aria-hidden="true" className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", n.read ? "bg-line-strong" : "bg-brand")} />
                      <span className="min-w-0 flex-1">
                        <span className={cn("block text-small leading-snug text-fg", !n.read && "font-semibold")}>{n.title}</span>
                        {n.body && <span className="mt-0.5 line-clamp-2 block text-caption text-fg-muted">{n.body}</span>}
                        <span className="mt-0.5 block text-caption text-fg-subtle">{ago(n.created_at)}{n.read ? " · read" : " · unread"}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="border-t border-line px-4 py-2 text-center"><Link href="/notifications" onClick={() => setOpen(false)} className="text-small font-medium text-primary hover:underline">See all notifications</Link></div>
        </div>
      )}
    </div>
  );
}
