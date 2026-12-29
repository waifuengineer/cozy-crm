// Hides things and brings them back. Nothing is deleted.
import { env } from "cloudflare:workers";
import { businessIds, type Access, type Business } from "./access";
import { nextDue } from "./billing.ts";
import { save, update } from "./changes";
import { FREQUENCY_WORDS } from "./charges";
import { now, today } from "./helpers";
import { loadProject, loadProjects, projectsOf, seesAnnotation, seesProject, type Charge, type Project } from "./projects";
import { findClient } from "./records";
import { fromCents } from "./worth.ts";

const KINDS: Record<string, { table: string; name: string }> = {
  cli: { table: "clients", name: "client" },
  prj: { table: "projects", name: "project" },
  stg: { table: "stages", name: "stage" },
  chg: { table: "charges", name: "charge" },
  nte: { table: "notes", name: "note" },
  tdo: { table: "todos", name: "to-do" },
  doc: { table: "documents", name: "document" },
  bus: { table: "businesses", name: "business" },
};

type Target = { id: string; table: string; kind: string; label: string; project?: Project; client?: string; business?: Business; warning?: string; note?: string };

export async function archive(access: Access, input: { ids: string[]; restore?: boolean; confirmed?: boolean }) {
  const targets: Target[] = [];
  for (const id of new Set(input.ids)) targets.push(await findTarget(access, id, input.restore ?? false));

  const warnings = targets.filter((target) => target.warning).map((target) => target.warning!);
  if (!input.restore && !input.confirmed && warnings.length) {
    return { archived: false, warnings, next: "Nothing was archived. Tell the user, and if they still want it, call again with confirmed." };
  }
  const at = input.restore ? null : now();
  await save(
    access,
    targets.map((target) => update(target.table, target.id, { archived_at: at })),
    targets.map((target) => ({
      action: input.restore ? "restored" : "archived",
      business: target.project?.business.id,
      project: target.project?.id,
      client: target.client,
      admin: target.kind === "business",
      detail: `${input.restore ? "Restored" : "Archived"} the ${target.kind} ${target.label}`,
    })),
  );
  return {
    [input.restore ? "restored" : "archived"]: targets.map(({ id, kind, label, note }) => ({ id, kind, name: label, ...(note && { note }) })),
    ...(!input.restore && { note: "Nothing was deleted. Send the same ids with restore to bring them back." }),
  };
}

async function findTarget(access: Access, id: string, restore: boolean): Promise<Target> {
  const kind = KINDS[id.split("_")[0]];
  if (!kind) throw new Error(`${id} can't be archived. ${id.startsWith("pay") ? "A payment is voided with record_payment." : "Send the id of a client, project, stage, charge, note, to-do, document or business."}`);
  const base = { id, table: kind.table, kind: kind.name };
  const missing = () => new Error(`There is no ${kind.name} ${id}${restore ? " to restore" : ""}.`);
  const state = `archived_at IS ${restore ? "NOT " : ""}NULL`;

  if (kind.name === "client") {
    const client = await findClient(id, restore);
    if (restore !== Boolean(client.archived_at)) throw missing();
    const projects = restore ? [] : await projectsOf(access, id);
    return {
      ...base, label: client.name, client: id,
      ...(projects.length && { note: `${client.name} is still in ${projects.map((project) => project.name).join(", ")}. Archiving a client leaves the projects as they are, so ask the user what to do with them.` }),
    };
  }

  if (kind.name === "business") {
    if (!access.user.sees_all) throw new Error("Only someone who sees everything can archive a business.");
    const business = await env.DB.prepare(`SELECT id, name, currency, timezone, folder_url, plant_sizes FROM businesses WHERE id = ? AND ${state}`).bind(id).first<Business>();
    if (!business) throw missing();
    const projects = restore ? [] : (await loadProjects(access)).filter((project) => project.business.id === id);
    return { ...base, label: business.name, business, ...(projects.length && { warning: `${business.name} has ${projects.length} projects. They will all be hidden with it.` }) };
  }

  if (kind.name === "project") {
    const project = await loadProject(access, id, true);
    if (restore !== Boolean(project.archived_at)) throw missing();
    return { ...base, label: project.name, project, warning: await moneyWarning(project.name, project, project.stages.flatMap((stage) => stage.charges)) };
  }

  // The rest hang from a project, or a note or document from a client.
  const isCharge = kind.name === "charge";
  const row = await env.DB.prepare(
    isCharge
      ? `SELECT c.*, s.project_id FROM charges c JOIN stages s ON s.id = c.stage_id WHERE c.id = ?2 AND c.${state} AND ${seesProject("s.project_id")}`
      : `SELECT * FROM ${kind.table} WHERE id = ?2 AND ${state} AND ${seesAnnotation(kind.table)}`,
  ).bind(businessIds(access), id).first<Record<string, any>>();
  if (!row) throw missing();
  const project = row.project_id ? await loadProject(access, row.project_id, true) : undefined;
  const label = isCharge ? `of ${fromCents(row.amount)} ${project!.business.currency} in ${project!.name}` : `${String(row.name ?? row.title ?? row.text).slice(0, 80)}${project ? ` of ${project.name}` : ""}`;
  const charges = project && !restore ? project.stages.flatMap((stage) => stage.charges).filter((charge) => charge.id === id || charge.stage_id === id) : [];
  return {
    ...base, label, project, client: project ? undefined : row.client_id,
    ...(charges.length && { warning: await moneyWarning(label, project!, charges) }),
  };
}

async function moneyWarning(label: string, project: Project, charges: Charge[]) {
  const day = today(project.business.timezone);
  const { currency } = project.business;
  const active = charges.filter((charge) => nextDue(charge, day));
  const paid = charges.reduce((sum, charge) => sum + charge.paid, 0) + (label === project.name ? project.advance : 0);
  const has = [
    active.length && `active charges (${active.map((charge) => `${fromCents(charge.amount)} ${currency} ${FREQUENCY_WORDS[charge.frequency]}`).join(", ")})`,
    paid && `${fromCents(paid)} ${currency} already paid`,
  ].filter(Boolean);
  return has.length ? `${label} has ${has.join(" and ")}. ${label === project.name ? "It will stop counting as income." : "These charges will stop counting."}` : undefined;
}
