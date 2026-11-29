# Design system and app shell: Step 0 audit (nothing changed)

## 1. Stack
| Item | Found |
|---|---|
| Framework / router | Next.js 16.4.6, App Router, React 19.3.0, TypeScript 5 |
| Build tool | Next.js with Turbopack (`@tailwindcss/turbopack`), `npm run build` |
| CSS | Tailwind CSS 4.3.3 (CSS-first: `@theme` in `src/app/globals.css`, 123 lines), no CSS modules, no component library |
| State / data | None: React state + `fetch` helpers in `src/lib/api.ts`; context providers for auth, toast, quick add, unsaved changes |
| Forms / validation | react-hook-form 7.92, zod 4.6 (added in the accounts phase) |
| Fonts | Geist and Geist Mono through `next/font/google` (self-hosted by Next, no npm package) |
| Icons | Hand-written inline SVG set in `src/components/icons.tsx` |
| Layout component | `src/components/AppShell.tsx` (sidebar, header, breadcrumbs, alerts bell, user link, route progress bar) wrapped by `src/app/(app)/layout.tsx` |
| Auth guard | Client-side in `AppShell` (no token: redirect to `/login`); the backend enforces permissions on every call. `useAuth().can(code)` is the UI hint |
| Existing UI kit | `src/components/ui.tsx`: Button, Input, Select, Label, PageHeader, ErrorBox, Empty, Pager, Badge, Skeleton, Loading, CountUp, and a few more |
| Existing motion | CSS keyframes (`wfx-enter`, `wfx-grow`, `wfx-shimmer`, `wfx-progress`, `wfx-toast`), reduced-motion fallback already in `globals.css` |

## 2. Routes (all must still render inside the new shell)
`/login` (outside the shell) and, inside the shell: `/`, `/projects`, `/projects/[id]`, `/master/[entity]`, `/excel-intelligence`, `/excel-intelligence/[id]`, `/guide`, `/admin/users`, `/admin/flex-fields`, `/admin/audit`. That is 11 pages. There are no `loading.tsx`, `error.tsx` or `not-found.tsx` files yet.

## 3. Dependencies
| Package | Status |
|---|---|
| tailwindcss | installed 4.3.3 |
| zod, react-hook-form | installed (not on your list, already used) |
| Geist font | available through `next/font` (no install needed) |
| lucide-react | missing |
| motion (the current name of framer-motion) | missing |
| cmdk | missing |
| sonner | missing (a working custom toast with undo exists in `Toast.tsx`) |
| next-themes | missing |
| clsx, tailwind-merge, class-variance-authority | missing |
| shadcn/ui | missing (it is a code generator on top of Radix, not a package) |
| Radix primitives (dialog, dropdown-menu, popover, tooltip, tabs, select, checkbox, radio-group, switch, avatar, progress) | missing |
| @fontsource/inter | not needed (Geist chosen) |

## 4. Current shell vs the brief
Already there: collapsible sidebar (icon rail, group folding, mobile drawer), breadcrumbs, Home button, alerts bell, user menu, Quick Add (Alt+Q), route progress bar, toasts with undo, skeletons, count-up KPIs, reduced-motion handling.
Missing: theme system (light / dark / system), design tokens beyond the blue palette, command palette, keyboard shortcuts and cheat sheet, global search trigger, project switcher, spring sidebar, sliding active pill, animated page transitions, most of the component list (Combobox, Switch, Radio, Checkbox, Popover, DropdownMenu, Tooltip, Drawer, ConfirmDialog, DataTable, ErrorState, PermissionDenied, ProgressRing, AvatarGroup...), `/design-system` page.

## 5. Risks to know before installing anything
1. **Dark mode vs existing screens.** Pages use 830 hard-coded `slate-*` / `blue-*` / `white` utility classes and 11 files hold hex colours (charts). Plan: dark mode by re-pointing Tailwind's colour variables under a `.dark` class (the same trick the current blue palette already uses), so no page is rewritten. Charts with inline hex need a follow-up check.
2. **Exit animations.** `AnimatePresence` exit transitions are unreliable with the Next.js App Router (the old page is gone before it can animate out). Plan: enter transitions (fade + slide) and the progress bar, no exit animation.
3. **Bundle.** Plan: `motion` through `LazyMotion` (small core), per-icon lucide imports, Radix pieces only where accessibility is hard to hand-build (dialog, menus, popover, tooltip, select, tabs). No shadcn CLI.
4. **Old CSS clash.** `globals.css` has global rules (tables, the `.fixed.inset-0.z-50` dialog animations). These will be scoped to the legacy pages, not deleted.

## 6. Questions I need answered
1. **Numbering.** This brief calls the design system "Phase 1" and the permission engine "Phase 4". In our work, accounts (Phase 1) is approved, and the permission engine (Phase 2) is built and waiting for your approval. I will treat this as the "Design system" step and use the permission engine that already exists (`can()` plus the matrix), so no placeholder hook is needed. OK?
2. **Which design direction?** Your earlier brief (pmo.hub, pastel cards, Plus Jakarta Sans, light only, 12 fixed sidebar pages) conflicts with this one (indigo to violet, glass, light and dark, Geist or Inter). I will follow this brief and drop the earlier one. OK?
3. **Sidebar sections.** The brief lists Reports and Notifications, which have no pages yet. Add them as disabled "coming soon" items, or leave them out until their pages exist?
