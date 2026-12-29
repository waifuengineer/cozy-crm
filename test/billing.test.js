import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, addMonths, duesBetween, isDay, lastDue, monthRange, nextDue, perMonth, unpaidBefore } from "../src/billing.ts";

const line = (frequency, starts_on, ends_on = null, amount = 100) => ({ amount, frequency, starts_on, ends_on });
const days = (schedule, from, to) => duesBetween(schedule, from, to).map((due) => due.on);

test("charges once, on its day", () => {
  const once = line("once", "2026-05-10");
  assert.deepEqual(days(once, "2026-01-01", "2026-12-31"), ["2026-05-10"]);
  assert.deepEqual(days(once, "2026-05-11", "2026-12-31"), []);
  assert.deepEqual(days(once, "2026-01-01", "2026-05-09"), []);
  // Ended before its day: it is never charged.
  assert.deepEqual(days(line("once", "2026-05-10", "2026-05-09"), "2026-01-01", "2026-12-31"), []);
});

test("charges every month, and the 31st comes back after a short month", () => {
  assert.deepEqual(days(line("monthly", "2026-01-31"), "2026-01-01", "2026-05-31"), [
    "2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31",
  ]);
  assert.deepEqual(days(line("monthly", "2028-01-30"), "2028-02-01", "2028-03-31"), ["2028-02-29", "2028-03-30"]);
  assert.deepEqual(days(line("monthly", "2026-11-15"), "2026-12-15", "2027-02-14"), ["2026-12-15", "2027-01-15"]);
});

test("charges every two and three months, wherever the range starts", () => {
  assert.deepEqual(days(line("every_2_months", "2026-11-30"), "2026-01-01", "2027-06-30"), [
    "2026-11-30", "2027-01-30", "2027-03-30", "2027-05-30",
  ]);
  const quarter = line("every_3_months", "2026-01-10");
  assert.deepEqual(days(quarter, "2026-02-01", "2026-10-10"), ["2026-04-10", "2026-07-10", "2026-10-10"]);
  assert.deepEqual(days(quarter, "2026-04-11", "2026-07-09"), []);
});

test("charges fortnights twice a month, whatever day they start", () => {
  const year = (start) => days(line("fortnightly", start), "2026-01-01", "2026-03-31");
  assert.deepEqual(year("2026-01-01"), ["2026-01-01", "2026-01-16", "2026-02-01", "2026-02-16", "2026-03-01", "2026-03-16"]);
  assert.deepEqual(year("2026-01-16"), ["2026-01-16", "2026-02-01", "2026-02-16", "2026-03-01", "2026-03-16"]);
  assert.deepEqual(year("2026-01-15"), ["2026-01-15", "2026-01-31", "2026-02-15", "2026-02-28", "2026-03-15", "2026-03-31"]);
  assert.deepEqual(year("2026-01-31"), ["2026-01-31", "2026-02-15", "2026-02-28", "2026-03-15", "2026-03-31"]);
  assert.deepEqual(year("2026-01-30"), ["2026-01-30", "2026-02-15", "2026-02-28", "2026-03-15", "2026-03-30"]);
  assert.deepEqual(year("2026-02-28"), ["2026-02-28", "2026-03-15", "2026-03-31"]);
  assert.deepEqual(year("2026-01-14"), ["2026-01-14", "2026-01-29", "2026-02-14", "2026-02-28", "2026-03-14", "2026-03-29"]);
  assert.deepEqual(year("2026-01-20"), ["2026-01-20", "2026-02-05", "2026-02-20", "2026-03-05", "2026-03-20"]);
});

test("every start day gives 24 fortnights a year, and charges on the day it starts", () => {
  for (const month of ["01", "02", "04"]) {
    for (let day = 1; day <= Number(monthRange(`2026-${month}`).to.slice(8)); day++) {
      const start = `2026-${month}-${String(day).padStart(2, "0")}`;
      const dues = days(line("fortnightly", start), start, addDays(addMonths(start, 12), -1));
      assert.equal(new Set(dues).size, 24, start);
      assert.equal(dues[0], start, start);
    }
  }
});

