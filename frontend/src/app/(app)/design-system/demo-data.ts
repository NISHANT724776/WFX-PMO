import type { StatusKey } from "@/components/ui/display";

/** Mock data for the /design-system page only. Nothing here comes from, or goes to, the API. */
export type DemoRow = { id: string; task: string; owner: string; status: StatusKey; progress: number; due: string; health: "green" | "amber" | "red" };

export const DEMO_ROWS: DemoRow[] = [
  { id: "T-101", task: "Stakeholder identification", owner: "Priya Sharma", status: "completed", progress: 100, due: "2026-02-03", health: "green" },
  { id: "T-102", task: "Governance model and escalation matrix", owner: "Arjun Rao", status: "completed", progress: 100, due: "2026-02-05", health: "green" },
  { id: "T-103", task: "Business blueprint: merchandising", owner: "Meera Nair", status: "in_progress", progress: 72, due: "2026-03-12", health: "amber" },
  { id: "T-104", task: "Business blueprint: costing", owner: "Ravi Mehta", status: "in_progress", progress: 45, due: "2026-03-20", health: "red" },
  { id: "T-105", task: "Gap specification review", owner: "Sana Iqbal", status: "on_hold", progress: 30, due: "2026-03-28", health: "amber" },
  { id: "T-106", task: "Data migration: item master", owner: "Meera Nair", status: "not_started", progress: 0, due: "2026-04-10", health: "green" },
  { id: "T-107", task: "Integration: warehouse scanners", owner: "Elin Berg", status: "blocked", progress: 15, due: "2026-04-18", health: "red" },
  { id: "T-108", task: "Report layout mapping", owner: "Arjun Rao", status: "in_progress", progress: 60, due: "2026-04-22", health: "green" },
  { id: "T-109", task: "Configuration and build", owner: "Priya Sharma", status: "not_started", progress: 0, due: "2026-05-15", health: "green" },
  { id: "T-110", task: "UAT round 1", owner: "Sana Iqbal", status: "not_started", progress: 0, due: "2026-06-02", health: "amber" },
  { id: "T-111", task: "End user training", owner: "Ravi Mehta", status: "cancelled", progress: 0, due: "2026-06-20", health: "green" },
  { id: "T-112", task: "Go-live and stabilisation", owner: "Elin Berg", status: "not_started", progress: 0, due: "2026-07-01", health: "amber" },
];

export const DEMO_KPIS = [
  { label: "Active projects", value: 14, trend: 8, good: "up" as const, hint: "vs last month" },
  { label: "Overall progress", value: 68, suffix: "%", trend: 5, good: "up" as const, hint: "plan tasks done" },
  { label: "Late items", value: 176, trend: 12, good: "down" as const, hint: "open and past due" },
  { label: "Milestones this month", value: 9, trend: -3, good: "up" as const, hint: "2 overdue" },
  { label: "Avg. delay", value: 4.6, decimals: 1, suffix: " d", trend: -9, good: "down" as const, hint: "working days" },
  { label: "Customer pending", value: 36, trend: 0, good: "down" as const, hint: "waiting on customer" },
];

export const DEMO_PEOPLE = [
  { name: "Priya Sharma" }, { name: "Arjun Rao" }, { name: "Meera Nair" }, { name: "Ravi Mehta" }, { name: "Sana Iqbal" },
];

export const COMBO = [
  { value: "aurora", label: "Aurora Apparel Pvt Ltd" }, { value: "nordic", label: "Nordic Knitwear AB" }, { value: "tegra", label: "Tegra" }, { value: "shahi", label: "Shahi" },
];
