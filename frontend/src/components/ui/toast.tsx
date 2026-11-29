"use client";

import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

export type ToastKind = "success" | "error" | "warning" | "info";
type Action = { label: string; onClick: () => void };
type Item = { id: number; kind: ToastKind; text: string; action?: Action; duration: number };
type Opts = { action?: Action; duration?: number };

type Ctx = {
  success: (text: string, o?: Opts) => void;
  error: (text: string, o?: Opts) => void;
  warning: (text: string, o?: Opts) => void;
  info: (text: string, o?: Opts) => void;
  /** the names the app has always used: ok(text, undoAction?) and err(text) */
  ok: (text: string, action?: Action) => void;
  err: (text: string) => void;
};
const noop = () => {};
const ToastCtx = createContext<Ctx>({ success: noop, error: noop, warning: noop, info: noop, ok: noop, err: noop });
export const useToast = () => useContext(ToastCtx);

const LOOK: Record<ToastKind, { icon: typeof Info; box: string; bar: string }> = {
  success: { icon: CheckCircle2, box: "text-[#8fe3b3]", bar: "bg-[#8fe3b3]" },
  error: { icon: XCircle, box: "text-[#ffa5a0]", bar: "bg-[#ffa5a0]" },
  warning: { icon: AlertTriangle, box: "text-[#ffc4ab]", bar: "bg-[#ffc4ab]" },
  info: { icon: Info, box: "text-[#a9cdf2]", bar: "bg-[#a9cdf2]" },
};
// errors stay until dismissed so a failure is never missed; the rest fade
const DEFAULT_MS: Record<ToastKind, number> = { success: 5000, info: 5000, warning: 8000, error: 0 };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const n = useRef(0);
  const drop = useCallback((id: number) => setItems((x) => x.filter((t) => t.id !== id)), []);
  const push = useCallback((kind: ToastKind, text: string, o?: Opts) => {
    const id = ++n.current;
    const duration = o?.duration ?? (o?.action && kind !== "error" ? 8000 : DEFAULT_MS[kind]);
    setItems((x) => [...x.slice(-3), { id, kind, text, action: o?.action, duration }]);
    if (duration) window.setTimeout(() => drop(id), duration);
  }, [drop]);
  const api = useMemo<Ctx>(() => ({
    success: (t, o) => push("success", t, o), error: (t, o) => push("error", t, o), warning: (t, o) => push("warning", t, o), info: (t, o) => push("info", t, o),
    ok: (t, a) => push("success", t, a ? { action: a } : undefined), err: (t) => push("error", t),
  }), [push]);

  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed bottom-6 left-1/2 z-[var(--z-toast)] flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2 print:hidden" aria-live="polite" aria-atomic="false">
        {items.map((t) => {
          const L = LOOK[t.kind];
          const Icon = L.icon;
          return (
            <div key={t.id} role={t.kind === "error" ? "alert" : "status"} className={cn("wfx-toast pointer-events-auto relative overflow-hidden rounded-[28px] border border-transparent bg-brand shadow-raised", L.box)}>
              <div className="flex items-start gap-3 px-3.5 py-3">
                <Icon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
                <p className="min-w-0 flex-1 text-body text-brand-on">{t.text}</p>
                {t.action && <button className="shrink-0 rounded-md px-2 py-0.5 text-small font-semibold text-brand-on underline-offset-2 transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:shadow-glow" onClick={() => { t.action!.onClick(); drop(t.id); }}>{t.action.label}</button>}
                <button aria-label="Dismiss" className="shrink-0 rounded-md p-0.5 text-brand-on/70 transition-colors hover:text-brand-on focus-visible:outline-none focus-visible:shadow-glow" onClick={() => drop(t.id)}><X className="size-4" /></button>
              </div>
              {t.duration > 0 && <span aria-hidden="true" style={{ animationDuration: `${t.duration}ms` }} className={cn("absolute bottom-0 left-0 h-0.5 w-full origin-left animate-[toast-timer_linear_forwards]", L.bar)} />}
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}
