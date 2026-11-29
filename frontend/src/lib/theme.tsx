"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type ThemeMode = "light" | "dark" | "system";
const KEY = "wfx_theme";

/** Runs in <head> before first paint, so the page never flashes the wrong theme. Keep it tiny and dependency-free. */
export const themeInitScript = `(function(){try{var m=localStorage.getItem("${KEY}")||"system";var d=m==="dark"||(m==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.classList.toggle("dark",d);r.classList.toggle("light",!d);r.style.colorScheme=d?"dark":"light";}catch(e){}})();`;

type Ctx = { mode: ThemeMode; resolved: "light" | "dark"; setMode: (m: ThemeMode, origin?: { x: number; y: number }) => void };
const ThemeCtx = createContext<Ctx>({ mode: "system", resolved: "light", setMode: () => {} });
export const useTheme = () => useContext(ThemeCtx);

function readMode(): ThemeMode {
  try { const v = window.localStorage.getItem(KEY); return v === "light" || v === "dark" ? v : "system"; } catch { return "system"; }
}
const systemDark = () => typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;

function apply(dark: boolean, animate: boolean) {
  const r = document.documentElement;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (animate && !reduce) {
    r.classList.add("theme-transition"); // colours cross-fade for 300ms
    window.setTimeout(() => r.classList.remove("theme-transition"), 320);
  }
  r.classList.toggle("dark", dark);
  r.classList.toggle("light", !dark);
  r.style.colorScheme = dark ? "dark" : "light";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>("system");
  const [resolved, setResolved] = useState<"light" | "dark">("light");

  useEffect(() => {
    const m = readMode();
    setModeState(m);
    setResolved(m === "dark" || (m === "system" && systemDark()) ? "dark" : "light");
  }, []);

  // follow the operating system while the choice is "system"
  useEffect(() => {
    if (mode !== "system") return;
    const q = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => { apply(q.matches, true); setResolved(q.matches ? "dark" : "light"); };
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, [mode]);

  const setMode = useCallback((m: ThemeMode) => {
    const dark = m === "dark" || (m === "system" && systemDark());
    try { window.localStorage.setItem(KEY, m); } catch { /* the choice just will not persist */ }
    apply(dark, true);
    setModeState(m);
    setResolved(dark ? "dark" : "light");
  }, []);

  const value = useMemo(() => ({ mode, resolved, setMode }), [mode, resolved, setMode]);
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

/** Customer branding hook: pass a hex colour to re-colour every brand surface, or null to go back to the WFX palette. */
export function setCustomerBrand(hex: string | null, hex2?: string) {
  const r = document.documentElement.style;
  if (!hex) { r.removeProperty("--brand"); r.removeProperty("--brand-2"); r.removeProperty("--brand-fg"); r.removeProperty("--brand-soft"); return; }
  r.setProperty("--brand", hex);
  r.setProperty("--brand-2", hex2 ?? hex);
  r.setProperty("--brand-fg", `color-mix(in srgb, ${hex} 78%, var(--fg))`);
  r.setProperty("--brand-soft", `color-mix(in srgb, ${hex} 12%, var(--surface))`);
}
