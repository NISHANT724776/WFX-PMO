"use client";

import { AlertOctagon, Inbox, Lock, RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "./button";

function Shell({ icon, title, description, children, className, tone }: { icon: React.ReactNode; title: string; description?: string; children?: React.ReactNode; className?: string; tone: "brand" | "danger" | "warning" }) {
  const ring = { brand: "bg-brand-soft text-brand-fg", danger: "bg-danger-soft text-danger", warning: "bg-warning-soft text-warning" }[tone];
  return (
    <div role="status" className={cn("flex flex-col items-center justify-center px-6 py-12 text-center", className)}>
      <div className="relative mb-5">
        <span aria-hidden="true" className={cn("absolute inset-0 -m-3 rounded-full opacity-40 motion-safe:animate-[float-soft_3.2s_ease-in-out_infinite]", ring)} />
        <span className={cn("relative grid size-16 place-items-center rounded-full motion-safe:animate-[float-soft_3.2s_ease-in-out_infinite]", ring)}>{icon}</span>
      </div>
      <h3 className="text-h3 font-semibold text-fg">{title}</h3>
      {description && <p className="mt-1.5 max-w-sm text-body text-fg-muted">{description}</p>}
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

/** Nothing here yet: say what this place is for and give the next step. */
export function EmptyState({ title, description, actionLabel, onAction, className }: { title: string; description?: string; actionLabel?: string; onAction?: () => void; className?: string }) {
  return (
    <Shell tone="brand" icon={<Inbox className="size-7" aria-hidden="true" />} title={title} description={description} className={className}>
      {actionLabel && <Button onClick={onAction}>{actionLabel}</Button>}
    </Shell>
  );
}

/** Something failed: say what, and let the user try again. */
export function ErrorState({ title = "Something went wrong", description = "We could not load this. Check your connection and try again.", onRetry, className }: { title?: string; description?: string; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={className}>
      <Shell tone="danger" icon={<AlertOctagon className="size-7" aria-hidden="true" />} title={title} description={description}>
        {onRetry && <Button variant="secondary" onClick={onRetry}><RefreshCw className="size-4" aria-hidden="true" />Try again</Button>}
      </Shell>
    </div>
  );
}

/** The user is signed in but this is not theirs to open. The lock closes when it appears. */
export function PermissionDenied({ title = "You do not have access to this", description = "Your permission set does not include this page. If you need it, ask an Admin.", onRequestAccess, className }: { title?: string; description?: string; onRequestAccess?: () => void; className?: string }) {
  return (
    <Shell tone="warning" icon={<Lock className="size-7 motion-safe:animate-[lock-close_700ms_var(--ease-out)_both]" aria-hidden="true" />} title={title} description={description} className={className}>
      <Button variant="secondary" onClick={onRequestAccess}>Request access</Button>
    </Shell>
  );
}