test("includes the last day and nothing after it", () => {
  assert.deepEqual(days(line("monthly", "2026-01-05", "2026-03-05"), "2026-01-01", "2027-01-01"), ["2026-01-05", "2026-02-05", "2026-03-05"]);
  assert.deepEqual(days(line("monthly", "2026-01-05", "2026-03-04"), "2026-01-01", "2027-01-01"), ["2026-01-05", "2026-02-05"]);
  assert.equal(lastDue(line("monthly", "2026-01-05", "2026-03-04")), "2026-02-05");
  assert.equal(lastDue(line("every_3_months", "2026-01-31", "2026-06-15")), "2026-04-30");
  assert.equal(lastDue(line("monthly", "2026-01-05")), null);
  assert.equal(lastDue(line("once", "2026-01-05")), "2026-01-05");
  assert.equal(lastDue(line("monthly", "2026-01-05", "2026-01-04")), "");
});

test("knows the next one and the monthly equivalent", () => {
  assert.equal(nextDue(line("every_3_months", "2026-01-31"), "2026-02-01").on, "2026-04-30");
  assert.equal(nextDue(line("monthly", "2027-06-01"), "2026-02-01").on, "2027-06-01");
  assert.equal(nextDue(line("monthly", "2026-01-01", "2026-03-01"), "2026-03-02"), null);
  assert.deepEqual(["once", "fortnightly", "monthly", "every_2_months", "every_3_months"].map((f) => perMonth(line(f, "2026-01-01", null, 600))), [0, 1200, 600, 300, 200]);
});

test("says what is late, oldest first", () => {
  const monthly = line("monthly", "2026-01-10");
  const late = (paid, advance, day, schedule = monthly) => unpaidBefore([{ schedule, paid }], advance, day);
  assert.deepEqual(late(0, 0, "2026-01-10"), []); // due today is not late yet
  assert.deepEqual(late(0, 0, "2026-01-11"), [{ on: "2026-01-10", amount: 100 }]);
  assert.deepEqual(late(150, 0, "2026-03-11"), [{ on: "2026-02-10", amount: 50 }, { on: "2026-03-10", amount: 100 }]);
  assert.deepEqual(late(0, 250, "2026-03-11"), [{ on: "2026-03-10", amount: 50 }]);
  assert.deepEqual(late(1000, 0, "2026-03-11"), []);
});

test("an advance on one line doesn't hide what another one owes", () => {
  const prepaid = { schedule: line("monthly", "2026-01-10"), paid: 1200 };
  const owed = { schedule: line("once", "2026-02-01", null, 500), paid: 0 };
  assert.deepEqual(unpaidBefore([prepaid, owed], 0, "2026-03-01"), [{ on: "2026-02-01", amount: 500 }]);
  // When a line is over, what it got in excess does cover the rest.
  const finished = { schedule: line("monthly", "2026-01-10", "2026-01-31"), paid: 400 };
  assert.deepEqual(unpaidBefore([finished, owed], 0, "2026-03-01"), [{ on: "2026-02-01", amount: 200 }]);
});

test("checks days", () => {
  assert.ok(isDay("2028-02-29"));
  for (const wrong of ["2026-02-29", "2026-13-01", "2026-1-1", "tomorrow", "2026-04-31", ""]) assert.ok(!isDay(wrong), wrong);
  assert.deepEqual(monthRange("2026-02"), { from: "2026-02-01", to: "2026-02-28" });
});

test("a charge that starts again in a short month remembers its day", () => {
  const dues = (frequency, day) => duesBetween({ amount: 1, frequency, starts_on: "2027-02-28", ends_on: null, day }, "2027-02-01", "2027-04-30").map((due) => due.on.slice(5));
  assert.deepEqual(dues("monthly", 31), ["02-28", "03-31", "04-30"]);
  assert.deepEqual(dues("monthly", 29), ["02-28", "03-29", "04-29"]);
  assert.deepEqual(dues("fortnightly", 30), ["02-28", "03-15", "03-30", "04-15", "04-30"]);
  assert.deepEqual(dues("fortnightly", 31), ["02-28", "03-15", "03-31", "04-15", "04-30"]);
});
