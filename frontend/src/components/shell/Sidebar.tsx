"use client";

import { ChevronDown, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { m } from "motion/react";
import Link from "next/link";
import { useLayoutEffect, useRef, useState } from "react";
import { Drawer } from "@/components/ui/overlays";
import { Tooltip } from "@/components/ui/navigation";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { useAuth } from "@/lib/auth";
import { isActive, NAV, type NavItem } from "./nav-config";

export const RAIL = 72;
export const WIDE = 248;
const ROW = 36; // every nav row is 36px tall, so the active pill can slide on a simple Y offset

/** The navigation list, shared by the desktop sidebar and the mobile drawer. */
function NavList({ path, compact, onNavigate }: { path: string; compact: boolean; onNavigate?: () => void }) {
  const { can } = useAuth();
  const box = useRef<HTMLElement>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [pill, setPill] = useState<{ y: number; show: boolean }>({ y: 0, show: false });

  // slide the highlight pill to the active row (transform only)
  useLayoutEffect(() => {
    const el = box.current?.querySelector<HTMLElement>('[data-active="true"]');
    if (!el || !box.current) { setPill((p) => ({ ...p, show: false })); return; }
    const top = el.getBoundingClientRect().top - box.current.getBoundingClientRect().top + box.current.scrollTop;
    setPill({ y: top, show: true });
  }, [path, compact, open]);

  const row = (item: NavItem, depth = 0) => {
    const Icon = item.icon;
    const kids = (item.children ?? []).filter((c) => !c.perm || can(c.perm));
    const parentActive = isActive(item, path);
    // a parent row is the active one only when its children are hidden (rail); otherwise the matching child is
    const active = depth > 0 ? path === item.href || path.startsWith(item.href + "/") : kids.length === 0 || compact ? parentActive : false;
    const expanded = !compact && (open[item.label] ?? parentActive);
    const base = "group relative z-10 flex h-9 items-center gap-3 rounded-ctl px-3 text-body font-medium transition-colors duration-[var(--dur-fast)] focus-visible:outline-none focus-visible:shadow-glow";

    if (item.soon) {
      const inner = (
        <span aria-disabled="true" className={cn(base, "cursor-not-allowed text-fg-subtle opacity-70", compact && "justify-center px-0")}>
          <Icon className="size-[18px] shrink-0" aria-hidden="true" />
          {!compact && <><span className="flex-1 truncate">{item.label}</span><span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">Soon</span></>}
        </span>
      );
      return compact ? <Tooltip key={item.href} content={`${item.label} (soon)`} side="right">{inner}</Tooltip> : <div key={item.href}>{inner}</div>;
    }

    const link = (
      <Link
        href={item.href} onClick={onNavigate} aria-current={active ? "page" : undefined} data-active={active || undefined}
        className={cn(base, depth > 0 && "pl-10 font-normal", active ? "text-brand-on" : parentActive && kids.length ? "text-fg" : "text-fg-muted hover:text-fg", !active && "hover:bg-brand/[0.07]", compact && "justify-center px-0")}
      >
        <Icon className={cn("size-[18px] shrink-0", depth > 0 && "hidden")} aria-hidden="true" />
        {!compact && <span className="flex-1 truncate">{item.label}</span>}
        {!compact && item.keys && depth === 0 && <kbd className="hidden rounded border border-line px-1 font-mono text-[10px] font-normal text-fg-subtle group-hover:inline">{item.keys}</kbd>}
        {!compact && kids.length > 0 && (
          <button type="button" aria-label={expanded ? `Collapse ${item.label}` : `Expand ${item.label}`} aria-expanded={expanded} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => ({ ...o, [item.label]: !expanded })); }} className="grid size-6 place-items-center rounded text-fg-subtle hover:bg-line focus-visible:outline-none focus-visible:shadow-glow">
            <ChevronDown className={cn("size-4 transition-transform duration-[var(--dur-base)]", expanded && "rotate-180")} aria-hidden="true" />
          </button>
        )}
      </Link>
    );
    return (
      <div key={item.href + item.label}>
        {compact ? <Tooltip content={item.label} side="right" shortcut={item.keys}>{link}</Tooltip> : link}
        {kids.length > 0 && expanded && <div className="mt-0.5 space-y-0.5">{kids.map((c) => row(c, 1))}</div>}
      </div>
    );
  };

  return (
    <nav ref={box} aria-label="Main" className="relative flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-3 pb-3">
      <m.span aria-hidden="true" initial={false} animate={{ y: pill.y, opacity: pill.show ? 1 : 0 }} transition={spring.snappy} style={{ height: ROW }} className="pointer-events-none absolute inset-x-3 top-0 z-0 rounded-full bg-brand shadow-btn before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-brand" />
      {NAV.map((g) => {
        const items = g.items.filter((i) => i.palette !== "only" && (i.soon || !i.perm || can(i.perm)));
        if (!items.length) return null;
        return (
          <div key={g.group}>
            {!compact && <h2 className="mb-1 px-3 text-caption font-medium uppercase tracking-wider text-fg-subtle">{g.group}</h2>}
            {compact && <div aria-hidden="true" className="mx-3 mb-1 h-px bg-line" />}
            <div className="space-y-0.5">{items.map((i) => row(i))}</div>
          </div>
        );
      })}
    </nav>
  );
}

