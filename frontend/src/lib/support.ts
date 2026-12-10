import { rawFetch } from "@/lib/api";

/** Customers in support and implementation: shapes returned by /support and the words shown for their codes. */

export type Person = { id: string; name: string; designation: string | null; status: string };
export type Role = { id: string; code: string; name: string; function: string; side: "support" | "implementation" | "management"; level: number; is_active: boolean };
export type Slot = { user: Person | null; source: "dedicated" | "customer" | "team" };
export type DeptRow = {
  id: string; department: { id: string; name: string; code: string }; engagement: Engagement; support_type: SupportType | null; report_priority: ReportPriority | null;
  team: { id: string; name: string | null } | null; notes: string | null; slots: Record<string, Slot>; open_tasks: number; overdue_tasks: number;
  projects: { id: string; code: string; name: string; status: string }[];
};
export type Workspace = {
  customer: { id: string; code: string; name: string; engagement: Engagement | null; support_type: SupportType | null; report_priority: ReportPriority | null };
  can_edit: boolean; roles: Role[]; departments: DeptRow[]; customer_slots: Record<string, Person | null>;
  projects: { id: string; code: string; name: string; status: string }[]; open_tasks: number;
};
export type CustomerRow = {
  id: string; code: string; name: string; engagement: Engagement | null; support_type: SupportType | null; report_priority: ReportPriority | null;
  people: { role_id: string; code: string; role: string; names: string[]; users: { id: string; name: string; designation: string | null }[] }[]; user_count: number;
  departments: { name: string; engagement: Engagement; support_type: SupportType | null }[]; projects: number; open_tasks: number; overdue_tasks: number;
};
/** The allocation sheet's column order: the order roles appear in on the Customer Hub, in the task table and on imports. */
export const ROLE_ORDER = ["support_exec_1", "support_exec_2", "escalation_manager", "impl_exec_1", "impl_exec_2", "impl_exec_3", "bi_consultant", "project_manager", "account_manager", "customer_success", "vp"];
export const byRoleOrder = <T extends { code: string }>(list: T[]): T[] => [...list].sort((a, b) => { const i = ROLE_ORDER.indexOf(a.code), j = ROLE_ORDER.indexOf(b.code); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j); });
export type SupportTask = {
  id: string; ref: string; title: string; description: string | null; external_ref: string | null;
  customer: { id: string; name: string; code: string }; department: { id: string; name: string } | null; role: { id: string; name: string; function: string } | null;
  assignee: Person | null; status: TaskStatus; priority: Priority; due_date: string | null; done_on: string | null; overdue: boolean; days_late: number;
  effort_estimate_h: number | null; effort_logged_h: number | null; customer_visible: boolean; can_edit: boolean;
  issue_type: IssueType | null; raised_by: RaisedBy | null; pending_with: PendingWith | null; assigned_team: Team | null; remarks: string | null;
  report_priority: ReportPriority | null; planned_start: string | null; revised_finish: string | null; actual_start: string | null;
  people: Record<string, Slot | { user: Person | null; source: "task" }>; extra: Record<string, string | number | boolean>; files: number; created_at: string | null;
};
export type ExtraCol = { key: string; label: string; type: "text" | "number" | "date" | "select"; options?: string[] };
export type ColumnsConfig = { columns: ExtraCol[]; layout: { labels: Record<string, string>; hidden: string[] } };
export type Dashboard = {
  scope: "open" | "all"; tech_bugs: { client: number; impl: number }; tech_new: { client: number; impl: number }; client_new: number; pending_support: number;
  matrix: Record<Team, Record<IssueType, number>>; total_open: number;
};

export type Engagement = "implementation" | "support" | "on_hold" | "drop";
export type SupportType = "straight" | "low" | "med" | "high" | "complex";
export type TaskStatus = "open" | "in_progress" | "waiting_customer" | "done" | "cancelled";
export type Priority = "low" | "medium" | "high" | "critical";
export type IssueType = "alert_improvement" | "bug" | "ccr" | "configuration" | "data_update" | "explanation" | "new_development" | "performance" | "product_improvement";
export type RaisedBy = "client" | "impl";
export type PendingWith = "support" | "tech" | "client" | "impl";
export type Team = "impl" | "support";
export const ISSUE_TYPE: Record<IssueType, string> = {
  alert_improvement: "Alert Improvements", bug: "Bug", ccr: "CCR", configuration: "Configuration", data_update: "Data Update", explanation: "Explanation",
  new_development: "New Development", performance: "Performance", product_improvement: "Product Improvement",
};
export const RAISED_BY: Record<RaisedBy, string> = { client: "Client", impl: "IMPL" };
export const PENDING_WITH: Record<PendingWith, string> = { support: "Support team", tech: "Tech team", client: "Customer", impl: "IMPL team" };
export const TEAM: Record<Team, string> = { impl: "IMPL Team", support: "Support Team" };
export type ReportPriority = "low" | "med" | "high" | "on_hold";
export const REPORT_PRIORITY: Record<ReportPriority, string> = { low: "Low", med: "Medium", high: "High", on_hold: "On hold" };

export const ENGAGEMENT: Record<Engagement, { label: string; tone: "brand" | "info" | "warning" | "danger" }> = {
  implementation: { label: "Implementation", tone: "brand" },
  support: { label: "Support", tone: "info" },
  on_hold: { label: "On hold", tone: "warning" },
  drop: { label: "Dropped", tone: "danger" },
};
export const SUPPORT_TYPE: Record<SupportType, string> = { straight: "Straight", low: "Low", med: "Medium", high: "High", complex: "Complex" };
export const STATUS: Record<TaskStatus, { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger" }> = {
  open: { label: "Open", tone: "neutral" },
  in_progress: { label: "In progress", tone: "info" },
  waiting_customer: { label: "Waiting on customer", tone: "warning" },
  done: { label: "Done", tone: "success" },
  cancelled: { label: "Cancelled", tone: "danger" },
};
export const PRIORITY: Record<Priority, { label: string; tone: "neutral" | "info" | "warning" | "danger" }> = {
  low: { label: "Low", tone: "neutral" },
  medium: { label: "Medium", tone: "info" },
  high: { label: "High", tone: "warning" },
  critical: { label: "Critical", tone: "danger" },
};
export const SIDE_LABEL: Record<Role["side"], string> = { support: "Support", implementation: "Implementation", management: "Management" };
export const SOURCE_LABEL: Record<Slot["source"], string> = { dedicated: "Named for this department", customer: "Named for the whole customer", team: "From the team" };

export const opts = <K extends string>(m: Record<K, string | { label: string }>) =>
  (Object.keys(m) as K[]).map((k) => ({ value: k, label: typeof m[k] === "string" ? (m[k] as string) : (m[k] as { label: string }).label }));
export const hours = (v: number | null | undefined) => (v == null ? "–" : `${Math.round(v * 10) / 10} h`);

/** POST plain fields and an optional file as multipart form data; JSON back. */
export async function postForm<T>(path: string, fields: Record<string, string | undefined>, file?: File | null): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) form.append(k, v);
  if (file) form.append("file", file);
  const res = await rawFetch(path, { method: "POST", body: form });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const d = (data as { detail?: unknown } | null)?.detail;
    throw new Error(typeof d === "string" ? d : `Request failed (${res.status})`);
  }
  return data as T;
}
