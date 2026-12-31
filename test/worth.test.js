// What each project is worth and how it looks, day by day. No server needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { moneyOf, plantOf, plantSizes, unpaid } from "../src/worth.ts";

const TODAY = "2026-06-15";
const MX = { id: "bus_1", name: "Studio", currency: "MXN", timezone: "America/Mexico_City", folder_url: null, plant_sizes: null };
let ids = 0;
const charge = (pesos, frequency, starts_on, ends_on = null, more = {}) => ({ id: `chg_${ids++}`, name: null, amount: pesos * 100, frequency, starts_on, ends_on, installments: 0, paid: 0, ...more });
const stage = (status, charges = [], more = {}) => ({ id: `stg_${ids++}`, name: "Work", status, amount: null, won_on: status === "won" ? "2026-01-01" : null, ended_on: null, reason: null, charges, ...more });
const project = (stages, more = {}) => ({ id: "prj_1", name: "House", business: MX, clients: [], todos: [], advance: 0, stages, ...more });
const paidUp = (line) => ({ ...line, paid: 1e12 });
const look = (project, day = TODAY) => {
  const { place, kind, size, season } = plantOf(project, day);
  return `${place} ${kind} ${size} ${season}`;
};

test("fixed income is only what repeats, taken to a month", () => {
  const all = project([
    stage("won", [
      charge(3000, "monthly", "2026-01-10"),
      charge(500, "fortnightly", "2026-01-01"),
      charge(6000, "every_3_months", "2026-02-01"),
      charge(9000, "once", "2026-06-20"),
      charge(2000, "monthly", "2026-04-30", "2026-09-30", { installments: 1 }),
      charge(800, "monthly", "2026-07-01"), // hasn't started
      charge(700, "monthly", "2026-01-01", "2026-05-31"), // over
    ]),
    stage("proposal", [charge(100, "monthly", "2026-01-01")], { amount: 500000 }),
  ]);
  const money = moneyOf(all, TODAY);
  assert.equal(money.fixed, (3000 + 1000 + 2000) * 100);
  assert.equal(money.month, (3000 + 1000 + 9000 + 2000) * 100);
  assert.equal(money.potential, 500000);
  assert.equal(moneyOf(all, TODAY, "2026-08").month, (3000 + 1000 + 6000 + 2000 + 800) * 100);
});

test("without a quote, the potential is a year of its charges", () => {
  assert.equal(moneyOf(project([stage("negotiation", [charge(1000, "monthly", "2026-07-01")])]), TODAY).potential, 12 * 1000 * 100);
  assert.equal(moneyOf(project([stage("lead")]), TODAY).potential, 0);
  // And it doesn't grow while nobody closes it.
  const waiting = project([stage("negotiation", [charge(1000, "monthly", "2026-01-01")])]);
  assert.deepEqual(["2026-01-01", "2026-09-01", "2028-01-01"].map((day) => moneyOf(waiting, day).potential), [1200000, 1200000, 1200000]);
});

test("late starts the day after it was due, and payments cover the oldest first", () => {
  const line = charge(1000, "monthly", "2026-04-15");
  const owes = (paid, day, advance = 0) => unpaid(project([stage("won", [{ ...line, paid: paid * 100 }])], { advance: advance * 100 }), day).map((due) => `${due.on} ${due.amount / 100}`);
  assert.deepEqual(owes(1000, "2026-05-15"), []);
  assert.deepEqual(owes(1000, "2026-05-16"), ["2026-05-15 1000"]);
  assert.deepEqual(owes(1300, "2026-06-16"), ["2026-05-15 700", "2026-06-15 1000"]);
  assert.deepEqual(owes(1000, "2026-06-16", 1500), ["2026-06-15 500"]);
  assert.deepEqual(unpaid(project([stage("proposal", [line])]), "2026-12-01"), []);
});

