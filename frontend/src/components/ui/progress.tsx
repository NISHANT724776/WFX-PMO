"use client";

import * as ProgressPrimitive from "@radix-ui/react-progress";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { Card } from "./display";

const clamp = (n: number) => Math.min(100, Math.max(0, n));
const TONE = { brand: "bg-brand", success: "bg-health-green", warning: "bg-health-amber", danger: "bg-health-red" } as const;
const STROKE = { brand: "stroke-brand", success: "stroke-health-green", warning: "stroke-health-amber", danger: "stroke-health-red" } as const;

/** Bar that grows from the left (transform only). */
export function ProgressBar({ value, tone = "brand", label, showValue, className }: { value: number; tone?: keyof typeof TONE; label?: string; showValue?: boolean; className?: string }) {
  const v = clamp(value);
  return (
    <div className={cn("space-y-1.5", className)}>
      {(label || showValue) && <div className="flex justify-between text-small"><span className="text-fg-muted">{label}</span>{showValue && <span className="font-medium tabular text-fg">{Math.round(v)}%</span>}</div>}
      <ProgressPrimitive.Root value={v} aria-label={label ?? "Progress"} className="h-2 overflow-hidden rounded-full bg-surface-2">
        <ProgressPrimitive.Indicator className={cn("h-full origin-left rounded-full transition-transform duration-700 ease-[var(--ease-out)]", TONE[tone])} style={{ transform: `scaleX(${v / 100})` }} />
      </ProgressPrimitive.Root>
    </div>
  );
}

/** Ring that draws itself. The number in the middle is real text. */
export function ProgressRing({ value, size = 72, stroke = 7, tone = "brand", children }: { value: number; size?: number; stroke?: number; tone?: keyof typeof STROKE; children?: React.ReactNode }) {
  const v = clamp(value);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const [shown, setShown] = useState(0);
  useEffect(() => { const id = requestAnimationFrame(() => setShown(v)); return () => cancelAnimationFrame(id); }, [v]);
  return (
    <div role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} className="relative inline-grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-surface-2" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - shown / 100)} className={cn("transition-[stroke-dashoffset] duration-1000 ease-[var(--ease-out)]", STROKE[tone])} />
      </svg>
      <span className="absolute text-small font-semibold tabular text-fg">{children ?? `${Math.round(v)}%`}</span>
    </div>
  );
}

/** Number that counts up when it first appears (instantly under reduced motion). */
export function CountUp({ value, decimals = 0, suffix = "", ms = 800 }: { value: number; decimals?: number; suffix?: string; ms?: number }) {
  const [n, setN] = useState(0);
  const ref = useRef(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { ref.current = value; setN(value); return; }
    const from = ref.current, t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      ref.current = from + (value - from) * e;
      setN(ref.current);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return <span className="tabular">{n.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}{suffix}</span>;
}

/** Headline number with a label and an optional trend. `good` says whether up is good news for this metric. */
export function KpiCard({ label, value, decimals, suffix, trend, good = "up", hint, icon, className }: { label: string; value: number; decimals?: number; suffix?: string; trend?: number; good?: "up" | "down"; hint?: string; icon?: React.ReactNode; className?: string }) {
  const up = (trend ?? 0) >= 0;
  const positive = trend === undefined ? undefined : up === (good === "up");
  return (
    <Card className={cn("p-5", className)}>
      <div className="flex items-center justify-between gap-2 text-small text-fg-muted"><span>{label}</span>{icon && <span className="text-fg-subtle" aria-hidden="true">{icon}</span>}</div>
      <div className="mt-2 flex items-end gap-2">
        <span className="text-display font-semibold text-fg"><CountUp value={value} decimals={decimals} suffix={suffix} /></span>
        {trend !== undefined && (
          <span className={cn("mb-2 inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-caption font-medium", positive ? "bg-success-soft text-success" : "bg-danger-soft text-danger")}>
            {up ? <ArrowUpRight className="size-3.5" aria-hidden="true" /> : <ArrowDownRight className="size-3.5" aria-hidden="true" />}
            <span className="sr-only">{up ? "Up" : "Down"} </span>{Math.abs(trend)}%
          </span>
        )}
      </div>
      {hint && <p className="mt-1 text-caption text-fg-subtle">{hint}</p>}
    </Card>
  );
}
