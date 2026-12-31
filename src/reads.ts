// What the CRM answers: searching, opening a record, and the summaries.
import { env } from "cloudflare:workers";
import { businessIds, type Access, type Business } from "./access";
import { addDays, monthRange } from "./billing.ts";
import { plain } from "./helpers";
import { findBusiness, listBusinesses } from "./people";
import { showCharge } from "./charges";
import { loadProject, loadProjects, projectsOf, seesAnnotation, seesProject, type Project, type Stage, type Status } from "./projects";
import { findClient } from "./records";
import { chargesOf, clock, fromCents, moneyOf, OPEN, plantOf, unpaid } from "./worth.ts";

// Only some projects are shown at once. The rest are counted.
const MANY = 50;

const statusOf = (project: Project): Status | null => {
  const has = (status: string) => project.stages.some((stage) => stage.status === status);
  if (has("won")) return "won";
  const open = project.stages.filter((stage) => OPEN.includes(stage.status)).sort((a, b) => OPEN.indexOf(b.status) - OPEN.indexOf(a.status))[0];
  return open?.status ?? (has("cancelled") ? "cancelled" : has("lost") ? "lost" : null);
};

function briefProject(project: Project, day: string) {
  const money = moneyOf(project, day);
  return {
    id: project.id,
    name: project.name,
    business: project.business.name,
    status: statusOf(project),
    clients: project.clients.map((client) => client.name),
    ...(project.assignee && { assignee: project.assignee }),
    ...(money.fixed && { fixed_income: fromCents(money.fixed) }),
    ...(money.potential && { potential: fromCents(money.potential) }),
    ...(money.late && { late: fromCents(money.late) }),
    currency: project.business.currency,
    ...(project.archived_at && { archived: true }),
  };
}

// ---------- search ----------

export type SearchInput = {
  text?: string;
  type?: "client" | "project" | "note" | "document";
  business?: string;
  status?: Status;
  archived?: boolean;
  limit?: number;
};

export async function search(access: Access, input: SearchInput) {
  const limit = input.limit ?? 20;
  const words = plain(input.text ?? "").split(" ").filter(Boolean).slice(0, 8);
  const business = input.business ? findBusiness(access, input.business) : null;
  const wants = (type: string) => (input.type ? input.type === type : words.length > 0 || type === "project");
  const state = input.archived ? "IS NOT NULL" : "IS NULL";
  const has = (column: string) => words.map((_, i) => `AND instr(${column}, ?${i + 3}) > 0`).join(" ");
  const run = async (sql: string) => (await env.DB.prepare(sql).bind(businessIds(access), business?.id ?? null, ...words).all<any>()).results;
  // With a business, only what hangs from its projects.
  const inBusiness = (project: string) => `(?2 IS NULL OR EXISTS (SELECT 1 FROM projects o WHERE o.id = ${project} AND o.business_id = ?2))`;
  const result: Record<string, unknown> = {};

  if (wants("client") && !input.status) {
    const rows = await run(
      `SELECT c.id, c.name, c.company, c.phone, c.email FROM clients c WHERE c.archived_at ${state} ${has("c.search")}
         AND (?2 IS NULL OR EXISTS (SELECT 1 FROM project_clients pc JOIN projects o ON o.id = pc.project_id WHERE pc.client_id = c.id AND o.business_id = ?2 AND o.archived_at IS NULL))
       ORDER BY c.updated_at DESC LIMIT ${limit + 1}`,
    );
    result.clients = cut(rows, limit, result);
  }
  if (wants("project")) {
    // A project is also found by the names of its clients.
    const rows = await run(
      `SELECT p.id FROM projects p WHERE p.archived_at ${state} AND p.business_id IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR p.business_id = ?2)
         ${has("(p.search || ' ' || COALESCE((SELECT group_concat(c.search, ' ') FROM project_clients pc JOIN clients c ON c.id = pc.client_id WHERE pc.project_id = p.id), ''))")}
       ORDER BY p.updated_at DESC`,
    );
    const order = rows.map((row) => row.id as string);
    const day = clock();
    const found = order.length ? await loadProjects(access, { ids: input.status ? order : order.slice(0, limit + 1), archived: input.archived }) : [];
    const projects = found
      .filter((project) => !input.status || statusOf(project) === input.status || project.stages.some((stage) => stage.status === input.status))
      .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    result.projects = cut(projects, limit, result).map((project) => briefProject(project, day(project.business)));
  }
  for (const [type, table, columns] of [["note", "notes", "text"], ["document", "documents", "title, n.url"]] as const) {
    if (!wants(type) || input.status) continue;
    const rows = await run(
      `SELECT n.id, n.${columns}, n.created_at, p.id AS project_id, p.name AS project, c.id AS client_id, c.name AS client
       FROM ${table} n LEFT JOIN projects p ON p.id = n.project_id LEFT JOIN clients c ON c.id = n.client_id
       WHERE n.archived_at ${state} AND p.archived_at IS NULL AND ${seesAnnotation("n")} AND ${inBusiness("n.project_id")} ${has("n.search")}
       ORDER BY n.created_at DESC LIMIT ${limit + 1}`,
    );
    result[table] = cut(rows, limit, result).map(compact);
  }
  return result;
}