test("cancelling ends the charges that day. What was due is still owed", () => {
  const over = project([stage("cancelled", [charge(1000, "monthly", "2026-04-15")], { won_on: "2026-04-15", ended_on: "2026-05-20" })]);
  assert.deepEqual(unpaid(over, "2026-09-01").map((due) => due.on), ["2026-04-15", "2026-05-15"]);
  assert.equal(moneyOf(over, TODAY).fixed, 0);
  assert.deepEqual(["2026-05", "2026-06"].map((month) => moneyOf(over, TODAY, month).month), [100000, 0]);
});

test("a pot until it is won, then a tree if it repeats and a bush if it doesn't", () => {
  assert.equal(look(project([stage("lead")])), "pot bush 1 green");
  assert.equal(look(project([stage("won")])), "bed bush 1 green");
  assert.equal(look(project([stage("won", [charge(3000, "monthly", "2026-01-10")])])), "bed tree 2 green");
  assert.equal(look(project([stage("won", [charge(200000, "once", "2026-12-10")])])), "bed bush 3 green");
  assert.equal(look(project([stage("won", [charge(40000, "monthly", "2026-06-20", "2027-05-20", { installments: 1 })])])), "bed bush 4 green");
  assert.equal(look(project([stage("lost")])), "gone bush 1 green");
});

test("sizes follow the currency, or what the business says", () => {
  assert.deepEqual(plantSizes({ ...MX, currency: "USD" }), [150000, 600000, 2000000]);
  assert.deepEqual(plantSizes({ ...MX, plant_sizes: "[100,200,300]" }), [100, 200, 300]);
  const own = { ...MX, plant_sizes: "[100,200,300]" };
  assert.match(look(project([stage("won", [charge(1, "monthly", "2026-01-10")])], { business: own })), /tree 4/);
});

test("autumn with a month or less to charge, then winter, then finished", () => {
  const line = paidUp(charge(4000, "monthly", "2026-01-31", "2026-08-31"));
  const house = project([stage("won", [line])]);
  assert.equal(look(house, "2026-07-30"), "bed tree 2 green");
  assert.equal(look(house, "2026-07-31"), "bed tree 2 autumn");
  assert.equal(look(house, "2026-08-31"), "bed tree 2 autumn");
  assert.equal(look(house, "2026-09-01"), "bed tree 2 winter");
  assert.equal(look(house, "2026-10-30"), "bed tree 2 winter");
  assert.equal(look(house, "2026-10-31"), "finished tree 2 winter");
});

test("it doesn't leave while something is late", () => {
  const owes = project([stage("won", [charge(3000, "once", "2026-01-31")])]);
  assert.match(look(owes, "2026-12-31"), /^bed/);
  const todo = { id: "tdo_1", text: "Ask for the keys", due_on: "2026-02-10", client_id: null, client: null };
  assert.match(look(project([stage("won", [paidUp(charge(3000, "once", "2026-01-31"))])], { todos: [todo] }), "2026-12-31"), /^bed/);
});

test("a new stage in negotiation keeps it green, and winning it brings it back", () => {
  const old = stage("won", [paidUp(charge(3000, "monthly", "2025-01-31", "2025-08-31"))]);
  assert.match(look(project([old, stage("negotiation")])), /^bed tree \d winter/);
  assert.equal(look(project([old, stage("won", [charge(5000, "monthly", "2026-06-20")])])), "bed tree 2 green");
  const ending = stage("won", [paidUp(charge(3000, "monthly", "2026-01-31", "2026-06-30"))]);
  assert.match(look(project([ending])), /autumn/);
  assert.match(look(project([ending, stage("proposal")])), /green/);
});

test("cancelled is a dry trunk for 30 days", () => {
  const over = project([stage("cancelled", [paidUp(charge(3000, "monthly", "2026-01-10"))], { won_on: "2026-01-10", ended_on: "2026-05-20" })]);
  assert.equal(look(over, "2026-06-19"), "bed tree 2 dry");
  assert.match(look(over, "2026-06-20"), /^gone/);
  // Losing another stage later doesn't bring it back.
  over.stages.push(stage("lost", [], { ended_on: "2026-06-25" }));
  assert.match(look(over, "2026-06-26"), /^gone/);
});
