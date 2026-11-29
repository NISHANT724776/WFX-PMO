import { cn } from "@/lib/cn";

/** A grey block with a moving highlight. aria-hidden: screen readers get a single "Loading" from the page, not 40 empty boxes. */
export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden="true" style={style} className={cn("relative overflow-hidden rounded-md bg-surface-2 after:absolute after:inset-0 after:-translate-x-full after:animate-[shimmer-slide_1.4s_ease-in-out_infinite] after:bg-gradient-to-r after:from-transparent after:via-line after:to-transparent motion-reduce:after:hidden", className)} />;
}

export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cn("space-y-2", className)}>
      {Array.from({ length: lines }).map((_, i) => <Skeleton key={i} className={cn("h-3.5", i === lines - 1 ? "w-2/3" : "w-full")} />)}
    </div>
  );
}

export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cn("space-y-4 rounded-card border border-line bg-surface p-5 shadow-card", className)}>
      <div className="flex items-center gap-3"><Skeleton className="size-10 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-1/2" /><Skeleton className="h-3 w-1/3" /></div></div>
      <SkeletonText lines={3} />
    </div>
  );
}

export function SkeletonTable({ rows = 6, cols = 4, className }: { rows?: number; cols?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cn("overflow-hidden rounded-card border border-line bg-surface", className)}>
      <div className="grid gap-4 border-b border-line bg-surface-2 px-4 py-3" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>{Array.from({ length: cols }).map((_, i) => <Skeleton key={i} className="h-3 w-2/3" />)}</div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="grid gap-4 border-b border-line px-4 py-3.5 last:border-0" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>{Array.from({ length: cols }).map((_, c) => <Skeleton key={c} className={cn("h-3.5", c === 0 ? "w-4/5" : "w-3/5")} />)}</div>
      ))}
    </div>
  );
}

export function SkeletonChart({ className }: { className?: string }) {
  const bars = [40, 65, 50, 80, 55, 90, 70];
  return (
    <div role="status" aria-label="Loading" className={cn("rounded-card border border-line bg-surface p-5 shadow-card", className)}>
      <Skeleton className="mb-4 h-4 w-1/3" />
      <div className="flex h-40 items-end gap-3">{bars.map((h, i) => <Skeleton key={i} className="flex-1 rounded-b-none" style={{ height: h + "%" }} />)}</div>
    </div>
  );
}
