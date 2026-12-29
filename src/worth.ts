// What a project is worth, and how it looks in the garden. Only math: the day always comes from outside.
import type { Business } from "./access";
import { addDays, addMonths, duesBetween, lastDue, monthRange, nextDue, perMonth, total, unpaidBefore, type Due } from "./billing.ts";
import { today } from "./helpers.ts";
import type { Charge, Project, Stage, Status } from "./projects";

export const toCents = (amount: number) => Math.round(amount * 100);
export const fromCents = (cents: number) => Math.round(cents) / 100;

export const OPEN = ["lead", "qualified", "proposal", "negotiation"];

export const hasOpenStage = (project: Project) => project.stages.some((stage) => OPEN.includes(stage.status));

// The charges of a stage, as they really are. Cancelling it ends them that day.
export function chargesOf(stage: Stage): Charge[] {
  if (stage.status !== "cancelled") return stage.charges;
  return stage.charges.map((charge) => ({
    ...charge,
    ends_on: charge.ends_on && charge.ends_on < stage.ended_on! ? charge.ends_on : stage.ended_on,
  }));
}

// What has to be paid: the charges of what was won, also if it was cancelled later.
export const chargedLines = (project: Project) =>
  project.stages.filter((stage) => stage.status === "won" || stage.status === "cancelled").flatMap(chargesOf);

const wonLines = (project: Project) => project.stages.filter((stage) => stage.status === "won").flatMap((stage) => stage.charges);

export const isRecurring = (charge: Charge) => charge.frequency !== "once" && !charge.installments;

const isCurrent = (charge: Charge, day: string) => charge.starts_on <= day && (!charge.ends_on || charge.ends_on >= day);

export function unpaid(project: Project, day: string): Due[] {
  return unpaidBefore(chargedLines(project).map((charge) => ({ schedule: charge, paid: charge.paid })), project.advance, day);
}

// What is expected from a stage nobody quoted: a year of its charges.
function quoted(stage: Stage, day: string) {
  if (stage.amount !== null) return stage.amount;
  return stage.charges.reduce((sum, charge) => {
    const start = charge.starts_on > day ? charge.starts_on : day;
    return sum + total(duesBetween(charge, charge.starts_on, yearFrom(start)));
  }, 0);
}

// The last day of the twelve months that start on a day.
const yearFrom = (day: string) => addDays(addMonths(day, 12), -1);

export type Money = { fixed: number; month: number; potential: number; late: number; dues: Due[] };

export function moneyOf(project: Project, day: string, month = day.slice(0, 7)): Money {
  const { from, to } = monthRange(month);
  const dues = unpaid(project, day);
  return {
    fixed: wonLines(project).filter((charge) => isRecurring(charge) && isCurrent(charge, day)).reduce((sum, charge) => sum + perMonth(charge), 0),
    month: chargedLines(project).reduce((sum, charge) => sum + total(duesBetween(charge, from, to)), 0),
    potential: project.stages.filter((stage) => OPEN.includes(stage.status)).reduce((sum, stage) => sum + quoted(stage, day), 0),
    late: total(dues),
    dues,
  };
}

// ---------- How it looks in the garden ----------

export type Plant = {
  place: "pot" | "bed" | "finished" | "gone";
  kind: "tree" | "bush";
  size: 1 | 2 | 3 | 4;
  season: "green" | "autumn" | "winter" | "dry";
  since: string | null; // the day the season started
  last_charge: string | null;
};

// Small, medium and big projects aren't the same in pesos and in dollars. Rough on purpose:
// a business can set its own with save_business.
const PER_DOLLAR: Record<string, number> = {
  ARS: 1500, BOB: 7, BRL: 5.5, CLP: 950, COP: 4000, CRC: 500, DOP: 60, GTQ: 7.7, HNL: 25, INR: 88, JPY: 150,
  MXN: 18, NIO: 37, PEN: 3.7, PYG: 7500, UYU: 40, VES: 200,
};

export function plantSizes(business: Business): number[] {
  if (business.plant_sizes) return JSON.parse(business.plant_sizes);
  return [1500, 6000, 20000].map((dollars) => dollars * (PER_DOLLAR[business.currency] ?? 1) * 100);
}

export function plantOf(project: Project, day: string): Plant {
  const sizes = plantSizes(project.business);
  const size = (amount: number) => (1 + sizes.filter((step) => amount >= step).length) as Plant["size"];
  const is = (status: Status) => project.stages.some((stage) => stage.status === status);
  const open = hasOpenStage(project);
  const plant: Plant = { place: "bed", kind: "bush", size: 1, season: "green", since: null, last_charge: null };

  if (!is("won")) {
    if (open) return { ...plant, place: "pot" };
    if (!is("cancelled")) return { ...plant, place: "gone" }; // lost, it was never yours
    const since = project.stages.map((stage) => stage.ended_on ?? "").sort().at(-1)!;
    const lines = project.stages.filter((stage) => stage.status === "cancelled").flatMap((stage) => stage.charges);
    const worth = lines.reduce((sum, charge) => sum + total(duesBetween(charge, since, yearFrom(since))), 0);
    const place = day > addDays(since, 30) ? "gone" : "bed";
    return { ...plant, place, kind: lines.some(isRecurring) ? "tree" : "bush", size: size(worth), season: "dry", since };
  }

  const lines = wonLines(project);
  if (!lines.length) return plant; // won, and nobody has said how it is charged
  const pending = lines.filter((charge) => nextDue(charge, day));
  const ends = pending.map(lastDue);
  // Null when something has no end.
  const last = pending.length ? (ends.includes(null) ? null : ends.sort().at(-1)!) : lines.map((charge) => lastDue(charge) ?? "").sort().at(-1)!;
  const kind = (pending.length ? pending : lines).some(isRecurring) ? "tree" : "bush";
  // A charge that ended before its first day has no last one. Then the day it was won counts.
  const end = last === "" ? project.stages.map((stage) => stage.won_on ?? "").sort().at(-1)! : last;
  // The next twelve months, or the last twelve when it ends before that, so a plant doesn't shrink on its way to autumn.
  const from = end && addDays(addMonths(end, -12), 1) < day ? addDays(addMonths(end, -12), 1) : day;
  const worth = lines.reduce((sum, charge) => sum + total(duesBetween(charge, from, yearFrom(from))), 0);
  const known = { ...plant, kind, size: size(worth), last_charge: end } as const;

  if (pending.length && (end === null || end > addMonths(day, 1) || open)) return known;
  if (pending.length) return { ...known, season: "autumn", since: addMonths(end!, -1) };
  const isOver = day > addDays(end!, 60) && !open && !needsAttention(project, day);
  return { ...known, place: isOver ? "finished" : "bed", season: "winter", since: end };
}

export const lateTodos = (project: Project, day: string) => project.todos.filter((todo) => todo.due_on && todo.due_on < day);

const needsAttention = (project: Project, day: string) => lateTodos(project, day).length > 0 || unpaid(project, day).length > 0;

// "Today" for each business, worked out once per time zone.
export function clock() {
  const days = new Map<string, string>();
  return (business: Business) => {
    if (!days.has(business.timezone)) days.set(business.timezone, today(business.timezone));
    return days.get(business.timezone)!;
  };
}
