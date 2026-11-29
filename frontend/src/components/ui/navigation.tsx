"use client";

import * as DropdownPrimitive from "@radix-ui/react-dropdown-menu";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { Check, ChevronRight } from "lucide-react";
import { m } from "motion/react";
import Link from "next/link";
import { createContext, Fragment, useContext, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";

/* ------------------------------------------------------------------------------------------------ tabs with a sliding indicator */
const TabsCtx = createContext<string | undefined>(undefined);
export function Tabs({ value, onValueChange, defaultValue, className, children }: { value?: string; onValueChange?: (v: string) => void; defaultValue?: string; className?: string; children: React.ReactNode }) {
  const [inner, setInner] = useState(defaultValue);
  const cur = value ?? inner;
  return (
    <TabsCtx.Provider value={cur}>
      <TabsPrimitive.Root value={cur} onValueChange={(v) => { setInner(v); onValueChange?.(v); }} className={className}>{children}</TabsPrimitive.Root>
    </TabsCtx.Provider>
  );
}
export function TabsList({ className, children, "aria-label": label }: { className?: string; children: React.ReactNode; "aria-label"?: string }) {
  const cur = useContext(TabsCtx);
  const list = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ x: 0, w: 0 });
  useLayoutEffect(() => {
    const place = () => {
      const el = list.current?.querySelector<HTMLElement>('[data-state="active"]');
      if (el) setBox({ x: el.offsetLeft, w: el.offsetWidth });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [cur, children]);
  return (
    <TabsPrimitive.List ref={list} aria-label={label} className={cn("relative inline-flex items-center gap-1 rounded-full bg-surface-2 p-1", className)}>
      {/* the indicator is a fixed 100px element scaled to the tab width: transform only, no layout animation */}
      <m.span aria-hidden="true" initial={false} animate={{ x: box.x, scaleX: box.w / 100, opacity: box.w ? 1 : 0 }} transition={spring.snappy} className="pointer-events-none absolute inset-y-1 left-0 w-[100px] origin-left rounded-full bg-brand shadow-btn" />
      {children}
    </TabsPrimitive.List>
  );
}
export function TabsTrigger({ className, ...p }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return <TabsPrimitive.Trigger {...p} className={cn("relative z-10 rounded-full px-4 py-1.5 text-small font-medium text-fg-muted transition-colors duration-[var(--dur-fast)] hover:text-fg focus-visible:outline-none focus-visible:shadow-glow disabled:opacity-50 data-[state=active]:text-brand-on", className)} />;
}
export const TabsContent = ({ className, ...p }: React.ComponentProps<typeof TabsPrimitive.Content>) => (
  <TabsPrimitive.Content {...p} className={cn("mt-4 focus-visible:outline-none data-[state=active]:animate-[fade-up_var(--dur-slow)_var(--ease-out)]", className)} />
);

/* ------------------------------------------------------------------------------------------------ tooltip */
export const TooltipProvider = ({ children }: { children: React.ReactNode }) => <TooltipPrimitive.Provider delayDuration={250} skipDelayDuration={120}>{children}</TooltipPrimitive.Provider>;
export function Tooltip({ content, children, side = "top", shortcut }: { content: React.ReactNode; children: React.ReactNode; side?: "top" | "right" | "bottom" | "left"; shortcut?: string }) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side={side} sideOffset={8} className="z-[var(--z-tooltip)] flex items-center gap-2 rounded-pop bg-fg px-2.5 py-1.5 text-caption font-medium text-app shadow-pop data-[state=delayed-open]:animate-[pop-in_var(--dur-fast)_var(--ease-out)] data-[state=instant-open]:animate-[pop-in_var(--dur-fast)_var(--ease-out)]">
          {content}
          {shortcut && <kbd className="rounded bg-app/20 px-1 font-mono text-[10px]">{shortcut}</kbd>}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

/* ------------------------------------------------------------------------------------------------ popover */
export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export function PopoverContent({ className, align = "end", ...p }: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content align={align} sideOffset={8} className={cn("z-[var(--z-modal)] w-72 rounded-pop border border-line bg-elevated p-4 text-fg shadow-pop focus-visible:outline-none data-[state=open]:animate-[pop-in_var(--dur-base)_var(--ease-out)] data-[state=closed]:animate-[pop-out_var(--dur-fast)_ease-in]", className)} {...p} />
    </PopoverPrimitive.Portal>
  );
}

/* ------------------------------------------------------------------------------------------------ dropdown menu */
export const DropdownMenu = DropdownPrimitive.Root;
export const DropdownMenuTrigger = DropdownPrimitive.Trigger;
export function DropdownMenuContent({ className, align = "end", ...p }: React.ComponentProps<typeof DropdownPrimitive.Content>) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content align={align} sideOffset={8} className={cn("z-[var(--z-modal)] min-w-52 rounded-pop border border-line bg-elevated p-1 text-fg shadow-pop data-[state=open]:animate-[pop-in_var(--dur-base)_var(--ease-out)] data-[state=closed]:animate-[pop-out_var(--dur-fast)_ease-in]", className)} {...p} />
    </DropdownPrimitive.Portal>
  );
}
const item = "flex cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-body outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-brand-soft data-[highlighted]:text-brand-fg";
export function DropdownMenuItem({ className, destructive, ...p }: React.ComponentProps<typeof DropdownPrimitive.Item> & { destructive?: boolean }) {
  return <DropdownPrimitive.Item {...p} className={cn(item, destructive && "text-danger data-[highlighted]:bg-danger-soft data-[highlighted]:text-danger", className)} />;
}
export const DropdownMenuLabel = ({ className, ...p }: React.ComponentProps<typeof DropdownPrimitive.Label>) => <DropdownPrimitive.Label className={cn("px-2.5 py-1.5 text-caption font-medium uppercase tracking-wider text-fg-subtle", className)} {...p} />;
export const DropdownMenuSeparator = ({ className, ...p }: React.ComponentProps<typeof DropdownPrimitive.Separator>) => <DropdownPrimitive.Separator className={cn("-mx-1 my-1 h-px bg-line", className)} {...p} />;
export function DropdownMenuCheckboxItem({ className, children, ...p }: React.ComponentProps<typeof DropdownPrimitive.CheckboxItem>) {
  return (
    <DropdownPrimitive.CheckboxItem {...p} className={cn(item, "pl-8", className)}>
      <span className="absolute left-2.5"><DropdownPrimitive.ItemIndicator><Check className="size-4" /></DropdownPrimitive.ItemIndicator></span>
      {children}
    </DropdownPrimitive.CheckboxItem>
  );
}

/* ------------------------------------------------------------------------------------------------ breadcrumbs */
export type Crumb = { label: string; href?: string };
export function Breadcrumbs({ items, className }: { items: Crumb[]; className?: string }) {
  return (
    <nav aria-label="Breadcrumb" className={cn("min-w-0", className)}>
      <ol className="flex min-w-0 items-center gap-1 text-small text-fg-subtle">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <Fragment key={`${c.label}-${i}`}>
              {i > 0 && <li aria-hidden="true"><ChevronRight className="size-3.5 text-line-strong" /></li>}
              <li className="min-w-0">
                {c.href && !last ? (
                  <Link href={c.href} className="block max-w-40 truncate rounded px-1 py-0.5 transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:shadow-glow">{c.label}</Link>
                ) : (
                  <span aria-current={last ? "page" : undefined} className={cn("block max-w-56 truncate px-1", last && "font-medium text-fg")}>{c.label}</span>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
