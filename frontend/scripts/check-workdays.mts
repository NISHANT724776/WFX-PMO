// Parity check for src/lib/workdays.ts: the same cases as backend/tests/test_workdays.py.
// Run:  node --experimental-strip-types scripts/check-workdays.mts
import assert from "node:assert/strict";
import { addWorkingDays, buildCal, calculateDelay, countWorkingDays, isWorkingDay, nextWorkingDay, workingDaysBetween, type Holiday } from "../src/lib/workdays.ts";

const H = (date: string, type: Holiday["type"] = "PUBLIC", extra: Partial<Holiday> = {}): Holiday => ({ date, name: "H", type, ...extra });
const plain = buildCal([5, 6], []);
const cal = (...d: string[]) => buildCal([5, 6], d.map((x) => H(x)));
const FRI = "2026-01-02", SAT = "2026-01-03", SUN = "2026-01-04", MON = "2026-01-05", TUE = "2026-01-06";

assert.equal(isWorkingDay(FRI, plain) && !isWorkingDay(SAT, plain) && !isWorkingDay(SUN, plain) && isWorkingDay(MON, plain), true);
assert.equal(addWorkingDays(FRI, 1, plain), MON);
assert.equal(addWorkingDays(FRI, 5, plain), "2026-01-09");
assert.equal(addWorkingDays(SAT, 1, plain), MON);
assert.equal(addWorkingDays(MON, 0, plain), MON);
assert.equal(addWorkingDays(MON, -1, plain), FRI);
assert.equal(addWorkingDays(TUE, -2, plain), FRI);
assert.equal(addWorkingDays(FRI, 1, cal(MON)), TUE);
assert.equal(nextWorkingDay(FRI, cal(MON)), TUE);
assert.equal(addWorkingDays(FRI, 2, cal(MON, TUE)), "2026-01-08");
assert.equal(workingDaysBetween(MON, MON, plain), 0);
assert.equal(workingDaysBetween(FRI, MON, plain), 1);
assert.equal(workingDaysBetween(MON, "2026-01-09", plain), 4);
assert.equal(workingDaysBetween(MON, "2026-01-12", plain), 5);
assert.equal(workingDaysBetween("2026-01-09", MON, plain), -4);
assert.equal(workingDaysBetween(FRI, MON, cal(MON)), 0);
const c2 = cal("2026-03-17", "2026-04-03");
for (let n = 0; n < 40; n++) assert.equal(workingDaysBetween("2026-03-13", addWorkingDays("2026-03-13", n, c2), c2), n);
assert.equal(countWorkingDays(MON, MON, plain), 1);
assert.equal(countWorkingDays(SAT, SAT, plain), 0);
assert.equal(countWorkingDays(MON, "2026-01-09", plain), 5);
assert.equal(countWorkingDays(FRI, MON, plain), 2);
assert.equal(countWorkingDays(MON, "2026-01-09", cal("2026-01-07")), 4);
assert.equal(countWorkingDays("2026-01-09", MON, plain), 0);
const xy = cal("2026-12-25", "2027-01-01");
assert.equal(countWorkingDays("2026-12-21", "2027-01-08", xy), 13);
assert.equal(isWorkingDay("2026-12-25", xy), false);
assert.equal(countWorkingDays("2026-12-24", "2026-12-25", xy), 1);
assert.equal(addWorkingDays("2026-12-24", 1, xy), "2026-12-28");
assert.equal(addWorkingDays("2026-12-30", 2, xy), "2027-01-04");
const g = cal(MON);
assert.equal(calculateDelay("2026-01-07", FRI, 2, g).workingDayDelay, 0);
const r = calculateDelay("2026-01-09", FRI, 2, g);
assert.deepEqual([r.workingDayDelay, r.threshold, r.calendarDayDelay], [2, "2026-01-07", 2]);
const w = calculateDelay("2026-01-12", FRI, 0, plain);
assert.deepEqual([w.workingDayDelay, w.calendarDayDelay], [6, 10]);
assert.deepEqual([calculateDelay(FRI, "2026-01-12", 0, plain).workingDayDelay, calculateDelay(FRI, "2026-01-12", 0, plain).calendarDayDelay], [0, 0]);
assert.deepEqual([calculateDelay(MON, FRI, 0, plain).workingDayDelay, calculateDelay(MON, FRI, 0, plain).calendarDayDelay], [1, 3]);
// merge rules
const rows: Holiday[] = [H("2026-03-02"), H("2026-03-03", "CUSTOMER", { customer_id: "A" }), H("2026-03-04", "CUSTOMER", { customer_id: "B" }), H("2026-03-05", "LOCATION", { location_id: "L1" }),
  H("2026-03-06", "LOCATION", { location_id: "L2" }), H("2026-03-09", "PROJECT", { project_id: "P" }), H("2026-03-10", "PROJECT", { project_id: "Q" })];
const m = buildCal([5, 6], rows, { customerId: "A", locationIds: ["L1"], projectId: "P" });
for (const d of ["2026-03-02", "2026-03-03", "2026-03-05", "2026-03-09"]) assert.equal(m.isWorking(d), false, d);
for (const d of ["2026-03-04", "2026-03-06", "2026-03-10", "2026-03-11"]) assert.equal(m.isWorking(d), true, d);
assert.equal(m.dayType("2026-03-07").type, "WEEKLY_OFF");
assert.throws(() => buildCal([0, 1, 2, 3, 4, 5, 6], []));
console.log("workdays.ts parity: all checks passed");
