# Design system and app shell: changelog and test checklist

Status: built, **waiting for your "Phase 1 approved"**. Nothing from the next step has been started.
Assumptions I made when you approved the install without answering the three questions (tell me if any is wrong):
1. This is the "design system" step. The permission engine already exists, so the sidebar filters by the existing `can()` checks (old codes such as `projects:read` or matrix cells such as `plan.view`); no placeholder hook was needed.
2. This brief wins over the earlier pastel "pmo.hub" brief (indigo to violet, glass, light and dark, Geist).
3. Reports and Notifications are shown disabled with a "Soon" tag, because those pages do not exist yet.

## What was added
**Tokens** (`src/styles/tokens.css`, mapped to Tailwind in `globals.css`): brand (indigo to violet gradient), neutral surfaces, semantic colours, status colours (Not started, In progress, On hold, Blocked, Completed, Cancelled), health (Red, Amber, Green), glass, overlay, elevated, an 8 px spacing scale, radius scale, soft layered shadows plus glow for focus, a type scale (display, h1 to h4, body, small, caption) with tabular numerals on every number, motion durations (120 / 200 / 300 ms) and easings, spring presets (gentle, snappy, bouncy in `src/lib/motion.ts`), a z-index scale, light and dark values for all of it, and a customer-branding hook (`--brand`, helper `setCustomerBrand()` in `src/lib/theme.tsx`).

**Theme**: light, dark and system; saved in the browser; a tiny script in `<head>` applies it before first paint (no flash); sun-to-moon morph toggle; colours cross-fade for 300 ms; follows the operating system while on "System". The old screens follow the theme too: their blue / slate / green / red / amber colour scales are re-pointed in dark mode (no page was edited).

**Components** (`src/components/ui/`): Button; Input, Textarea, Select, Combobox, Checkbox, Radio, Switch, DatePicker shell, FormField (label tied to the control, helper and error linked, shake on error), EmailInput with a live valid / invalid mark; Badge, StatusChip, Avatar, AvatarGroup; Card (default, glass, elevated, flat, interactive); Tabs with a sliding indicator; Tooltip, Popover, DropdownMenu; Dialog, Drawer (spring-shaped slide), ConfirmDialog; Toast system (success, error, warning, info, undo, timer bar); Skeletons (text, card, table, chart); DataTable (sticky header, sort, select, density, paging, loading and empty rows); EmptyState, ErrorState, PermissionDenied (closing lock, Request access); ProgressBar, ProgressRing, KpiCard with count-up; Breadcrumbs; PageContainer with staggered entrance.

**Shell** (`src/components/shell/`, `AppShell.tsx`): sidebar built from a config array (`nav-config.ts`) and filtered by permission, collapsible with a spring, expands over the page on hover, sliding active pill, mobile drawer; top bar with search trigger, project switcher, theme toggle, notification bell (pulse-ready), Quick Add (+), user menu; command palette (Ctrl or Cmd + K: pages, Create, theme, recent pages, search placeholder, keyboard hints; loaded on first open); shortcuts (Ctrl/Cmd+K, G then D / P / I, `?` cheat sheet, `[` toggles the sidebar, Alt+Q Quick Add); breadcrumbs from the same config; enter transition on every page; thin gradient loading bar; persistent layout; skip-to-content link.

**/design-system**: every component and state, in the current theme or light and dark side by side. Developer only: in production it shows the "page could not be found" screen unless `NEXT_PUBLIC_SHOW_DESIGN_SYSTEM=1`.

**Quality tooling**: `npm run contrast` checks the token colour pairs for WCAG AA in both themes (all pass).

## New libraries (exact versions, all approved)
lucide-react 1.80.0, motion 14.14.0, cmdk 1.1.1, clsx 2.1.1, tailwind-merge 3.7.1, class-variance-authority 0.7.1, and Radix primitives (dialog, dropdown-menu, popover, tooltip, tabs, select, checkbox, radio-group, switch, avatar, progress). Not installed: sonner (the toast system is built in), next-themes (a 60-line provider does it), shadcn CLI.