export function Brand({ compact }: { compact?: boolean }) {
  return (
    <Link href="/" aria-label="WFX PMO home" className="flex h-16 shrink-0 items-center gap-3 px-4 focus-visible:outline-none focus-visible:shadow-glow">
      <span className="brand-gradient grid size-9 shrink-0 place-items-center rounded-ctl text-body font-bold text-brand-on shadow-card">W</span>
      {!compact && <span className="whitespace-nowrap text-h4 font-semibold tracking-tight text-fg">WFX PMO</span>}
    </Link>
  );
}

/** Desktop sidebar. Collapsed it is an icon rail that opens over the page while hovered or focused; the width settles with a spring. */
export function Sidebar({ path, collapsed, onToggle }: { path: string; collapsed: boolean; onToggle: () => void }) {
  const [hover, setHover] = useState(false);
  const compact = collapsed && !hover;
  return (
    <m.div initial={false} animate={{ width: collapsed ? RAIL : WIDE }} transition={spring.gentle} className="relative z-[var(--z-sidebar)] hidden shrink-0 lg:block print:hidden">
      <m.aside
        aria-label="Sidebar" initial={false} animate={{ width: compact ? RAIL : WIDE }} transition={spring.gentle}
        onMouseEnter={() => collapsed && setHover(true)} onMouseLeave={() => setHover(false)}
        onFocusCapture={() => collapsed && setHover(true)} onBlurCapture={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(false); }}
        className={cn("sticky top-0 flex h-screen flex-col overflow-hidden border-r-[1.5px] border-card-edge bg-[var(--bg-shell)] backdrop-blur-[18px]", collapsed && hover && "shadow-pop")}
      >
        <Brand compact={compact} />
        <NavList path={path} compact={compact} />
        <div className="shrink-0 border-t border-line p-3">
          <Tooltip content={collapsed ? "Expand sidebar" : "Collapse sidebar"} side="right" shortcut="[">
            <button onClick={onToggle} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} className={cn("flex h-9 w-full items-center gap-3 rounded-ctl px-3 text-body text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:shadow-glow", compact && "justify-center px-0")}>
              {collapsed ? <PanelLeftOpen className="size-[18px]" aria-hidden="true" /> : <PanelLeftClose className="size-[18px]" aria-hidden="true" />}
              {!compact && <span>Collapse</span>}
            </button>
          </Tooltip>
        </div>
      </m.aside>
    </m.div>
  );
}

/** Phones and small tablets: the same list in an off-canvas drawer. */
export function MobileNav({ open, onOpenChange, path }: { open: boolean; onOpenChange: (o: boolean) => void; path: string }) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Navigation" side="left" width="max-w-[18rem]">
      <div className="-mx-5 -my-4 flex h-full flex-col"><NavList path={path} compact={false} onNavigate={() => onOpenChange(false)} /></div>
    </Drawer>
  );
}
