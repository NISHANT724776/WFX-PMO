export type Person = { id: string; full_name: string; email: string; designation: string | null; account_type: string; customer_id?: string | null; status?: string; reports_to?: string | null };
export type TeamLevel = { id?: string; name: string; members: Person[]; reports?: Record<string, string | null>; is_management?: boolean };
export type Team = { id: string; name: string; description: string | null; levels: { id: string; name: string; position: number; members: Person[]; is_management?: boolean }[]; member_count: number; project_count: number; kind?: "wfx" | "customer" | "product"; customer_id?: string | null; customer?: string | null };
export type Draft = { id: string | null; kind: "wfx" | "customer" | "product"; customer_id: string | null; name: string; description: string; levels: TeamLevel[] };

export const SUGGESTED = ["Management", "Project Manager", "Assistant Project Manager", "Team"];
export const SUGGESTED_CUSTOMER = ["Sponsor", "Project lead", "Team"];
export const blankDraft = (kind: "wfx" | "customer" | "product" = "wfx", customer_id: string | null = null): Draft => ({ id: null, kind, customer_id, name: "", description: "", levels: (kind === "customer" ? SUGGESTED_CUSTOMER : SUGGESTED).map((name) => ({ name, members: [] })) });
export const fromTeam = (t: Team): Draft => ({ id: t.id, kind: t.kind ?? "wfx", customer_id: t.customer_id ?? null, name: t.name, description: t.description ?? "", levels: t.levels.map((l) => ({ id: l.id, name: l.name, is_management: !!l.is_management, members: l.members, reports: Object.fromEntries(l.members.map((m) => [m.id, m.reports_to ?? null])) })) });

