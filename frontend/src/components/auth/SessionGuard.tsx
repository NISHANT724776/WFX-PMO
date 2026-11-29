"use client";

import { Clock } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { api } from "@/lib/api";
import { type SessionInfo, useAuth } from "@/lib/auth";

const WARN_SECONDS = 120;
const ACTIVITY = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s % 60)).padStart(2, "0")}`;

/** Mirrors the server's idle and absolute limits. Activity moves the idle deadline (and tells the server, at most once a minute);
 *  two minutes before the end a countdown asks whether to stay. At zero the person is signed out and sent to the sign-in page. */
export default function SessionGuard() {
  const { me, setSession, logout } = useAuth();
  const sess = me?.session ?? null;
  const [left, setLeft] = useState<number | null>(null);
  const idleAt = useRef(0);   // client clock, ms
  const absAt = useRef(0);
  const idleMs = useRef(30 * 60_000);
  const lastPing = useRef(0);
  const warning = useRef(false);

  const adopt = useCallback((s: SessionInfo) => {
    const skew = Date.now() - new Date(s.server_time).getTime();
    idleMs.current = s.idle_minutes * 60_000;
    idleAt.current = new Date(s.idle_expires_at).getTime() + skew;
    absAt.current = new Date(s.absolute_expires_at).getTime() + skew;
  }, []);

  useEffect(() => { if (sess) adopt(sess); }, [sess?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const stay = useCallback(async () => {
    try { const s = await api<SessionInfo>("/auth/keepalive", { method: "POST" }); adopt(s); setSession(s); lastPing.current = Date.now(); warning.current = false; setLeft(null); }
    catch { /* a 401 here signs the person out through the shared handler */ }
  }, [adopt, setSession]);

  useEffect(() => {
    if (!sess) return;
    const onActivity = () => {
      if (warning.current) return; // while the countdown is up, only the buttons count
      const now = Date.now();
      idleAt.current = now + idleMs.current;
      if (now - lastPing.current > 60_000) { // tell the server so its idle clock moves too
        lastPing.current = now;
        void api<SessionInfo>("/auth/keepalive", { method: "POST" }).then(adopt).catch(() => {});
      }
    };
    ACTIVITY.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
    const tick = window.setInterval(() => {
      const remaining = Math.floor((Math.min(idleAt.current, absAt.current) - Date.now()) / 1000);
      if (remaining <= 0) { warning.current = false; setLeft(null); void logout(Date.now() >= absAt.current ? "session_expired" : "idle"); return; }
      warning.current = remaining <= WARN_SECONDS;
      setLeft(remaining <= WARN_SECONDS ? remaining : null);
    }, 1000);
    // coming back to the tab: ask the server where things stand (also notices a session ended elsewhere)
    const visible = () => { if (document.visibilityState === "visible") void api<SessionInfo>("/auth/session", { background: true }).then((s) => { if (!warning.current) adopt(s); }).catch(() => {}); };
    document.addEventListener("visibilitychange", visible);
    return () => { ACTIVITY.forEach((e) => window.removeEventListener(e, onActivity)); window.clearInterval(tick); document.removeEventListener("visibilitychange", visible); };
  }, [sess?.id, adopt, logout]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog open={left !== null} onOpenChange={() => { /* only the buttons close it */ }}>
      <DialogContent title="Still there?" description="For your security you are signed out after a period of inactivity." hideClose className="max-w-sm">
        <div className="flex flex-col items-center gap-4 py-2 text-center">
          <span className="grid size-14 place-items-center rounded-full bg-warning-soft text-warning"><Clock className="size-7" aria-hidden="true" /></span>
          <p className="text-body text-fg-muted">You will be signed out in</p>
          <p className="text-display font-semibold tabular text-fg" role="timer" aria-live="off">{mmss(left ?? 0)}</p>
          <p className="sr-only" role="status" aria-live="polite">{left !== null && left % 30 === 0 ? `${left} seconds left` : ""}</p>
        </div>
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => void logout("logout")}>Log out</Button>
          <Button className="flex-1" onClick={() => void stay()}>Stay signed in</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
