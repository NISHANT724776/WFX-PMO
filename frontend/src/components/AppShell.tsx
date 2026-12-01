"use client";

import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import SessionGuard from "@/components/auth/SessionGuard";
import { QuickAddProvider } from "@/components/QuickAdd";
import { MobileNav, Sidebar } from "@/components/shell/Sidebar";
import { crumbsFor } from "@/components/shell/nav-config";
import { PageTransition } from "@/components/shell/PageTransition";
import { ShortcutsModal, useShortcuts } from "@/components/shell/Shortcuts";
import { Topbar } from "@/components/shell/Topbar";
import { Skeleton } from "@/components/ui/skeleton";
import { ToastProvider } from "@/components/ui/toast";
import { UnsavedProvider } from "@/components/Unsaved";
import { PermissionDenied } from "@/components/ui/states";
import TableColumns from "@/components/shell/TableColumns";
import { useAuth } from "@/lib/auth";
import { denied } from "@/lib/route-access";

// the palette (and cmdk) load the first time it is opened, not with the page
const CommandPalette = dynamic(() => import("@/components/shell/CommandPalette"), { ssr: false });

function store(key: string, value?: string): string | null {
  try {
    if (value === undefined) return window.localStorage.getItem(key);
    window.localStorage.setItem(key, value);
  } catch { /* the preference is only a convenience */ }
  return null;
}

/** Sidebar, top bar, command palette and shortcuts around every signed-in page. It stays mounted while pages change. */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const { me, loading, gate, endReason, can } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [paletteLoaded, setPaletteLoaded] = useState(false);
  const [help, setHelp] = useState(false);

  // not signed in (or just signed out): go to sign-in and come back to this page afterwards
  useEffect(() => {
    if (loading || me) return;
    const back = path + window.location.search;
    const q = new URLSearchParams();
    if (endReason && endReason !== "logout") q.set("reason", endReason);
    if (endReason !== "logout" && back !== "/") q.set("returnTo", back);
    router.replace(`/login${q.size ? `?${q}` : ""}`);
  }, [loading, me, endReason, path, router]);
  // a step that must come first: choose your own password, or set up two-step verification
  useEffect(() => {
    if (!me) return;
    if ((me.must_change_password || gate === "password_change_required") && path !== "/change-password") router.replace("/change-password");
    else if ((me.mfa.must_enroll || gate === "mfa_enrollment_required") && !path.startsWith("/settings/security")) router.replace("/settings/security?enroll=1");
  }, [me, gate, path, router]);
  useEffect(() => { setCollapsed(store("wfx_nav_collapsed") === "1"); }, []);
  useEffect(() => { setDrawer(false); }, [path]); // a page change closes the mobile drawer

  const toggle = useCallback(() => setCollapsed((c) => { store("wfx_nav_collapsed", c ? "0" : "1"); return !c; }), []);
  const openPalette = useCallback(() => { setPaletteLoaded(true); setPalette(true); }, []);
  const openHelp = useCallback(() => setHelp(true), []);
  useShortcuts({ onPalette: openPalette, onHelp: openHelp, onToggleSidebar: toggle });

  if (loading || !me) {
    return (
      <div className="flex min-h-screen bg-app" role="status" aria-label="Loading">
        <div className="hidden w-[248px] shrink-0 space-y-3 border-r border-line bg-surface p-4 lg:block"><Skeleton className="h-9 w-32" />{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
        <div className="flex-1 p-6"><Skeleton className="mb-6 h-9 w-56" /><Skeleton className="h-64 w-full" /></div>
      </div>
    );
  }

  return (
    <ToastProvider><UnsavedProvider><QuickAddProvider>
      <div className="flex min-h-screen bg-app text-fg">
        <TableColumns />
        <a href="#main" className="sr-only z-[var(--z-toast)] rounded-ctl bg-brand px-3 py-2 text-brand-on focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
        <div key={path} className="wfx-progress pointer-events-none fixed inset-x-0 top-0 z-[var(--z-toast)] h-0.5 brand-gradient print:hidden" aria-hidden="true" />
        <Sidebar path={path} collapsed={collapsed} onToggle={toggle} />
        <MobileNav open={drawer} onOpenChange={setDrawer} path={path} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar crumbs={crumbsFor(path)} onMenu={() => setDrawer(true)} onSearch={openPalette} />
          <main id="main" tabIndex={-1} className="flex-1 px-3 pb-6 pt-4 outline-none lg:px-6 print:p-0">
            {/* the white card the existing screens were built for; new screens can use PageContainer inside it */}
            <div className="rise min-h-full overflow-x-auto rounded-[28px] border-[1.5px] border-card-edge bg-[var(--bg-shell)] px-5 py-5 shadow-card backdrop-blur-[18px] lg:rounded-[var(--r-shell)] lg:px-6 lg:py-8 print:rounded-none print:border-0 print:bg-transparent print:p-0 print:shadow-none">
              <PageTransition path={path}>{me && denied(path, can, me.account_type) ? <PermissionDenied {...denied(path, can, me.account_type)!} /> : children}</PageTransition>
            </div>
          </main>
        </div>
      </div>
      {paletteLoaded && <CommandPalette open={palette} onOpenChange={setPalette} />}
      <ShortcutsModal open={help} onOpenChange={setHelp} />
      <SessionGuard />
    </QuickAddProvider></UnsavedProvider></ToastProvider>
  );
}
