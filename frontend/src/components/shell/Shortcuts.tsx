"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useAuth } from "@/lib/auth";
import { flatNav } from "./nav-config";

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.getAttribute?.("role") === "combobox");
};

/** Global keyboard shortcuts. Nothing fires while the user is typing in a field, or when Ctrl/Alt/Cmd is held (except the palette). */
export function useShortcuts({ onPalette, onHelp, onToggleSidebar }: { onPalette: () => void; onHelp: () => void; onToggleSidebar: () => void }) {
  const router = useRouter();
  const { can } = useAuth();
  const pending = useRef<number | null>(null);
  useEffect(() => {
    const clear = () => { if (pending.current) window.clearTimeout(pending.current); pending.current = null; };
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); onPalette(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || e.defaultPrevented) return;
      const k = e.key.toLowerCase();
      if (pending.current) { // second key of a "G then X" sequence
        clear();
        const hit = flatNav(can).find((p) => p.keys && p.keys.split(" ")[0] === "G" && p.keys.split(" ")[1].toLowerCase() === k);
        if (hit) { e.preventDefault(); router.push(hit.href); }
        return;
      }
      if (k === "g") { pending.current = window.setTimeout(clear, 1200); return; }
      if (e.key === "?") { e.preventDefault(); onHelp(); return; }
      if (e.key === "[") { e.preventDefault(); onToggleSidebar(); }
    };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); clear(); };
  }, [can, router, onPalette, onHelp, onToggleSidebar]);
}

const GROUPS: { title: string; rows: { keys: string[]; what: string }[] }[] = [
  { title: "General", rows: [
    { keys: ["Ctrl / ⌘", "K"], what: "Open the command palette" },
    { keys: ["?"], what: "Show this list" },
    { keys: ["["], what: "Collapse or expand the sidebar" },
    { keys: ["Alt", "Q"], what: "Quick add" },
    { keys: ["Esc"], what: "Close a dialog, menu or palette" },
  ] },
  { title: "Go to (press G, then the letter)", rows: [
    { keys: ["G", "D"], what: "Dashboard" },
    { keys: ["G", "P"], what: "Projects" },
    { keys: ["G", "I"], what: "Import" },
  ] },
];

export function ShortcutsModal({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Keyboard shortcuts" description="Shortcuts pause while you are typing in a field.">
        <div className="space-y-5">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h3 className="mb-2 text-caption font-medium uppercase tracking-wider text-fg-subtle">{g.title}</h3>
              <ul className="space-y-1.5">
                {g.rows.map((r) => (
                  <li key={r.what} className="flex items-center justify-between gap-4 text-body">
                    <span className="text-fg-muted">{r.what}</span>
                    <span className="flex items-center gap-1">{r.keys.map((k, i) => <span key={k} className="flex items-center gap-1">{i > 0 && g.title.startsWith("Go") && <span className="text-caption text-fg-subtle">then</span>}<kbd className="min-w-6 rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-center font-mono text-caption text-fg shadow-soft">{k}</kbd></span>)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
