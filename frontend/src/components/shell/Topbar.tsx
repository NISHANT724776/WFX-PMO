"use client";

import { ArrowLeft, ArrowRight, ChevronsUpDown, FolderKanban, LogOut, Menu, Plus, Search, ShieldCheck, Users } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import AlertsBell from "@/components/insights/AlertsBell";
import NotificationsBell from "@/components/notifications/NotificationsBell";
import { useQuickAdd } from "@/components/QuickAdd";
import { Avatar } from "@/components/ui/display";
import { Breadcrumbs, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Tooltip, type Crumb } from "@/components/ui/navigation";
import { api, type Page, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ThemeToggle } from "./ThemeToggle";

const TYPE_LABEL = { admin: "Admin", internal: "Internal user", customer: "Customer user", partner: "Partner" } as const;

/** Jump to any project you can open. The list loads when the menu first opens. */
function ProjectSwitcher() {
  const router = useRouter();
  const [items, setItems] = useState<Row[] | null>(null);
  return (
    <DropdownMenu onOpenChange={(o) => { if (o && !items) api<Page<Row>>("/projects?size=50").then((p) => setItems(p.items)).catch(() => setItems([])); }}>
      <DropdownMenuTrigger asChild>
        <button className="hidden h-9 items-center gap-2 rounded-full bg-surface-2 px-4 text-body text-fg-muted transition-colors hover:bg-brand hover:text-brand-on focus-visible:outline-none focus-visible:shadow-glow md:flex" aria-label="Switch project">
          <FolderKanban className="size-4" aria-hidden="true" /><span className="max-w-32 truncate">Projects</span><ChevronsUpDown className="size-3.5 opacity-60" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-72 overflow-y-auto">
        <DropdownMenuLabel>Open a project</DropdownMenuLabel>
        {!items && <div className="px-3 py-4 text-small text-fg-subtle">Loading…</div>}
        {items?.length === 0 && <div className="px-3 py-4 text-small text-fg-subtle">No projects you can open.</div>}
        {items?.map((p) => <DropdownMenuItem key={p.id} onSelect={() => router.push(`/projects/${p.id}`)}><span className="font-medium">{String(p.code)}</span><span className="truncate text-fg-subtle">{String(p.name)}</span></DropdownMenuItem>)}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push("/projects")}>All projects</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu() {
  const { me, can, logout, logoutAll } = useAuth();
  const router = useRouter();
  if (!me) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button aria-label="Account menu" className="rounded-full focus-visible:outline-none focus-visible:shadow-glow"><Avatar name={me.full_name} size="md" className="transition-transform hover:scale-105" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <div className="px-2.5 py-2"><div className="truncate text-body font-semibold text-fg">{me.full_name}</div><div className="truncate text-small text-fg-subtle">{me.email}</div><div className="mt-1 text-caption text-fg-subtle">{TYPE_LABEL[me.account_type] ?? me.account_type}{me.designation ? ` · ${me.designation}` : ""}</div></div>
        <DropdownMenuSeparator />
        {can("users:read") && <DropdownMenuItem onSelect={() => router.push("/admin/users")}><Users className="size-4" aria-hidden="true" />Users and access</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => router.push("/settings/security")}><ShieldCheck className="size-4" aria-hidden="true" />Security and sessions</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void logout()}><LogOut className="size-4" aria-hidden="true" />Sign out</DropdownMenuItem>
        <DropdownMenuItem destructive onSelect={() => void logoutAll()}><LogOut className="size-4" aria-hidden="true" />Sign out everywhere</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Back and forward through the pages you have visited, on every page. Alt+Left and Alt+Right do the same. */
function BackForward() {
  const router = useRouter();
  const path = usePathname();
  const [can, setCan] = useState({ back: true, forward: false });
  useEffect(() => {
    const nav = (window as unknown as { navigation?: { canGoBack: boolean; canGoForward: boolean } }).navigation;
    if (nav) setCan({ back: nav.canGoBack, forward: nav.canGoForward });
  }, [path]);
  const btn = "grid size-9 shrink-0 place-items-center rounded-full text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:shadow-glow disabled:opacity-35 disabled:hover:bg-transparent";
  return (
    <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="Page history">
      <Tooltip content="Back" side="bottom" shortcut="Alt ←"><button type="button" aria-label="Go back" disabled={!can.back} onClick={() => router.back()} className={btn}><ArrowLeft className="size-[18px]" aria-hidden="true" /></button></Tooltip>
      <Tooltip content="Forward" side="bottom" shortcut="Alt →"><button type="button" aria-label="Go forward" disabled={!can.forward} onClick={() => router.forward()} className={btn}><ArrowRight className="size-[18px]" aria-hidden="true" /></button></Tooltip>
    </div>
  );
}

export function Topbar({ crumbs, onMenu, onSearch }: { crumbs: Crumb[]; onMenu: () => void; onSearch: () => void }) {
  const { can } = useAuth();
  const quick = useQuickAdd();
  return (
    <header className="glass sticky top-3 z-[var(--z-header)] mx-3 mt-3 flex h-16 shrink-0 items-center gap-3 rounded-[60px] px-4 shadow-card lg:mx-6 lg:px-6 print:hidden">
      <button onClick={onMenu} aria-label="Open navigation" className="grid size-9 place-items-center rounded-ctl text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:shadow-glow lg:hidden"><Menu className="size-5" /></button>
      <BackForward />
      <Breadcrumbs items={crumbs} className="hidden min-w-0 flex-1 sm:block" />
      <button onClick={onSearch} aria-label="Search or open the command palette" className="ml-auto flex h-11 w-11 items-center gap-2 rounded-full bg-surface-2 text-fg-subtle transition-colors hover:bg-brand hover:text-brand-on focus-visible:outline-none focus-visible:shadow-glow sm:ml-0 sm:w-64 sm:px-3 md:w-72">
        <Search className="mx-auto size-4 shrink-0 sm:mx-0" aria-hidden="true" /><span className="hidden flex-1 text-left text-body sm:inline">Search or jump to…</span><kbd className="hidden rounded border border-line px-1.5 py-0.5 font-mono text-[10px] sm:inline">Ctrl K</kbd>
      </button>
      <ProjectSwitcher />
      <div className="flex items-center gap-1">
        <NotificationsBell />
        {can("projects:read") && <AlertsBell />}
        <ThemeToggle />
        {(can("projects:write") || can("projects:read")) && (
          <Tooltip content="Quick add" side="bottom" shortcut="Alt Q">
            <button onClick={() => quick.open()} aria-label="Quick add" className="brand-gradient grid size-11 place-items-center rounded-full text-brand-on shadow-card transition-[transform,filter] duration-[var(--dur-fast)] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:shadow-glow"><Plus className="size-5" /></button>
          </Tooltip>
        )}
      </div>
      <UserMenu />
    </header>
  );
}