function cut<T>(rows: T[], limit: number, result: Record<string, unknown>) {
  if (rows.length > limit) result.more = "There are more. Narrow it down, or send a bigger limit.";
  return rows.slice(0, limit);
}

// Empty fields only make the AI read more.
function compact(row: Record<string, any>) {
  if (row.text?.length > 300) row = { ...row, text: `${row.text.slice(0, 300)}... (open the record to read it all)` };
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
}

// ---------- open_record ----------

export async function openRecord(access: Access, id: string) {
  if (id.startsWith("cli_")) return openClient(access, id);
  if (id.startsWith("prj_")) return openProject(access, id);
  throw new Error("Send the id of a client or a project. Use search to find it.");
}

const annotations = (access: Access, column: "client_id" | "project_id", id: string) =>
  env.DB.batch<any>(
    [
      `SELECT n.id, n.text, n.created_at, u.name AS by, p.name AS project, c.name AS client FROM notes n`,
      `SELECT n.id, n.title, n.url, n.created_at, u.name AS by, p.name AS project, c.name AS client FROM documents n`,
    ].map((sql) =>
      env.DB.prepare(
        `${sql} LEFT JOIN users u ON u.id = n.created_by LEFT JOIN projects p ON p.id = n.project_id LEFT JOIN clients c ON c.id = n.client_id
         WHERE n.${column} = ?2 AND n.archived_at IS NULL AND ${seesAnnotation("n")} ORDER BY n.created_at DESC LIMIT ${MANY}`,
      ).bind(businessIds(access), id),
    ),
  );

async function openClient(access: Access, id: string) {
  const client = await findClient(id, true);
  const [projects, [notes, documents], referrer, referred] = await Promise.all([
    projectsOf(access, id),
    annotations(access, "client_id", id),
    client.referred_by ? env.DB.prepare("SELECT id, name FROM clients WHERE id = ?").bind(client.referred_by).first() : null,
    env.DB.prepare("SELECT id, name FROM clients WHERE referred_by = ? AND archived_at IS NULL LIMIT 20").bind(id).all(),
  ]);
  const day = clock();
  const { id: _, name, company, phone, email, source, extra } = client;
  return {
    client: compact({ id, name, company, phone, email, source, referred_by: referrer, ...(extra !== "{}" && { extra: JSON.parse(extra) }), ...(client.archived_at && { archived: true }) }),
    ...(referred.results.length && { referred: referred.results }),
    projects: projects.map((project) => briefProject(project, day(project.business))),
    follow_ups: projects.flatMap((project) =>
      project.todos.filter((todo) => todo.client_id === id).map((todo) => ({ id: todo.id, text: todo.text, due_on: todo.due_on, project: project.name })),
    ),
    notes: notes.results.map(({ client: _, ...note }) => dropNulls(note)),
    documents: documents.results.map(({ client: _, ...document }) => dropNulls(document)),
  };
}

