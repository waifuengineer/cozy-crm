// Reads projects with everything that hangs from them, and works out their money.
// Every read of a project goes through here or through "seesProject", which only let through
// the businesses the person sees.
import { env } from "cloudflare:workers";
import { businessIds, type Access, type Business } from "./access";
import { addDays, addMonths, duesBetween, lastDue, monthRange, nextDue, perMonth, total, unpaidBefore, type Due, type Schedule } from "./billing.ts";
import { today } from "./helpers";

export const OPEN = ["lead", "qualified", "proposal", "negotiation"];
export type Status = "lead" | "qualified" | "proposal" | "negotiation" | "won" | "lost" | "cancelled";

export type Charge = Schedule & { id: string; stage_id: string; name: string | null; installments: number; paid: number };

export type Stage = {
  id: string;
  project_id: string;
  name: string;
  status: Status;
  amount: number | null;
  sent_on: string | null;
  expected_close_on: string | null;
  won_on: string | null;
  ended_on: string | null;
  reason: string | null;
  charges: Charge[];
};

export type Todo = { id: string; project_id: string; text: string; due_on: string | null; client_id: string | null; client: string | null };

export type Project = {
  id: string;
  name: string;
  business: Business;
  assignee_id: string | null;
  assignee: string | null;
  created_at: string;
  archived_at: string | null;
  clients: { id: string; name: string; company: string | null }[];
  stages: Stage[]; // oldest first
  todos: Todo[]; // only the ones not done
  advance: number; // paid to the project and not to a charge
};

// SQL that is true for a project the person sees. ?1 is always businessIds(access).
export const seesProject = (column: string) =>
  `EXISTS (SELECT 1 FROM projects seen WHERE seen.id = ${column} AND seen.business_id IN (SELECT value FROM json_each(?1)))`;

export async function loadProjects(access: Access, only: { ids?: string[]; archived?: boolean } = {}): Promise<Project[]> {
  const params = [businessIds(access), only.ids ? JSON.stringify(only.ids) : null];
  const chosen = `SELECT p.id FROM projects p WHERE p.business_id IN (SELECT value FROM json_each(?1))
    AND (?2 IS NULL OR p.id IN (SELECT value FROM json_each(?2))) ${only.archived ? "" : "AND p.archived_at IS NULL"}`;
  const query = (sql: string) => env.DB.prepare(sql).bind(...params);

  const [projects, clients, stages, charges, advances, todos] = await env.DB.batch<any>([
    query(
      `SELECT p.*, u.name AS assignee FROM projects p LEFT JOIN users u ON u.id = p.assignee_id AND u.removed_at IS NULL
       WHERE p.id IN (${chosen}) ORDER BY p.created_at, p.id`,
    ),
    query(
      `SELECT pc.project_id, c.id, c.name, c.company FROM project_clients pc JOIN clients c ON c.id = pc.client_id
       WHERE pc.project_id IN (${chosen}) ORDER BY c.name`,
    ),
    query(`SELECT * FROM stages WHERE archived_at IS NULL AND project_id IN (${chosen}) ORDER BY created_at, id`),
    query(
      `SELECT c.*, COALESCE((SELECT SUM(amount) FROM payments WHERE charge_id = c.id AND voided_at IS NULL), 0) AS paid
       FROM charges c JOIN stages s ON s.id = c.stage_id
       WHERE c.archived_at IS NULL AND s.archived_at IS NULL AND s.project_id IN (${chosen}) ORDER BY c.starts_on, c.created_at`,
    ),
    // What was paid to a charge that is archived now also counts for the project.
    query(
      `SELECT y.project_id, SUM(y.amount) AS amount FROM payments y
       LEFT JOIN charges c ON c.id = y.charge_id LEFT JOIN stages s ON s.id = c.stage_id
       WHERE y.voided_at IS NULL AND y.project_id IN (${chosen})
         AND (c.id IS NULL OR c.archived_at IS NOT NULL OR s.archived_at IS NOT NULL)
       GROUP BY y.project_id`,
    ),
    query(
      `SELECT t.id, t.project_id, t.text, t.due_on, t.client_id, c.name AS client FROM todos t LEFT JOIN clients c ON c.id = t.client_id
       WHERE t.done_at IS NULL AND t.archived_at IS NULL AND t.project_id IN (${chosen}) ORDER BY t.due_on IS NULL, t.due_on, t.created_at`,
    ),
  ]);

  const businesses = new Map(access.businesses.map((business) => [business.id, business]));
  const byId = new Map<string, Project>();
  for (const { business_id, search, updated_at, ...row } of projects.results) {
    byId.set(row.id, { ...row, business: businesses.get(business_id)!, clients: [], stages: [], todos: [], advance: 0 });
  }
  for (const { project_id, ...client } of clients.results) byId.get(project_id)?.clients.push(client);
  const stagesById = new Map<string, Stage>();
  for (const row of stages.results) {
    const stage: Stage = { ...row, charges: [] };
    stagesById.set(stage.id, stage);
    byId.get(stage.project_id)?.stages.push(stage);
  }
  for (const charge of charges.results) stagesById.get(charge.stage_id)?.charges.push(charge);
  for (const { project_id, amount } of advances.results) byId.get(project_id)!.advance = amount;
  for (const todo of todos.results) byId.get(todo.project_id)?.todos.push(todo);
  return [...byId.values()];
}

