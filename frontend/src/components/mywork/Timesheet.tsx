"use client";

import { ChevronLeft, ChevronRight, Info } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Row = {
  work_item_id: string; project_id: string; project_code: string; project_name: string; title: string; status: string | null;
  planned_md: number | null; finish: string | null; hours: Record<string, number>;
};
type Sheet = {
  week: string; days: string[]; rows: Row[]; editable_from: string; editable_to: string;
  settings: { hours_per_day: number; require_logging: boolean; log_back_days: number }; totals: Record<string, number>;
};

const key = (wid: string, day: string) => `${wid}|${day}`;
const num = (h: number) => String(Math.round(h * 100) / 100);
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const addDays = (iso: string, n: number) => { const d = utc(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const isWeekend = (iso: string) => { const g = utc(iso).getUTCDay(); return g === 0 || g === 6; };
/** "30 Nov – 6 Dec 2026"; the year is shown once unless the week spans two years */
function range(lo: string, hi: string): string {
  const a = utc(lo), b = utc(hi);
  const dm = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return a.getUTCFullYear() === b.getUTCFullYear() ? `${dm(a)} – ${dm(b)} ${b.getUTCFullYear()}` : `${dm(a)} ${a.getUTCFullYear()} – ${dm(b)} ${b.getUTCFullYear()}`;
}
/** a typed value as hours, or null when it is not a usable number */
function parse(s: string): number | null {
  const t = s.trim();
  if (t === "") return 0;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 24 ? n : null;
}

/** My timesheet: the hours I spent on each of my tasks, day by day, one week at a time. */
export default function Timesheet() {
  const toast = useToast();
  const [week, setWeek] = useState<string | null>(null); // null = this week
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setSheet(null); setErr(null);
    api<Sheet>(`/my/timesheet${week ? `?week=${week}` : ""}`)
      .then((s) => { if (live) { setSheet(s); setDrafts({}); } })
      .catch((e) => { if (live) setErr(e instanceof Error ? e.message : "Could not load your timesheet"); });
    return () => { live = false; };
  }, [week, tick]);

  const saved = useCallback((wid: string, day: string) => sheet?.rows.find((r) => r.work_item_id === wid)?.hours[day] ?? 0, [sheet]);

  // the cells whose typed value differs from what is saved
  const changes = useMemo(() => {
    const out: { work_item_id: string; date: string; hours: number }[] = [];
    let invalid = 0;
    for (const [k, v] of Object.entries(drafts)) {
      const [wid, day] = k.split("|");
      const h = parse(v);
      if (h === null) { invalid++; continue; }
      if (h !== saved(wid, day)) out.push({ work_item_id: wid, date: day, hours: h });
    }
    return { cells: out, invalid };
  }, [drafts, saved]);
  const dirty = changes.cells.length > 0 || changes.invalid > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function go(to: string | null) {
    if (dirty && !window.confirm("You have hours that are not saved. Leave this week and lose them?")) return;
    setDrafts({});
    setWeek(to);
  }

  async function save() {
    if (!changes.cells.length || changes.invalid) return;
    setBusy(true);
    try {
      await api("/my/timesheet", { method: "PUT", body: { cells: changes.cells } });
      toast.success(`Saved ${changes.cells.length} change${changes.cells.length === 1 ? "" : "s"}.`);
      setTick((n) => n + 1);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save your hours");
    } finally { setBusy(false); }
  }

  const nav = (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" size="icon-sm" aria-label="Previous week" disabled={!sheet} onClick={() => sheet && go(addDays(sheet.week, -7))}><ChevronLeft className="size-4" aria-hidden="true" /></Button>
      <Button variant="secondary" size="sm" onClick={() => go(null)}>This week</Button>
      <Button variant="secondary" size="icon-sm" aria-label="Next week" disabled={!sheet} onClick={() => sheet && go(addDays(sheet.week, 7))}><ChevronRight className="size-4" aria-hidden="true" /></Button>
      {sheet && <span className="ml-1 text-body font-medium text-fg">{range(sheet.days[0], sheet.days[6])}</span>}
    </div>
  );

  if (err) return <div className="space-y-4">{nav}<ErrorState description={err} onRetry={() => setTick((n) => n + 1)} /></div>;
  if (!sheet) return (
    <div className="space-y-4" role="status" aria-label="Loading your timesheet">{nav}<Skeleton className="h-10" /><Skeleton className="h-48" /></div>
  );

  const hpd = sheet.settings.hours_per_day || 8;
  const today = sheet.editable_to;
  const editable = (day: string) => day >= sheet.editable_from && day <= sheet.editable_to;
  const lockedWhy = (day: string) => day > sheet.editable_to
    ? "You can only log time up to today"
    : `Time can be logged from ${fmt(sheet.editable_from)} to today. Ask your admin if you need to change older days.`;
  const cellValue = (r: Row, day: string) => drafts[key(r.work_item_id, day)] ?? (r.hours[day] ? num(r.hours[day]) : "");
  const cellHours = (r: Row, day: string) => parse(cellValue(r, day)) ?? 0;
  const dayTotal = (day: string) => sheet.rows.reduce((s, r) => s + cellHours(r, day), 0);
  const rowTotal = (r: Row) => sheet.days.reduce((s, d) => s + cellHours(r, d), 0);
  const weekTotal = sheet.days.reduce((s, d) => s + dayTotal(d), 0);
  const missing = sheet.settings.require_logging
    ? sheet.days.filter((d) => d <= today && d >= sheet.editable_from && !isWeekend(d) && (sheet.totals[d] ?? 0) === 0)
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {nav}
        <div className="flex items-center gap-2">
          {changes.invalid > 0 && <span className="text-small text-danger">Use a number from 0 to 24</span>}
          {!changes.invalid && changes.cells.length > 0 && <span className="text-small text-fg-muted">{changes.cells.length} unsaved change{changes.cells.length === 1 ? "" : "s"}</span>}
          <Button variant="ghost" size="sm" disabled={!dirty || busy} onClick={() => setDrafts({})}>Discard</Button>
          <Button size="sm" loading={busy} disabled={!changes.cells.length || changes.invalid > 0} onClick={() => void save()}>Save</Button>
        </div>
      </div>

      {missing.length > 0 && sheet.rows.length > 0 && (
        <p className="flex items-start gap-2 rounded-ctl bg-warning-soft px-3 py-2 text-small text-warning">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>Logging time is required: nothing is logged yet for {missing.map((d) => utc(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })).join(", ")}.</span>
        </p>
      )}

      {sheet.rows.length === 0 ? (
        <EmptyState title="No tasks to log time on this week" description="Tasks you are responsible for or assigned to show up here, so you can note the hours you spend on them." />
      ) : (
        <section aria-label="Timesheet" className="overflow-x-auto rounded-card border-[1.5px] border-card-edge bg-surface shadow-card">
          <table className="w-full min-w-[760px] border-collapse text-small">
            <thead>
              <tr className="border-b-[1.5px] border-line text-left text-caption font-semibold uppercase tracking-wide text-fg-muted">
                <th scope="col" className="sticky left-0 z-10 min-w-[220px] bg-surface px-4 py-2.5">Task</th>
                {sheet.days.map((d) => (
                  <th key={d} scope="col" className={cn("w-[72px] px-1 py-2.5 text-center", isWeekend(d) && "bg-surface-2 text-fg-subtle", d === today && "text-primary")}>
                    <span className="block">{utc(d).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}</span>
                    <span className="block font-normal normal-case tracking-normal">{utc(d).getUTCDate()}</span>
                  </th>
                ))}
                <th scope="col" className="w-[72px] px-3 py-2.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((r) => {
                const t = rowTotal(r);
                return (
                  <tr key={r.work_item_id} className="border-b border-line/70">
                    <th scope="row" className="sticky left-0 z-10 max-w-[280px] bg-surface px-4 py-2 text-left font-normal">
                      <span className="block truncate text-caption font-semibold text-fg-muted" title={r.project_name}>{r.project_code}</span>
                      <Link href={`/projects/${r.project_id}?tab=Plan&task=${r.work_item_id}`} className="block truncate text-body font-medium text-fg hover:underline" title={r.title}>{r.title}</Link>
                      {r.planned_md != null && <span className="block text-caption text-fg-subtle">Planned {num(r.planned_md)} man-day{r.planned_md === 1 ? "" : "s"}</span>}
                    </th>
                    {sheet.days.map((d) => {
                      const k = key(r.work_item_id, d);
                      const v = cellValue(r, d);
                      const bad = parse(v) === null;
                      const changed = k in drafts && !bad && (parse(v) ?? 0) !== (r.hours[d] ?? 0);
                      const open = editable(d);
                      return (
                        <td key={d} className={cn("px-1 py-2 text-center", isWeekend(d) && "bg-surface-2")}>
                          <input type="number" inputMode="decimal" min={0} max={24} step={0.5} value={v} disabled={!open}
                            title={open ? undefined : lockedWhy(d)}
                            aria-label={`Hours on ${r.title}, ${fmt(d)}`}
                            onChange={(e) => { const val = e.target.value; setDrafts((x) => ({ ...x, [k]: val })); }}
                            className={cn("h-9 w-16 rounded-ctl border-[1.5px] bg-surface px-1.5 text-center text-small tabular text-fg outline-none focus:border-brand disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-fg-subtle",
                              bad ? "border-danger" : changed ? "border-brand" : "border-line-strong")} />
                        </td>
                      );
                    })}
                    <td className="px-3 py-2 text-right font-medium tabular">{t ? num(t) : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-[1.5px] border-line font-semibold">
                <th scope="row" className="sticky left-0 z-10 bg-surface px-4 py-2.5 text-left">Day total</th>
                {sheet.days.map((d) => {
                  const t = dayTotal(d);
                  return (
                    <td key={d} className={cn("px-1 py-2.5 text-center tabular", isWeekend(d) && "bg-surface-2",
                      t > 24 ? "bg-danger-soft text-danger" : t > hpd ? "bg-warning-soft text-warning" : t ? "text-fg" : "text-fg-subtle")}
                      title={t > 24 ? "More than 24 hours in one day" : t > hpd ? `More than a normal day of ${num(hpd)} hours` : undefined}>
                      {t ? num(t) : "–"}
                    </td>
                  );
                })}
                <td className="px-3 py-2.5 text-right tabular">{num(weekTotal)}</td>
              </tr>
            </tfoot>
          </table>
        </section>
      )}

      {sheet.rows.length > 0 && (
        <p className="text-small text-fg-muted">
          This week: <b className="font-semibold text-fg">{num(weekTotal)} hours</b> = <b className="font-semibold text-fg">{num(weekTotal / hpd)} man-days</b> (a day is {num(hpd)} hours).
          {" "}You can log time from {fmt(sheet.editable_from)} up to today.
        </p>
      )}
    </div>
  );
}