const dropNulls = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));

function showStage(stage: Stage, day: string) {
  return {
    ...dropNulls({
      id: stage.id, name: stage.name, status: stage.status, amount: stage.amount === null ? null : fromCents(stage.amount),
      sent_on: stage.sent_on, expected_close_on: stage.expected_close_on, won_on: stage.won_on, ended_on: stage.ended_on, reason: stage.reason,
    }),
    ...(stage.charges.length && { charges: chargesOf(stage).map((charge) => showCharge(charge, day)) }),
  };
}

async function openProject(access: Access, id: string) {
  const project = await loadProject(access, id, true);
  const day = clock()(project.business);
  const [[notes, documents], payments, log] = await Promise.all([
    annotations(access, "project_id", id),
    env.DB.prepare("SELECT id, charge_id, amount, paid_on, voided_at IS NOT NULL AS voided, void_reason FROM payments WHERE project_id = ? ORDER BY paid_on DESC, created_at DESC LIMIT 50").bind(id).all<any>(),
    env.DB.prepare("SELECT l.at, u.name AS by, l.detail FROM log l JOIN users u ON u.id = l.user_id WHERE l.project_id = ? ORDER BY l.id DESC LIMIT 10").bind(id).all(),
  ]);
  const money = moneyOf(project, day);
  const { place, season, kind } = plantOf(project, day);
  return {
    project: dropNulls({
      id, name: project.name, business: project.business.name, assignee: project.assignee, currency: project.business.currency, folder_url: project.business.folder_url,
      archived: project.archived_at ? true : null,
    }),
    today: day,
    clients: project.clients.map(dropNulls),
    money: {
      fixed_income: fromCents(money.fixed), this_month: fromCents(money.month), potential: fromCents(money.potential), late: fromCents(money.late),
      ...(money.late && { late_charges: unpaid(project, day).map((due) => ({ on: due.on, missing: fromCents(due.amount) })) }),
      ...(project.advance && { advance: fromCents(project.advance) }),
    },
    garden: place === "gone" ? "not in the garden" : place === "pot" ? "a pot in the greenhouse" : place === "finished" ? "finished" : `${kind}, ${season}`,
    stages: project.stages.map((stage) => showStage(stage, day)),
    todos: project.todos.map(({ id, text, due_on, client }) => dropNulls({ id, text, due_on, client })),
    payments: payments.results.map(({ voided, charge_id, void_reason, ...payment }) => dropNulls({ ...payment, amount: fromCents(payment.amount), charge: charge_id, voided: voided ? void_reason : null })),
    notes: notes.results.map(({ project: _, ...note }) => dropNulls(note)),
    documents: documents.results.map(({ project: _, ...document }) => dropNulls(document)),
    last_changes: log.results,
  };
}

// ---------- summary ----------

export type SummaryInput = { what: "today" | "money" | "pipeline" | "changes" | "businesses"; business?: string; month?: string; days?: number };

export async function summary(access: Access, input: SummaryInput) {
  if (input.what === "businesses") return listBusinesses(access);
  const only = input.business ? findBusiness(access, input.business) : null;
  if (input.what === "changes") return changes(access, only, input.days ?? 7);
  const projects = (await loadProjects(access)).filter((project) => !only || project.business.id === only.id);
  if (input.what === "today") return agenda(projects, input.days ?? 7);
  if (input.what === "pipeline") return pipeline(projects);
  return moneyReport(projects, input.month);
}