## Files
Created: `src/styles/tokens.css`; `src/lib/{cn.ts,motion.ts,theme.tsx}`; `src/components/Providers.tsx`; `src/components/ui/{button,form,display,navigation,overlays,toast,skeleton,states,progress,data-table,page-container}.tsx`; `src/components/shell/{nav-config.ts,Sidebar.tsx,Topbar.tsx,ThemeToggle.tsx,CommandPalette.tsx,Shortcuts.tsx,PageTransition.tsx}`; `src/app/(app)/design-system/{page.tsx,client.tsx,demo-data.ts}`; `scripts/contrast-check.mjs`.
Modified: `src/app/layout.tsx`, `src/app/globals.css`, `src/components/AppShell.tsx` (rewritten), `src/components/Toast.tsx` (now re-exports the new toast system), `src/components/QuickAdd.tsx` (floating button only on small screens), `src/components/ui/` and the legacy `src/components/ui.tsx` are separate files that coexist, `package.json` and lock file.
Moved (so pages can opt out of the dev-only "instant navigation" notice): `(app)/page.tsx` to `home.tsx`, `(app)/projects/page.tsx`, `(app)/admin/flex-fields/page.tsx` and `login/page.tsx` to `client.tsx`, each with a one-line server wrapper; `(app)/guide/page.tsx` got the export.
No page internals were rewritten.

## Known limits (honest list)
- The sidebar's width change is the one layout animation (a single element, spring). Everything else animates transform or opacity.
- Pages enter with a fade and slide; there is no exit animation, because exit animations are unreliable in the Next.js App Router.
- In the "Light and dark" side-by-side view, popups (menus, dialogs, toasts) use the page's current theme: they render outside the preview panel.
- The old pages still use the legacy `ui.tsx` components and Tailwind colour classes, so they follow the theme through the re-pointed colours, not through the new components. Moving them across is later work.
- Search records, Reports and Notifications are placeholders marked "Soon".

## Test checklist
Ticked = I checked it myself in this session. Unticked = please check (needs your eyes or a real keyboard; the browser pane I drive reported the page as hidden, so I could not judge painted visuals or animation smoothness).
- [x] Theme choice persists after a refresh (dark stayed dark; the init script runs before first paint, so there is no flash by design)
- [ ] No flash on load: reload a few times in dark mode and watch the first frame
- [x] Light and dark pass contrast (`npm run contrast`: all token pairs, plus the old screens' re-pointed colours, meet AA)
- [ ] Sidebar collapses and expands smoothly with the mouse (state toggles correctly with `[`; smoothness is yours to judge); hover over the collapsed rail to see it open
- [ ] Sidebar works as a drawer on mobile (the hamburger shows below 1024 px; open it and tap an item)
- [x] Ctrl or Cmd + K opens the palette; typing filters; Enter on "Light theme" switches the theme
- [x] G then P goes to Projects; `?` opens the cheat sheet; `[` toggles the sidebar
- [x] Every existing route loads inside the shell with the right breadcrumb and active item (all 11 checked)
- [ ] Page transitions run (a short fade and slide) and are skipped with "reduce motion" on in your system settings
- [x] /design-system shows all 11 sections, the 12-row table (5 per page), 6 KPI cards, 5 avatars and every toast type
- [ ] Press Tab from the top of /design-system: focus is visible on every control, and Esc closes menus and dialogs
- [x] No horizontal scrolling at 360, 768, 1024 and 1440 px; sidebar from 1024 px, hamburger below
- [x] Build passes; lint and type-check are clean; no new lint errors
- [ ] No console errors in your browser (dev server only logs a Next.js hot-reload notice when it restarts)

## Demo data
On /design-system: 12 table rows with mixed statuses (`demo-data.ts`), 6 KPI cards, 5 avatars, buttons for every toast type (including one with Undo). It is mock data only; nothing is sent to or read from the API.
