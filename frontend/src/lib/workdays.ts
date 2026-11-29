/** Working-day arithmetic. The frontend twin of backend/app/core/workdays.py: same conventions, same answers.
 *
 *  addWorkingDays(d, n)       n working days after d (before d when n < 0). d itself need not be a working day. n = 0 returns d.
 *  workingDaysBetween(a, b)   working days in the half-open range (a, b]. Negative when b is before a, 0 when equal.
 *  countWorkingDays(a, b)     working days in the closed range [a, b].
 *  nextWorkingDay(d)          the first working day strictly after d.
 *  calculateDelay(...)        grace days are WORKING days: the threshold is addWorkingDays(target, grace).
 *  Dates are "YYYY-MM-DD" strings, handled in UTC so a time zone never moves a day.
 */
export type DayType = "WORKING" | "WEEKLY_OFF" | "PUBLIC" | "CUSTOMER" | "LOCATION" | "PROJECT";
export type Holiday = { date: string; name: string; type: "PUBLIC" | "CUSTOMER" | "LOCATION" | "PROJECT"; customer_id?: string | null; location_id?: string | null; project_id?: string | null };
export type WorkCal = { isWorking: (iso: string) => boolean; dayType: (iso: string) => { type: DayType; name: string | null } };

const DAY = 86_400_000;
export const toDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const toIso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => toIso(new Date(toDate(iso).getTime() + n * DAY));
export const diffDays = (a: string, b: string) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / DAY);
/** 0 = Monday ... 6 = Sunday, like the backend. */
export const weekday = (iso: string) => (toDate(iso).getUTCDay() + 6) % 7;

const PRECEDENCE = ["PUBLIC", "CUSTOMER", "LOCATION", "PROJECT"] as const;

/** Merge the base weekly offs with the holidays that belong to this project (public, its customer's, its locations', its own). */
export function buildCal(weeklyOffs: number[], holidays: Holiday[], ctx: { customerId?: string | null; locationIds?: string[]; projectId?: string | null } = {}): WorkCal {
  if (new Set(weeklyOffs).size >= 7) throw new Error("A calendar cannot have every weekday off");
  const offs = new Set(weeklyOffs);
  const locs = new Set(ctx.locationIds ?? []);
  const map = new Map<string, { type: Holiday["type"]; name: string }>();
  for (const h of holidays) {
    if (h.type === "CUSTOMER" && (!ctx.customerId || h.customer_id !== ctx.customerId)) continue;
    if (h.type === "LOCATION" && !(h.location_id && locs.has(h.location_id))) continue;
    if (h.type === "PROJECT" && (!ctx.projectId || h.project_id !== ctx.projectId)) continue;
    const cur = map.get(h.date);
    if (!cur || PRECEDENCE.indexOf(h.type) < PRECEDENCE.indexOf(cur.type)) map.set(h.date, { type: h.type, name: h.name });
  }
  return {
    isWorking: (iso) => !offs.has(weekday(iso)) && !map.has(iso),
    dayType: (iso) => { const h = map.get(iso); return h ? { type: h.type, name: h.name } : offs.has(weekday(iso)) ? { type: "WEEKLY_OFF", name: null } : { type: "WORKING", name: null }; },
  };
}

/** A calendar built from the server's day-type preview (GET /calendars/{id}/preview). Dates outside the preview are treated as working days. */
export function calFromPreview(days: { date: string; type: DayType; name: string | null }[]): WorkCal {
  const m = new Map(days.map((d) => [d.date, d]));
  return {
    isWorking: (iso) => (m.get(iso)?.type ?? "WORKING") === "WORKING",
    dayType: (iso) => { const d = m.get(iso); return d ? { type: d.type, name: d.name } : { type: "WORKING", name: null }; },
  };
}

export const isWorkingDay = (iso: string, cal: WorkCal) => cal.isWorking(iso);

export function addWorkingDays(iso: string, n: number, cal: WorkCal): string {
  const step = n >= 0 ? 1 : -1;
  let left = Math.abs(n);
  let cur = iso;
  while (left > 0) { cur = addDays(cur, step); if (cal.isWorking(cur)) left--; }
  return cur;
}
export const nextWorkingDay = (iso: string, cal: WorkCal) => addWorkingDays(iso, 1, cal);

export function workingDaysBetween(a: string, b: string, cal: WorkCal): number {
  if (b < a) return -workingDaysBetween(b, a, cal);
  let n = 0, cur = a;
  while (cur < b) { cur = addDays(cur, 1); if (cal.isWorking(cur)) n++; }
  return n;
}
export function countWorkingDays(a: string, b: string, cal: WorkCal): number {
  if (b < a) return 0;
  return workingDaysBetween(a, b, cal) + (cal.isWorking(a) ? 1 : 0);
}

export function calculateDelay(actual: string, target: string, graceDays: number, cal: WorkCal) {
  const threshold = addWorkingDays(target, Math.max(0, Math.trunc(graceDays)), cal);
  return { workingDayDelay: Math.max(0, workingDaysBetween(threshold, actual, cal)), calendarDayDelay: Math.max(0, diffDays(threshold, actual)), threshold };
}
