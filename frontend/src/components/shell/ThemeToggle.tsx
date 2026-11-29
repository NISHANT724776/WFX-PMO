"use client";

import { Monitor } from "lucide-react";
import { useId } from "react";
import { m } from "motion/react";
import { Tooltip } from "@/components/ui/navigation";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/navigation";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { type ThemeMode, useTheme } from "@/lib/theme";
import * as DropdownPrimitive from "@radix-ui/react-dropdown-menu";

/** Sun that morphs into a moon: the rays shrink away while a mask slides across the disc (transform and opacity only). */
export function ThemeIcon({ dark, className }: { dark: boolean; className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className={className} aria-hidden="true">
      <mask id={id}><rect x="0" y="0" width="24" height="24" fill="white" /><m.circle initial={false} animate={{ cx: dark ? 17 : 30, cy: dark ? 6 : 0 }} r="6.5" fill="black" transition={spring.snappy} /></mask>
      <m.circle cx="12" cy="12" initial={false} animate={{ r: dark ? 8.5 : 4.5 }} fill="currentColor" stroke="none" mask={`url(#${id})`} transition={spring.snappy} />
      <m.g initial={false} animate={{ opacity: dark ? 0 : 1, scale: dark ? 0.4 : 1, rotate: dark ? -45 : 0 }} style={{ originX: "12px", originY: "12px" }} transition={spring.snappy}>
        {[[12, 2.5, 12, 4.5], [12, 19.5, 12, 21.5], [2.5, 12, 4.5, 12], [19.5, 12, 21.5, 12], [5.3, 5.3, 6.7, 6.7], [17.3, 17.3, 18.7, 18.7], [5.3, 18.7, 6.7, 17.3], [17.3, 6.7, 18.7, 5.3]].map(([a, b, c, d], i) => <line key={i} x1={a} y1={b} x2={c} y2={d} />)}
      </m.g>
    </svg>
  );
}

const MODES: { value: ThemeMode; label: string }[] = [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }];

export function ThemeToggle() {
  const { mode, resolved, setMode } = useTheme();
  return (
    <DropdownMenu>
      <Tooltip content="Theme" side="bottom">
        <DropdownMenuTrigger asChild>
          <button aria-label={`Theme: ${mode}. Change theme`} className="grid size-9 place-items-center rounded-ctl text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:shadow-glow"><ThemeIcon dark={resolved === "dark"} /></button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent className="min-w-40">
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        <DropdownPrimitive.RadioGroup value={mode} onValueChange={(v) => setMode(v as ThemeMode)}>
          {MODES.map((o) => (
            <DropdownPrimitive.RadioItem key={o.value} value={o.value} className={cn("flex cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-body outline-none data-[highlighted]:bg-brand-soft data-[highlighted]:text-brand-fg", mode === o.value && "font-semibold text-brand-fg")}>
              {o.value === "system" ? <Monitor className="size-4" aria-hidden="true" /> : <ThemeIcon dark={o.value === "dark"} className="size-4" />}
              {o.label}
            </DropdownPrimitive.RadioItem>
          ))}
        </DropdownPrimitive.RadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
