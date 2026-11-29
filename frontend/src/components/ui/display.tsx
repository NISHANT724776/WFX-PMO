"use client";

import * as AvatarPrimitive from "@radix-ui/react-avatar";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

/* ------------------------------------------------------------------------------------------------ badge + status chip */
const badge = cva("inline-flex items-center gap-1.5 whitespace-nowrap rounded-chip border px-2.5 py-0.5 text-caption font-medium", {
  variants: {
    tone: {
      neutral: "border-transparent bg-lavender-soft text-primary",
      brand: "border-transparent bg-brand-soft text-brand-fg",
      success: "border-success-line bg-success-soft text-success",
      warning: "border-warning-line bg-warning-soft text-warning",
      danger: "border-danger-line bg-danger-soft text-danger",
      info: "border-info-line bg-info-soft text-info",
    },
  },
  defaultVariants: { tone: "neutral" },
});
export function Badge({ tone, className, ...p }: React.ComponentProps<"span"> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...p} />;
}

export const STATUS = {
  not_started: { label: "Not started", dot: "bg-st-not-started" },
  in_progress: { label: "In progress", dot: "bg-st-in-progress" },
  on_hold: { label: "On hold", dot: "bg-st-on-hold" },
  blocked: { label: "Blocked", dot: "bg-st-blocked" },
  completed: { label: "Completed", dot: "bg-st-completed" },
  cancelled: { label: "Cancelled", dot: "bg-st-cancelled" },
} as const;
export type StatusKey = keyof typeof STATUS;
export const HEALTH = {
  green: { label: "On track", dot: "bg-health-green" },
  amber: { label: "At risk", dot: "bg-health-amber" },
  red: { label: "Off track", dot: "bg-health-red" },
} as const;

/** Coloured dot plus the label. The colour is never the only signal: the words are always there. */
export function StatusChip({ status, health, label, className }: { status?: StatusKey; health?: keyof typeof HEALTH; label?: string; className?: string }) {
  const s = status ? STATUS[status] : health ? HEALTH[health] : STATUS.not_started;
  return (
    <span className={cn("inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-line bg-surface px-2.5 py-0.5 text-caption font-medium text-fg", className)}>
      <span className={cn("size-2 rounded-full", s.dot)} aria-hidden="true" />
      {label ?? s.label}
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------ avatar */
const TINTS = ["bg-brand-soft text-brand-fg", "bg-success-soft text-success", "bg-warning-soft text-warning", "bg-info-soft text-info", "bg-danger-soft text-danger", "bg-surface-2 text-fg-muted"];
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
const tint = (name: string) => TINTS[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % TINTS.length];
const SIZES = { sm: "size-7 text-[11px]", md: "size-9 text-small", lg: "size-12 text-body" } as const;

export function Avatar({ name, src, size = "md", className }: { name: string; src?: string | null; size?: keyof typeof SIZES; className?: string }) {
  return (
    <AvatarPrimitive.Root title={name} className={cn("inline-grid shrink-0 select-none place-items-center overflow-hidden rounded-full font-semibold ring-[2.5px] ring-white", SIZES[size], className)}>
      {src && <AvatarPrimitive.Image src={src} alt={name} className="size-full object-cover" />}
      <AvatarPrimitive.Fallback delayMs={src ? 300 : 0} className={cn("grid size-full place-items-center", tint(name))}>{initials(name)}</AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}

export function AvatarGroup({ people, max = 4, size = "md" }: { people: { name: string; src?: string | null }[]; max?: number; size?: keyof typeof SIZES }) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <div className="flex items-center -space-x-2" role="group" aria-label={`${people.length} people`}>
      {shown.map((p) => <Avatar key={p.name} {...p} size={size} />)}
      {extra > 0 && <span className={cn("grid place-items-center rounded-full bg-surface-2 font-semibold text-fg-muted ring-2 ring-surface", SIZES[size])}>+{extra}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ card */
const card = cva("rounded-card border-[1.5px] text-fg", {
  variants: {
    variant: {
      default: "border-card-edge bg-surface shadow-card",
      glass: "glass shadow-card",
      elevated: "border-card-edge bg-elevated shadow-raised",
      flat: "border-card-edge bg-surface-2",
    },
    interactive: { true: "transition-[transform,box-shadow,border-color] duration-[var(--dur-base)] ease-[var(--ease-out)] hover:-translate-y-1 hover:shadow-hover focus-visible:outline-none focus-visible:shadow-glow motion-reduce:transform-none", false: "" },
  },
  defaultVariants: { variant: "default", interactive: false },
});
export function Card({ variant, interactive, className, ...p }: React.ComponentProps<"div"> & VariantProps<typeof card>) {
  return <div className={cn(card({ variant, interactive }), className)} {...p} />;
}
export const CardHeader = ({ className, ...p }: React.ComponentProps<"div">) => <div className={cn("flex items-start justify-between gap-3 px-6 pt-6 sm:px-[30px] sm:pt-[30px]", className)} {...p} />;
export const CardTitle = ({ className, ...p }: React.ComponentProps<"h3">) => <h3 className={cn("text-h3 font-semibold text-fg", className)} {...p} />;
export const CardDescription = ({ className, ...p }: React.ComponentProps<"p">) => <p className={cn("mt-0.5 text-small text-fg-muted", className)} {...p} />;
export const CardContent = ({ className, ...p }: React.ComponentProps<"div">) => <div className={cn("px-6 pb-6 pt-4 sm:px-[30px] sm:pb-[30px]", className)} {...p} />;