function agenda(projects: Project[], days: number) {
  const dayOf = clock();
  const late: object[] = [];
  const now: object[] = [];
  const next: { on: string }[] = [];
  const undated: object[] = [];
  let lateMoney = 0;
  for (const project of projects) {
    const day = dayOf(project.business);
    const until = addDays(day, days);
    const where = { project: project.name, project_id: project.id, business: project.business.name };
    for (const todo of project.todos) {
      const item = { kind: todo.client ? "follow_up" : "todo", id: todo.id, text: todo.text, ...(todo.client && { client: todo.client }), ...where };
      if (!todo.due_on) undated.push(item);
      else if (todo.due_on < day) late.push({ on: todo.due_on, ...item });
      else if (todo.due_on === day) now.push(item);
      else if (todo.due_on <= until) next.push({ on: todo.due_on, ...item });
    }
    const clients = project.clients.map((client) => client.name);
    const { currency } = project.business;
    const dues = unpaid(project, day);
    if (dues.length) {
      lateMoney++;
      late.push({ on: dues[0].on, kind: "charge", missing: fromCents(dues.reduce((sum, due) => sum + due.amount, 0)), currency, charges: dues.length, clients, ...where });
    }
    // What is due from today on, without what was already paid ahead of time.
    for (const due of unpaid(project, addDays(until, 1)).filter((due) => due.on >= day)) {
      const item = { kind: "charge", amount: fromCents(due.amount), currency, clients, ...where };
      if (due.on === day) now.push(item);
      else next.push({ on: due.on, ...item });
    }
  }
  const byDay = (a: any, b: any) => a.on.localeCompare(b.on);
  return {
    today: [...new Set(projects.map((project) => dayOf(project.business)))].join(" / ") || null,
    late: late.sort(byDay).slice(0, MANY),
    due_today: now.slice(0, MANY),
    [`next_${days}_days`]: next.sort(byDay).slice(0, MANY),
    ...(undated.length && { without_a_day: undated.slice(0, 20) }),
    ...([late, now, next].some((list) => list.length > MANY) && { more: `Only ${MANY} of each are shown. Ask for one business.` }),
    ...(lateMoney && { note: "A late charge is only money that nobody recorded. Ask if it was paid before chasing the client." }),
  };
}

const nextStep = ({ todos: [todo] }: Project) => (todo ? `${todo.text}${todo.due_on ? ` (${todo.due_on})` : ""}` : "nothing planned");

function pipeline(projects: Project[]) {
  const dayOf = clock();
  const open = projects.flatMap((project) =>
    project.stages.filter((stage) => OPEN.includes(stage.status)).map((stage) => ({ project, stage, amount: moneyOf({ ...project, stages: [stage] }, dayOf(project.business)).potential })),
  );
  const totals: Record<string, Record<string, { stages: number; potential: number }>> = {};
  for (const { project, stage, amount } of open) {
    const row = ((totals[project.business.currency] ??= {})[stage.status] ??= { stages: 0, potential: 0 });
    row.stages++;
    row.potential = fromCents(row.potential * 100 + amount);
  }
  return {
    totals,
    open: open
      .sort((a, b) => OPEN.indexOf(b.stage.status) - OPEN.indexOf(a.stage.status) || b.amount - a.amount)
      .slice(0, MANY)
      .map(({ project, stage, amount }) => dropNulls({
        project: project.name, project_id: project.id, business: project.business.name, clients: project.clients.map((client) => client.name),
        stage: stage.name, stage_id: stage.id, status: stage.status, amount: fromCents(amount) || "not quoted yet", currency: project.business.currency,
        sent_on: stage.sent_on, expected_close_on: stage.expected_close_on, opened_on: stage.created_at.slice(0, 10),
        next_step: nextStep(project),
      })),
    ...(open.length > MANY && { more: `Only ${MANY} of ${open.length} are shown. Ask for one business.` }),
  };
}

