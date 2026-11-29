"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { Clock, CornerDownLeft, Monitor, Moon, Plus, Search, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useQuickAdd } from "@/components/QuickAdd";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import { flatNav } from "./nav-config";

const RECENT = "wfx_recent_nav";
const readRecent = (): string[] => { try { return JSON.parse(window.localStorage.getItem(RECENT) ?? "[]"); } catch { return []; } };
const pushRecent = (href: string) => { try { window.localStorage.setItem(RECENT, JSON.stringify([href, ...readRecent().filter((h) => h !== href)].slice(0, 5))); } catch { /* recents are a convenience */ } };

const item = "flex cursor-pointer items-center gap-3 rounded-ctl px-3 py-2 text-body text-fg-muted data-[selected=true]:bg-brand-soft data-[selected=true]:text-brand-fg data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50";
const heading = "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-fg-subtle";

type Hits = { projects: { id: string; code: string; name: string }[]; tasks: { id: string; title: string; project_id: string; project: string; done: boolean }[]; people: { id: string; name: string; email: string }[]; customers: { id: string; code: string; name: string }[] };

/** Ctrl/Cmd+K: jump to a page, switch theme, start a Quick Add, with recent pages and keyboard hints. Loaded on first open. */
export default function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const router = useRouter();
  const { setMode } = useTheme();
  const quick = useQuickAdd();
  const pages = useMemo(() => flatNav(can), [can]);
  const [recent, setRecent] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [hits, setHits] = useState<Hits | null>(null);
  useEffect(() => {
    const q = text.trim();
    if (!open || q.length < 2) { setHits(null); return; }
    const t = setTimeout(() => { api<Hits>(`/search?q=${encodeURIComponent(q)}`).then(setHits).catch(() => setHits(null)); }, 250);
    return () => clearTimeout(t);
  }, [text, open]);
  useEffect(() => { if (open) setRecent(readRecent()); }, [open]);
  const go = (href: string) => { pushRecent(href); onOpenChange(false); router.push(href); };
  const run = (fn: () => void) => () => { onOpenChange(false); setTimeout(fn, 0); };
  const recents = recent.map((h) => pages.find((p) => p.href === h)).filter((p): p is NonNullable<typeof p> => !!p);
  const canAdd = can("projects:write");

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[var(--z-palette)] bg-[var(--overlay)] backdrop-blur-sm data-[state=open]:animate-[overlay-in_var(--dur-base)_ease-out] data-[state=closed]:animate-[overlay-out_var(--dur-fast)_ease-in]" />
        <DialogPrimitive.Content aria-describedby={undefined} className="fixed left-1/2 top-[14vh] z-[var(--z-palette)] w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-sheet border border-line bg-elevated text-fg shadow-modal focus-visible:outline-none data-[state=open]:animate-[pop-in_var(--dur-base)_var(--ease-out)] data-[state=closed]:animate-[pop-out_var(--dur-fast)_ease-in]">
          <DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
          <Command label="Command palette" loop className={heading}>
            <div className="flex items-center gap-3 border-b border-line px-4">
              <Search className="size-4 shrink-0 text-fg-subtle" aria-hidden="true" />
              <Command.Input autoFocus value={text} onValueChange={setText} placeholder="Search tasks, projects, people, or type a page or command…" className="h-12 w-full bg-transparent text-body text-fg outline-none focus-visible:shadow-none placeholder:text-fg-subtle" />
              <kbd className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-fg-subtle">Esc</kbd>
            </div>
            <Command.List className="max-h-[52vh] overflow-y-auto p-2">
              <Command.Empty className="px-3 py-10 text-center text-small text-fg-subtle">Nothing matches. Try another word.</Command.Empty>
              {hits && hits.tasks.length > 0 && (
                <Command.Group forceMount heading="Tasks">
                  {hits.tasks.map((t) => <Command.Item key={`t-${t.id}`} forceMount value={`${text} task ${t.id}`} onSelect={() => go(`/projects/${t.project_id}?tab=Plan&task=${t.id}`)} className={item}><span className={`flex-1 truncate ${t.done ? "line-through" : ""}`}>{t.title}</span><span className="text-caption text-fg-subtle">{t.project}</span></Command.Item>)}
                </Command.Group>
              )}
              {hits && hits.projects.length > 0 && (
                <Command.Group forceMount heading="Projects">
                  {hits.projects.map((p) => <Command.Item key={`p-${p.id}`} forceMount value={`${text} project ${p.id}`} onSelect={() => go(`/projects/${p.id}`)} className={item}><span className="flex-1 truncate">{p.name}</span><span className="text-caption text-fg-subtle">{p.code}</span></Command.Item>)}
                </Command.Group>
              )}
              {hits && hits.people.length > 0 && (
                <Command.Group forceMount heading="People">
                  {hits.people.map((u) => <Command.Item key={`u-${u.id}`} forceMount value={`${text} person ${u.id}`} onSelect={() => go("/admin/users")} className={item}><span className="flex-1 truncate">{u.name}</span><span className="text-caption text-fg-subtle">{u.email}</span></Command.Item>)}
                </Command.Group>
              )}
              {hits && hits.customers.length > 0 && (
                <Command.Group forceMount heading="Customers">
                  {hits.customers.map((c) => <Command.Item key={`c-${c.id}`} forceMount value={`${text} customer ${c.id}`} onSelect={() => go("/masters")} className={item}><span className="flex-1 truncate">{c.name}</span><span className="text-caption text-fg-subtle">{c.code}</span></Command.Item>)}
                </Command.Group>
              )}
              {recents.length > 0 && (
                <Command.Group heading="Recent">
                  {recents.map((p) => <Command.Item key={`r-${p.href}`} value={`${p.label} (recent)`} keywords={["recent", p.parent ?? ""]} onSelect={() => go(p.href)} className={item}><Clock className="size-4" aria-hidden="true" />{p.label}{p.parent && <span className="text-caption text-fg-subtle">{p.parent}</span>}</Command.Item>)}
                </Command.Group>
              )}
              <Command.Group heading="Go to">
                {pages.map((p) => {
                  const Icon = p.icon;
                  return (
                    <Command.Item key={p.href} value={p.parent ? `${p.parent} ${p.label}` : p.label} keywords={[p.group, ...(p.keywords ?? [])]} onSelect={() => go(p.href)} className={item}>
                      <Icon className="size-4" aria-hidden="true" />
                      <span className="flex-1">{p.label}{p.parent && <span className="ml-2 text-caption text-fg-subtle">{p.parent}</span>}</span>
                      {p.keys && <span className="flex gap-1">{p.keys.split(" ").map((k) => <kbd key={k} className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-fg-subtle">{k}</kbd>)}</span>}
                    </Command.Item>
                  );
                })}
              </Command.Group>
              <Command.Group heading="Create">
                {canAdd ? (
                  <>
                    <Command.Item value="Quick add" keywords={["create", "new", "add"]} onSelect={run(() => quick.open())} className={item}><Plus className="size-4" aria-hidden="true" />Quick add…<kbd className="ml-auto rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-fg-subtle">Alt Q</kbd></Command.Item>
                    <Command.Item value="New task" keywords={["create", "plan", "add"]} onSelect={run(() => quick.open("task"))} className={item}><Plus className="size-4" aria-hidden="true" />New task</Command.Item>
                    <Command.Item value="New milestone" keywords={["create", "plan", "add"]} onSelect={run(() => quick.open("milestone"))} className={item}><Plus className="size-4" aria-hidden="true" />New milestone</Command.Item>
                    <Command.Item value="New pending item" keywords={["create", "dependency", "add"]} onSelect={run(() => quick.open("dependency"))} className={item}><Plus className="size-4" aria-hidden="true" />New pending item</Command.Item>
                  </>
                ) : <Command.Item disabled value="Create unavailable" className={item}><Plus className="size-4" aria-hidden="true" />Create (needs permission to edit projects)</Command.Item>}
              </Command.Group>
              <Command.Group heading="Theme">
                <Command.Item value="Light theme" keywords={["theme", "light", "mode", "day"]} onSelect={run(() => setMode("light"))} className={item}><Sun className="size-4" aria-hidden="true" />Light theme</Command.Item>
                <Command.Item value="Dark theme" keywords={["theme", "dark", "mode", "night"]} onSelect={run(() => setMode("dark"))} className={item}><Moon className="size-4" aria-hidden="true" />Dark theme</Command.Item>
                <Command.Item value="Match my system" keywords={["theme", "system", "automatic", "auto"]} onSelect={run(() => setMode("system"))} className={item}><Monitor className="size-4" aria-hidden="true" />Match my system</Command.Item>
              </Command.Group>
              <Command.Group heading="Search records">
                <Command.Item disabled value="Search tasks, projects and items" keywords={["records", "find"]} className={item}><Search className="size-4" aria-hidden="true" />Search tasks, projects and items<span className="ml-auto rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-fg-subtle">Soon</span></Command.Item>
              </Command.Group>
            </Command.List>
            <div className="flex items-center gap-4 border-t border-line bg-surface-2 px-4 py-2 text-caption text-fg-subtle">
              <span className="flex items-center gap-1"><kbd className="rounded border border-line px-1 font-mono">↑</kbd><kbd className="rounded border border-line px-1 font-mono">↓</kbd>move</span>
              <span className="flex items-center gap-1"><CornerDownLeft className="size-3" aria-hidden="true" />open</span>
              <span className="ml-auto">Press <kbd className="rounded border border-line px-1 font-mono">?</kbd> for all shortcuts</span>
            </div>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