export async function loadProject(access: Access, id: string, archived = false) {
  const [project] = await loadProjects(access, { ids: [id], archived });
  // The same words whether it doesn't exist or belongs to a business the person doesn't see.
  if (!project) throw new Error(`There is no project ${id}.`);
  return project;
}

// ---------- What it is worth ----------

export const hasOpenStage = (project: Project) => project.stages.some((stage) => OPEN.includes(stage.status));

// Lines that really are charged. Cancelling a stage ends them that day.
export function chargedLines(project: Project): Charge[] {
  return project.stages.flatMap((stage) => {
    if (stage.status === "won") return stage.charges;
    if (stage.status !== "cancelled") return [];
    return stage.charges.map((charge) => ({
      ...charge,
      ends_on: charge.ends_on && charge.ends_on < stage.ended_on! ? charge.ends_on : stage.ended_on,
    }));
  });
}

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

export type Money = { fixed: number; month: number; potential: number; late: number };

export function moneyOf(project: Project, day: string, month = day.slice(0, 7)): Money {
  const lines = wonLines(project);
  const { from, to } = monthRange(month);
  return {
    fixed: lines.filter((charge) => isRecurring(charge) && isCurrent(charge, day)).reduce((sum, charge) => sum + perMonth(charge), 0),
    month: lines.reduce((sum, charge) => sum + total(duesBetween(charge, from, to)), 0),
    potential: project.stages.filter((stage) => OPEN.includes(stage.status)).reduce((sum, stage) => sum + quoted(stage, day), 0),
    late: total(unpaid(project, day)),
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
  const value = (from: string, to: string) => lines.reduce((sum, charge) => sum + total(duesBetween(charge, from, to)), 0);

  if (pending.length && (last === null || last > addMonths(day, 1) || open)) {
    return { ...plant, kind, size: size(value(day, yearFrom(day))), last_charge: last };
  }
  // In autumn and winter there is little or nothing left to charge, so it keeps the size of its last year.
  // A charge that ended before its first day has no last one. Then the day it was won counts.
  const end = last || project.stages.map((stage) => stage.won_on ?? "").sort().at(-1)!;
  const lastYear = { kind, size: size(value(addDays(addMonths(end, -12), 1), end)), last_charge: end } as const;
  if (pending.length) return { ...plant, ...lastYear, season: "autumn", since: addMonths(end, -1) };
  const isOver = day > addDays(end, 60) && !open && !needsAttention(project, day);
  return { ...plant, ...lastYear, place: isOver ? "finished" : "bed", season: "winter", since: end };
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
