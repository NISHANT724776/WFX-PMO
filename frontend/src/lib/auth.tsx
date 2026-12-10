"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, onAuthEvent, type SignOutReason } from "./api";

export type SessionInfo = { id: string; idle_expires_at: string; idle_minutes: number; absolute_expires_at: string; remember: boolean; server_time: string };
export type Me = {
  id: string;
  email: string;
  full_name: string;
  role: string;
  is_global_scope: boolean;
  permissions: string[];
  account_type: "admin" | "internal" | "customer" | "partner";
  designation: string | null;
  customer_id: string | null;
  customer: { id: string; name: string } | null;
  is_customer_admin: boolean;
  /** full access, Administration included: an admin account, or on the product team */
  is_admin?: boolean;
  in_product_team?: boolean;
  status: string;
  must_change_password: boolean;
  last_login_at: string | null;
  mfa: { enabled: boolean; required: boolean; must_enroll: boolean };
  session: SessionInfo | null;
};

export type Gate = "password_change_required" | "mfa_enrollment_required" | null;
export type LoginResult = { mfaTicket: string } | { done: true };
export type EndReason = SignOutReason | "signed_out_elsewhere" | "logout" | null;

/** Where each account type lands after signing in. */
export const homeFor = (t: Me["account_type"] | undefined) => (t === "admin" ? "/admin/dashboard" : t === "customer" ? "/portal" : "/dashboard");

/** A return-to address is only followed when it is a path on this site (never another site, never the login pages). */
export function safeReturn(url: string | null | undefined): string | null {
  if (!url || !url.startsWith("/") || url.startsWith("//") || url.startsWith("/\\")) return null;
  return /^\/(login|forgot-password|reset-password)/.test(url) ? null : url;
}

type AuthState = {
  me: Me | null;
  loading: boolean;
  gate: Gate;
  endReason: EndReason; // why the last session ended (shown on the sign-in page)
  login: (email: string, password: string, remember: boolean) => Promise<LoginResult>;
  verifyMfa: (ticket: string, proof: { code?: string; backup_code?: string }) => Promise<void>;
  logout: (reason?: EndReason) => Promise<void>;
  logoutAll: () => Promise<void>;
  reload: () => Promise<Me | null>;
  setSession: (s: SessionInfo) => void;
  can: (perm: string) => boolean; // UI hint only; the backend enforces permissions
};

const Ctx = createContext<AuthState | null>(null);
const CHANNEL = "wfx-auth";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [gate, setGate] = useState<Gate>(null);
  const [endReason, setEndReason] = useState<EndReason>(null);
  const chan = useRef<BroadcastChannel | null>(null);

  const reload = useCallback(async () => {
    try {
      const m = await api<Me>("/auth/me");
      setMe(m);
      setGate(m.must_change_password ? "password_change_required" : m.mfa.must_enroll ? "mfa_enrollment_required" : null);
      return m;
    } catch {
      setMe(null);
      return null;
    }
  }, []);

  useEffect(() => { void reload().finally(() => setLoading(false)); }, [reload]);

  // the server says the session is over (idle, expired, signed out elsewhere, suspended, reused token...) or a step is required first
  useEffect(() => onAuthEvent((e) => {
    if (e.type === "signed_out") {
      setMe(null);
      if (e.reason !== "missing") setEndReason(e.reason);
    } else setGate(e.code);
  }), []);

  // signing in or out in one tab updates the others
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const c = new BroadcastChannel(CHANNEL);
    chan.current = c;
    c.onmessage = (ev: MessageEvent<{ type: "logout" | "login" }>) => {
      if (ev.data?.type === "logout") { setMe(null); setEndReason("signed_out_elsewhere"); }
      if (ev.data?.type === "login") void reload();
    };
    return () => { c.close(); chan.current = null; };
  }, [reload]);

  const login = useCallback(async (email: string, password: string, remember: boolean): Promise<LoginResult> => {
    const r = await api<{ mfa_required?: boolean; mfa_ticket?: string }>("/auth/login", { method: "POST", body: { email, password, remember } });
    if (r.mfa_required && r.mfa_ticket) return { mfaTicket: r.mfa_ticket };
    setEndReason(null);
    await reload();
    chan.current?.postMessage({ type: "login" });
    return { done: true };
  }, [reload]);

  const verifyMfa = useCallback(async (ticket: string, proof: { code?: string; backup_code?: string }) => {
    await api("/auth/mfa/verify", { method: "POST", body: { ticket, ...proof } });
    setEndReason(null);
    await reload();
    chan.current?.postMessage({ type: "login" });
  }, [reload]);

  const logout = useCallback(async (reason: EndReason = "logout") => {
    try { await api("/auth/logout", { method: "POST" }); } catch { /* the server may be unreachable; still leave */ }
    setMe(null); setGate(null); setEndReason(reason);
    chan.current?.postMessage({ type: "logout" });
  }, []);

  const logoutAll = useCallback(async () => {
    try { await api("/auth/logout-all", { method: "POST" }); } catch { /* same */ }
    setMe(null); setGate(null); setEndReason("logout");
    chan.current?.postMessage({ type: "logout" });
  }, []);

  const setSession = useCallback((s: SessionInfo) => setMe((m) => (m ? { ...m, session: s } : m)), []);
  const can = useCallback((p: string) => !!me?.permissions.includes(p), [me]);

  return <Ctx.Provider value={{ me, loading, gate, endReason, login, verifyMfa, logout, logoutAll, reload, setSession, can }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
