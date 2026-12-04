/** Types shared by the calendar and project screens. */
import type { Holiday } from "./workdays";

export type CalendarSummary = { id: string; name: string; description: string | null; is_default: boolean; status: "ACTIVE" | "INACTIVE"; version: number; weekly_offs: number[]; holiday_count: number; project_count: number };
export type HolidayRow = Holiday & { id: string; customer_name?: string | null; location_name?: string | null; project_name?: string | null };
export type CalendarFull = CalendarSummary & { holidays: HolidayRow[] };

export type ProjectStatus = "DRAFT" | "ACTIVE" | "ON_HOLD" | "CLOSED";
export const STATUS_LABEL: Record<ProjectStatus, string> = { DRAFT: "Draft", ACTIVE: "Active", ON_HOLD: "On hold", CLOSED: "Closed" };
export const STATUS_TONE: Record<ProjectStatus, "neutral" | "success" | "warning" | "info"> = { DRAFT: "neutral", ACTIVE: "success", ON_HOLD: "warning", CLOSED: "info" };

export type Chip = { id: string; code: string; name: string; color_count?: number; size_count?: number };
export type ProjectRow = {
  id: string; code: string; name: string; description?: string | null; status: ProjectStatus; customer_id: string; customer_name?: string; customer_code?: string;
  owner_user_id?: string | null; owner_name?: string | null; start_date?: string | null; go_live_date?: string | null; days_to_go_live?: number | null; grace_days?: number; effort_budget_md?: number | null; hours_per_day?: number | null;
  calendar_id?: string | null; calendar_name?: string | null; primary_location_id?: string | null; version: number; needs_review?: boolean; review_notes?: string | null;
  product_chips: Chip[]; locations: { id: string; code: string; name: string; city: string | null; is_primary: boolean }[];
  departments?: { id: string; code: string; name: string }[];
};
export type OwnerOpt = { id: string; full_name: string; email: string; designation: string | null; account_type: string };

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
