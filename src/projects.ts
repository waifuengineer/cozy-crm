// Reads projects with everything that hangs from them.
// Every read of a project goes through here or through "seesProject", which only let through
// the businesses the person sees.
import { env } from "cloudflare:workers";
import { businessIds, type Access, type Business } from "./access";
import type { Schedule } from "./billing.ts";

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
  created_at: string;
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

// SQL that is true for a note or a document the person sees. Only of a client: everyone. With a project: whoever sees its business.
export const seesAnnotation = (table: string) => `(${table}.project_id IS NULL OR ${seesProject(`${table}.project_id`)})`;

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

// The projects of a client that the person sees.
export async function projectsOf(access: Access, clientId: string) {
  const { results } = await env.DB.prepare("SELECT project_id FROM project_clients WHERE client_id = ?").bind(clientId).all<{ project_id: string }>();
  return results.length ? loadProjects(access, { ids: results.map((row) => row.project_id) }) : [];
}

export function needed<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

// The project that something hangs from. Only if the person sees it.
export async function projectOf(access: Access, kind: "stage" | "charge" | "payment", id: string) {
  const from = {
    stage: "SELECT project_id FROM stages WHERE id = ?2 AND archived_at IS NULL",
    charge: "SELECT s.project_id FROM charges c JOIN stages s ON s.id = c.stage_id WHERE c.id = ?2 AND c.archived_at IS NULL AND s.archived_at IS NULL",
    payment: "SELECT project_id FROM payments WHERE id = ?2",
  }[kind];
  const project = await env.DB.prepare(`${from} AND ${seesProject("project_id")}`).bind(businessIds(access), id).first<string>("project_id");
  if (!project) throw new Error(`There is no ${kind} ${id}.`);
  return project;
}
