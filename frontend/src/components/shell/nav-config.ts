import { BarChart3, Bell, MessagesSquare, BookOpen, Building2, CalendarDays, Database, FileSpreadsheet, FolderKanban, LayoutDashboard, ListChecks, MapPin, Network, Package, ScrollText, ShieldCheck, SlidersHorizontal, Tags, Users, type LucideIcon } from "lucide-react";

/**
 * The whole navigation as data. The sidebar, the command palette, the breadcrumbs and the G-then-letter shortcuts all read this.
 * `perm` is checked with useAuth().can(): it only decides what is SHOWN. The backend enforces every permission regardless.
 * (The permission engine is already in place: `perm` takes the old codes ("projects:read") or matrix cells ("plan.view").)
 */
export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  perm?: string;
  soon?: boolean; // shown disabled with a "Soon" tag: the page does not exist yet
  match?: string; // path prefix that marks this item active (defaults to href)
  matchAny?: string[]; // several exact paths that mark it active (the landing pages by account type)
  keys?: string; // keyboard shortcut, e.g. "G D"
  keywords?: string[]; // extra words the command palette matches
  palette?: "only"; // not in the sidebar, but reachable from the palette
  children?: NavItem[];
};
export type NavGroup = { group: string; items: NavItem[] };

export const NAV: NavGroup[] = [
  { group: "Overview", items: [{ href: "/", label: "Dashboard", icon: LayoutDashboard, keys: "G D", matchAny: ["/", "/dashboard", "/admin/dashboard", "/portal"], keywords: ["home", "overview", "kpi", "portal"] }] },
  { group: "Work", items: [{ href: "/my-tasks", label: "My tasks", icon: ListChecks, perm: "projects:read", keys: "G T", keywords: ["inbox", "assigned", "overdue", "due today", "my work"] }, { href: "/projects", label: "Projects", icon: FolderKanban, perm: "projects:read", keys: "G P", keywords: ["plan", "gantt", "tracker"] }, { href: "/customers", label: "Customer Hub", icon: Building2, perm: "master:read", keys: "G C", keywords: ["support", "implementation", "allocation", "workload", "departments", "support tasks"] }] },
  {
    group: "Data",
    items: [
      {
        href: "/masters", label: "Masters", icon: Database, perm: "master:read", match: "/master", keys: "G M", keywords: ["master data", "customers", "products", "locations", "item master"],
        children: [
          { href: "/masters", label: "Customers", icon: Building2, perm: "master:read", keywords: ["mapping", "contacts"] },
          { href: "/masters/products", label: "Products", icon: Package, perm: "master:read", keywords: ["item master", "colors", "sizes", "variants", "sku"] },
          { href: "/masters/locations", label: "Locations & calendars", icon: MapPin, perm: "master:read", keywords: ["calendar", "calendars", "holidays", "working days", "weekly off", "sites"] },
          { href: "/masters/drafts", label: "Drafts to review", icon: ListChecks, perm: "master:read", keywords: ["draft", "approve", "review", "import", "new masters"] },
          { href: "/masters/templates", label: "Milestone templates", icon: ListChecks, perm: "master:read", keywords: ["template", "milestones", "stages", "project plan"] },
          { href: "/master/departments", label: "Departments", icon: Network, perm: "master:read" },
          { href: "/master/status-configs", label: "Status words", icon: Tags, perm: "master:read" },
        ],
      },
      { href: "/excel-intelligence", label: "Import", icon: FileSpreadsheet, perm: "imports:read", match: "/excel-intelligence", keys: "G I", keywords: ["excel", "upload", "smart import", "workbook"] },
    ],
  },
  { group: "Insight", items: [
    { href: "/reports", label: "Reports", icon: BarChart3, perm: "projects:read", keys: "G R", keywords: ["export", "print", "status report", "portfolio", "health"] },
    { href: "/notifications", label: "Notifications", icon: Bell, keywords: ["escalation", "delay", "digest", "email"] },
  ] },
  {
    group: "Administration",
    items: [{
      href: "/admin/users", label: "Administration", icon: ShieldCheck, perm: "users:read", match: "/admin", keywords: ["settings", "access"],
      children: [
        { href: "/admin/users", label: "Users and access", icon: Users, perm: "users:read", keywords: ["permissions", "roles", "permission sets"] },
        { href: "/admin/hierarchy", label: "Hierarchy", icon: Network, perm: "users:read", keywords: ["escalation", "levels", "org chart", "reporting"] },
        { href: "/admin/flex-fields", label: "Flex fields", icon: SlidersHorizontal, perm: "custom_fields:write", keywords: ["custom fields"] },
        { href: "/admin/chats", label: "Project chats", icon: MessagesSquare, perm: "audit:read", keywords: ["chat", "messages", "conversations", "team"] },
        { href: "/admin/audit", label: "Audit log", icon: ScrollText, perm: "audit:read", keywords: ["history", "changes"] },
      ],
    }],
  },
  { group: "Account", items: [{ href: "/settings/security", label: "Security and sessions", icon: ShieldCheck, palette: "only", keywords: ["password", "mfa", "two-step", "devices", "sign-in history", "sign out"] }] },
  { group: "Help", items: [{ href: "/guide", label: "How it works", icon: BookOpen, palette: "only", keywords: ["guide", "help", "stages"] }] },
];

/** Every real destination (parents and children, "soon" items excluded), in order. */
export function flatNav(can: (p: string) => boolean): (NavItem & { group: string; parent?: string })[] {
  const out: (NavItem & { group: string; parent?: string })[] = [];
  for (const g of NAV) for (const i of g.items) {
    if (i.soon || (i.perm && !can(i.perm))) continue;
    if (i.children) { for (const c of i.children) if (!c.perm || can(c.perm)) out.push({ ...c, group: g.group, parent: i.label }); }
    else out.push({ ...i, group: g.group });
  }
  return out;
}

export const isActive = (item: NavItem, path: string) => {
  if (item.matchAny) return item.matchAny.includes(path);
  const base = item.match ?? item.href;
  return base === "/" ? path === "/" : path === base || path.startsWith(base + "/");
};

/** Breadcrumb trail for a path, built from the nav config. Ids in the path show as "Details". */
export function crumbsFor(path: string): { label: string; href?: string }[] {
  if (path === "/" || path === "/dashboard" || path === "/admin/dashboard" || path === "/portal") return [{ label: path === "/portal" ? "Portal" : "Dashboard" }];
  for (const g of NAV) for (const i of g.items) {
    const hits = (i.children ?? []).filter((c) => path === c.href || path.startsWith(c.href + "/")).sort((a, b) => b.href.length - a.href.length);  // the most specific child wins (/masters/calendars over /masters)
    for (const c of hits.slice(0, 1)) {
      const rest = path.slice(c.href.length).split("/").filter(Boolean);
      return [{ label: i.label, href: i.href }, { label: c.label, href: rest.length ? c.href : undefined }, ...(rest.length ? [{ label: "Details" }] : [])];
    }
    if (!i.children && isActive(i, path)) {
      const rest = path.slice(i.href.length).split("/").filter(Boolean);
      return [{ label: i.label, href: rest.length ? i.href : undefined }, ...(rest.length ? [{ label: "Details" }] : [])];
    }
    if (i.children && isActive(i, path)) return [{ label: i.label }, { label: "Details" }];
  }
  const seg = path.split("/").filter(Boolean);
  const first = (seg[0] ?? "").replace(/-/g, " ");
  return [{ label: first.charAt(0).toUpperCase() + first.slice(1) }, ...(seg.length > 1 ? [{ label: "Details" }] : [])];
}
