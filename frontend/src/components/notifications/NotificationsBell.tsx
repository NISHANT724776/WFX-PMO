"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

/** Header icon: how many notifications are unread. Opens the Notifications page. */
export default function NotificationsBell() {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    const load = () => api<{ unread: number }>("/notifications/unread-count", { background: true }).then((r) => setN(r.unread)).catch(() => setN(null));
    void load();
    const id = setInterval(load, 60000);
    const onRead = () => void load();
    window.addEventListener("wfx:notifications-read", onRead);
    return () => { clearInterval(id); window.removeEventListener("wfx:notifications-read", onRead); };
  }, []);
  if (n === null) return null;
  return (
    <Link href="/notifications" aria-label={n ? `Notifications: ${n} unread` : "Notifications"} title="Notifications" className="relative grid size-11 place-items-center rounded-full text-slate-600 transition-colors hover:bg-brand/[0.07] hover:text-slate-900">
      <Bell size={17} aria-hidden="true" />
      {n > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--orange)] px-1 text-[10px] font-semibold text-primary">{n > 9 ? "9+" : n}</span>}
    </Link>
  );
}
