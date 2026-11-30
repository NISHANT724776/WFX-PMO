/** Which pages need which right. The shell checks this before it draws a page, so nobody lands on a half-loaded screen with a red error. */
type Rule = { prefix: string; perm?: string; account?: string[]; what: string };

const RULES: Rule[] = [
  { prefix: "/admin/users", perm: "users:read", what: "Users and access" },
  { prefix: "/admin/hierarchy", perm: "users:read", what: "Hierarchy" },
  { prefix: "/admin/flex-fields", perm: "custom_fields:write", what: "Flex fields" },
  { prefix: "/admin/audit", perm: "audit:read", what: "The audit log" },
  { prefix: "/admin/dashboard", account: ["admin"], what: "The admin dashboard" },
  { prefix: "/admin/chats", account: ["admin"], what: "Project chats" },
  { prefix: "/masters", perm: "master:read", what: "Masters" },
  { prefix: "/master/", perm: "master:read", what: "Masters" },
  { prefix: "/excel-intelligence", perm: "imports:read", what: "Import" },
  { prefix: "/projects/new", perm: "projects:create", what: "Creating a project" },
];

/** null when the person may open the page; otherwise what to tell them. */
export function denied(path: string, can: (p: string) => boolean, account: string | undefined): { title: string; description: string } | null {
  if (path.startsWith("/projects/") && path.endsWith("/edit") && !can("projects:write")) return { title: "You cannot edit this project", description: "Editing a project needs the Project Manager permission. Ask an Admin or the project manager." };
  for (const r of RULES) {
    if (!(path === r.prefix || path.startsWith(r.prefix + "/") || (r.prefix.endsWith("/") && path.startsWith(r.prefix)))) continue;
    if (r.account && !r.account.includes(account ?? "")) return { title: `${r.what} is for ${r.account.join(" and ")} accounts`, description: "Your account type does not include this page. If you need it, ask an Admin." };
    if (r.perm && !can(r.perm)) return { title: `You do not have access to ${r.what.toLowerCase()}`, description: "Your permission set does not include this page. If you need it, ask an Admin to add it to your access." };
  }
  return null;
}