async function moneyReport(projects: Project[], month?: string) {
  const dayOf = clock();
  const businesses = new Map<string, { business: Business; projects: Project[] }>();
  for (const project of projects) {
    if (!businesses.has(project.business.id)) businesses.set(project.business.id, { business: project.business, projects: [] });
    businesses.get(project.business.id)!.projects.push(project);
  }
  const dates = [...businesses.values()].map(({ business }) => {
    const day = dayOf(business);
    const wanted = month ?? day.slice(0, 7);
    return { id: business.id, day, month: wanted, ...monthRange(wanted) };
  });
  const paid = await env.DB.prepare(
    `SELECT p.business_id AS id, SUM(y.amount) AS amount FROM json_each(?) d
     JOIN projects p ON p.business_id = d.value ->> 'id' AND p.archived_at IS NULL
     JOIN payments y ON y.project_id = p.id AND y.voided_at IS NULL AND y.paid_on BETWEEN d.value ->> 'from' AND d.value ->> 'to'
     GROUP BY p.business_id`,
  ).bind(JSON.stringify(dates)).all<{ id: string; amount: number }>();

  const totals: Record<string, Record<string, number>> = {};
  const charged: { project: string; business: string; amount: number; currency: string }[] = [];
  const rows = dates.map(({ id, day, month }) => {
    const { business, projects } = businesses.get(id)!;
    const sums = { fixed_income: 0, month: 0, paid_in_month: paid.results.find((row) => row.id === id)?.amount ?? 0, potential: 0, late: 0 };
    for (const project of projects) {
      const money = moneyOf(project, day, month);
      sums.fixed_income += money.fixed;
      sums.month += money.month;
      if (money.month) charged.push({ project: project.name, business: business.name, amount: fromCents(money.month), currency: business.currency });
      sums.potential += money.potential;
      sums.late += money.late;
    }
    const total = (totals[business.currency] ??= { fixed_income: 0, month: 0, paid_in_month: 0, potential: 0, late: 0 });
    for (const [key, cents] of Object.entries(sums)) total[key] += cents;
    return { business: business.name, currency: business.currency, month, ...inUnits(sums) };
  });
  return {
    meaning: "month: everything due that month, without what is late from before. paid_in_month: what was paid that month. The rest is as of today: fixed_income, recurring charges per month; potential, not won yet; late, due and not paid.",
    totals: Object.fromEntries(Object.entries(totals).map(([currency, sums]) => [currency, inUnits(sums)])),
    businesses: rows,
    month_by_project: charged.sort((a, b) => b.amount - a.amount).slice(0, MANY),
    ...(charged.length > MANY && { more: `Only ${MANY} projects are shown. Ask for one business.` }),
  };
}

const inUnits = (sums: Record<string, number>) => Object.fromEntries(Object.entries(sums).map(([key, cents]) => [key, fromCents(cents)]));

// SQL that is true for the lines of the log the person can read. ?1 is businessIds(access), ?2 is 1 for those who see everything.
// It goes by the business the project is in now, so moving a project takes its history along.
export const seesEntry = `(CASE WHEN l.admin = 1 THEN ?2 = 1
  WHEN l.project_id IS NOT NULL THEN ${seesProject("l.project_id")}
  ELSE l.business_id IS NULL OR l.business_id IN (SELECT value FROM json_each(?1)) END)`;

async function changes(access: Access, only: Business | null, days: number) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT l.at, u.name AS by, l.detail, p.business_id, l.project_id, l.client_id FROM log l JOIN users u ON u.id = l.user_id LEFT JOIN projects p ON p.id = l.project_id
     WHERE l.at >= ?3 AND ${seesEntry} AND (?4 IS NULL OR p.business_id = ?4) ORDER BY l.id DESC LIMIT 101`,
  ).bind(businessIds(access), access.user.sees_all, since, only?.id ?? null).all<any>();
  const nameOf = (id: string | null) => access.businesses.find((business) => business.id === id)?.name ?? null;
  return {
    since,
    changes: results.slice(0, 100).map(({ business_id, ...row }) => dropNulls({ ...row, business: nameOf(business_id) })),
    ...(results.length > 100 && { more: "Only the last 100 are shown. Send fewer days or one business." }),
  };
}
