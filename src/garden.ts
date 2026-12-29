// What the garden shows. The drawing is in public/scene.js, and what each plant looks like in worth.ts.
import { env } from "cloudflare:workers";
import { businessIds, type Access } from "./access";
import { nextDue, total } from "./billing.ts";
import { update } from "./changes";
import gardenHtml from "./garden.html";
import { now, today } from "./helpers";
import { loadProjects, seesProject, type Project } from "./projects";
import { chargedLines, clock, fromCents, lateTodos, moneyOf, OPEN, plantOf, unpaid } from "./worth.ts";

// The same page for the web and for the chat, where everything has to come with the whole address.
export const gardenPage = (place: "web" | "chat", origin: string, lang = "en") =>
  gardenHtml.replaceAll("{{origin}}", origin).replace("{{place}}", place).replace("{{lang}}", lang);

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

// What makes a plant wilt, the oldest first.
function lateThings(project: Project, day: string, dues = unpaid(project, day)) {
  const todos = lateTodos(project, day).map((todo) => ({ kind: todo.client ? "follow_up" : "todo", text: todo.text, client: todo.client, days: daysBetween(todo.due_on!, day) }));
  const charge = dues.length ? [{ kind: "charge", amount: fromCents(total(dues)), days: daysBetween(dues[0].on, day) }] : [];
  return [...charge, ...todos].sort((a, b) => b.days - a.days);
}

export async function gardenState(access: Access) {
  const projects = await loadProjects(access);
  const dayOf = clock();
  const totals = new Map(access.businesses.map((business) => [business.id, { fixed: 0, month: 0, potential: 0 }]));
  const plants = [];
  for (const project of projects) {
    const day = dayOf(project.business);
    const money = moneyOf(project, day);
    const sums = totals.get(project.business.id)!;
    sums.fixed += money.fixed;
    sums.month += money.month;
    sums.potential += money.potential;
    const plant = plantOf(project, day);
    if (plant.place === "gone") continue;
    const late = plant.place === "finished" ? [] : lateThings(project, day, money.dues);
    const lines = chargedLines(project);
    const steps = project.stages.map((stage) => OPEN.indexOf(stage.status) + 1);
    plants.push({
      id: project.id,
      name: project.name,
      business: project.business.id,
      clients: project.clients.map((client) => client.name),
      place: plant.place,
      look: { kind: plant.kind, size: plant.size, season: plant.season, late: late.length > 0, step: Math.max(...steps, 0) },
      has_charges: project.stages.some((stage) => stage.charges.length > 0),
      next_charge: lines.map((line) => nextDue(line, day)?.on).filter((on) => on !== undefined).sort()[0] ?? null,
      last_charge: plant.last_charge,
      since: plant.since,
      fixed: fromCents(money.fixed),
      month: fromCents(money.month),
      potential: fromCents(money.potential),
      late,
      next: project.todos.filter((todo) => todo.due_on && todo.due_on >= day).slice(0, 2).map(({ text, due_on, client }) => ({ text, on: due_on, client })),
    });
  }
  return {
    name: access.user.name,
    // One date for the top of the page. Each plant already went by the day of its own business.
    today: access.businesses.length ? dayOf(access.businesses[0]) : today("UTC"),
    businesses: access.businesses.map(({ id, name, currency }) => {
      const { fixed, month, potential } = totals.get(id)!;
      return { id, name, currency, fixed: fromCents(fixed), month: fromCents(month), potential: fromCents(potential) };
    }),
    projects: plants,
  };
}

// ---------- While you were away ----------

const SHOWN = { project_created: "new", stage_won: "won", stage_lost: "lost", stage_cancelled: "cancelled" } as const;

// What happened since the last visit to the web page: what was saved, and what only needed time to pass.
async function awayEvents(access: Access) {
  const since = access.user.last_visit_at;
  if (!since) return [];
  const [projects, [log, payments]] = await Promise.all([
    loadProjects(access),
    env.DB.batch<any>([
      env.DB.prepare(
        `SELECT l.project_id, l.action FROM log l WHERE l.at > ?2 AND l.action IN (SELECT value FROM json_each(?3)) AND ${seesProject("l.project_id")} ORDER BY l.id`,
      ).bind(businessIds(access), since, JSON.stringify(Object.keys(SHOWN))),
      env.DB.prepare(
        `SELECT y.project_id, SUM(y.amount) AS amount FROM payments y WHERE y.created_at > ?2 AND y.voided_at IS NULL AND ${seesProject("y.project_id")} GROUP BY y.project_id`,
      ).bind(businessIds(access), since),
    ]),
  ]);

  const events: { kind: string; project: string; name: string; clients: string[]; amount?: number; currency?: string }[] = [];
  const add = (kind: string, project: Project, more = {}) => events.push({ kind, project: project.id, name: project.name, clients: project.clients.map((client) => client.name), ...more });
  const dayOf = clock();
  const dayBefore = clock(new Date(since));
  for (const project of projects) {
    // Only the last thing that happened to its stages, and only if it is still so.
    const actions = log.results.filter((row) => row.project_id === project.id).map((row) => SHOWN[row.action as keyof typeof SHOWN]);
    const last = actions.at(-1);
    const is = (status: string) => project.stages.some((stage) => stage.status === status);
    if (last && (last === "new" ? !is("won") : is(last))) add(last, project);
    const paid = payments.results.find((row) => row.project_id === project.id);
    if (paid) add("payment", project, { amount: fromCents(paid.amount), currency: project.business.currency });

    const day = dayOf(project.business);
    const before = dayBefore(project.business);
    if (day === before || project.created_at > since) continue;
    const [was, current] = [plantOf(project, before), plantOf(project, day)];
    if (current.place === "finished" && was.place !== "finished") add("finished", project);
    else if (current.place === "bed" && current.season !== was.season && (current.season === "autumn" || current.season === "winter")) add(current.season, project);
    if (current.place !== "gone" && lateThings(project, day).length && !lateThings(project, before).length) add("late", project);
  }
  const order = ["won", "payment", "new", "finished", "late", "autumn", "winter", "cancelled", "lost"];
  return events.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

export async function webGarden(access: Access) {
  const at = now();
  const [state, events] = await Promise.all([gardenState(access), awayEvents(access)]);
  return { ...state, at, away: { since: access.user.last_visit_at, events } };
}

// The page says until when it was seen, so what happens while it is open isn't lost.
export async function markSeen(access: Access, at: unknown) {
  if (typeof at !== "string" || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at) || at > now() || at <= (access.user.last_visit_at ?? "")) return;
  await update("users", access.user.id, { last_visit_at: at }).run();
}
