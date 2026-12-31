// Clients and projects: creating them, changing them and linking them.
import { env } from "cloudflare:workers";
import type { Access } from "./access";
import { insert, save, sent, update, type Entry } from "./changes";
import { newId, now, plain } from "./helpers";
import { findAssignee, findBusiness } from "./people";
import { loadProject } from "./projects";
import { prepareStage, type StageInput } from "./stages";

export type Client = {
  id: string;
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  source: string | null;
  referred_by: string | null;
  extra: string;
  archived_at: string | null;
};

export type ClientInput = {
  id?: string;
  name?: string;
  company?: string | null;
  phone?: string | null;
  email?: string | null;
  source?: string | null;
  referred_by?: string | null;
  extra?: Record<string, string | null>;
};

export async function findClient(id: string, archived = false) {
  const client = await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(id).first<Client>();
  if (!client || (client.archived_at && !archived)) throw new Error(`There is no client ${id}.`);
  return client;
}

// "+52 (833) 123-4567" and "833 123 4567" are the same phone.
function phoneKey(phone: string | null | undefined) {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 7 ? digits.slice(-10) : null;
}

const emailKey = (email: string | null | undefined) => email?.trim().toLowerCase() || null;

async function similarClients(input: ClientInput) {
  const { results } = await env.DB.prepare(
    "SELECT id, name, company, phone, email, archived_at IS NOT NULL AS archived FROM clients WHERE (phone_key = ? OR email_key = ?) AND id <> ? LIMIT 5",
  ).bind(phoneKey(input.phone), emailKey(input.email), input.id ?? "").all();
  return results;
}

// ---------- save_record: a client, a project, or both ----------

export type ProjectInput = {
  id?: string;
  name?: string;
  business?: string;
  assignee?: string | null;
  add_clients?: string[];
  remove_clients?: string[];
  stage?: StageInput;
};

export async function saveRecord(access: Access, input: { client?: ClientInput; project?: ProjectInput; allow_duplicate?: boolean }) {
  if (!input.client && !input.project) throw new Error("Send a client, a project, or both.");
  const statements: D1PreparedStatement[] = [];
  const entries: Entry[] = [];
  const result: Record<string, unknown> = {};

  const client = input.client && (await prepareClient(input.client, input.allow_duplicate ?? false, statements, entries));
  if (client && "duplicates" in client) {
    return {
      saved: false,
      possible_duplicates: client.duplicates,
      next: input.client!.id
        ? "Nothing was saved. Someone else already has that phone or email. Tell the user who. If both share it, send allow_duplicate."
        : "Nothing was saved. Ask the user if it is one of these. If so, send its id. If it is someone else, send allow_duplicate.",
    };
  }
  if (client) result.client = client;
  if (input.project) {
    result.project = await prepareProject(access, input.project, client, statements, entries);
  }
  if (statements.length) await save(access, statements, entries);
  return { saved: true, ...result };
}

async function prepareClient(input: ClientInput, allowDuplicate: boolean, statements: D1PreparedStatement[], entries: Entry[]) {
  const current = input.id ? await findClient(input.id) : null;
  const { id: _, extra, ...fields } = input;
  // Naming an existing client only to link it to a project changes nothing.
  if (current && !extra && !Object.keys(sent(fields)).length) return { id: current.id, name: current.name };
  if (!current && !input.name) throw new Error("A new client needs a name.");
  if (input.referred_by) {
    if (input.referred_by === current?.id) throw new Error("A client can't refer themselves.");
    await findClient(input.referred_by);
  }
  if (!allowDuplicate) {
    const duplicates = await similarClients(input);
    if (duplicates.length) return { duplicates };
  }

  const client = { ...{ company: null, phone: null, email: null, source: null, referred_by: null }, ...current, ...sent(fields) } as Client;
  const extras = { ...JSON.parse(current?.extra ?? "{}"), ...extra };
  for (const key in extras) if (extras[key] === null) delete extras[key];
  const row = {
    name: client.name,
    company: client.company,
    phone: client.phone,
    email: client.email,
    source: client.source,
    referred_by: client.referred_by,
    extra: JSON.stringify(extras),
    search: plain([client.name, client.company, client.phone, phoneKey(client.phone), client.email, ...Object.values(extras)].filter(Boolean).join(" ")),
    phone_key: phoneKey(client.phone),
    email_key: emailKey(client.email),
    updated_at: now(),
  };
  if (current) {
    statements.push(update("clients", current.id, row));
    const changed = [...Object.keys(sent(fields)), ...Object.keys(extra ?? {})];
    entries.push({ action: "client_changed", client: current.id, detail: `Changed the client ${client.name}: ${changed.join(", ")}` });
    return { id: current.id, name: client.name };
  }
  const id = newId("cli");
  statements.push(insert("clients", { id, ...row, created_at: now() }));
  entries.push({ action: "client_created", client: id, detail: `Added the client ${client.name}` });
  return { id, name: client.name };
}

async function prepareProject(
  access: Access,
  input: ProjectInput,
  client: { id: string; name: string } | undefined,
  statements: D1PreparedStatement[],
  entries: Entry[],
) {
  const current = input.id ? await loadProject(access, input.id) : null;
  const business = current && !input.business ? current.business : findBusiness(access, input.business);
  if (current && business.currency !== current.business.currency) {
    throw new Error(`${current.business.name} charges in ${current.business.currency} and ${business.name} in ${business.currency}, so the project can't move between them.`);
  }
  if (!current && !input.name) throw new Error("A new project needs a name.");
  if (current && input.stage) throw new Error("Use save_stage to change the stages of a project that exists.");

  const id = current?.id ?? newId("prj");
  const name = input.name ?? current!.name;
  const moved = current && business.id !== current.business.id;
  const assignee = input.assignee ? await findAssignee(business, input.assignee) : null;
  const row = {
    business_id: business.id,
    name,
    search: plain(name),
    updated_at: now(),
    // Someone from the old business may not see the new one.
    ...((input.assignee !== undefined || moved) && { assignee_id: assignee?.id ?? null }),
  };
  const log = (action: string, detail: string) => entries.push({ action, detail, business: business.id, project: id });

  const linked = new Set(current?.clients.map((other) => other.id));
  const added = [...new Set([...(client ? [client.id] : []), ...(input.add_clients ?? [])])].filter((other) => !linked.has(other));
  const addedNames: string[] = [];
  for (const other of added) addedNames.push(other === client?.id ? client.name : (await findClient(other)).name);

  if (current) {
    statements.push(update("projects", id, row));
    const changes = [
      input.name && input.name !== current.name && `now called ${name}`,
      // Without names: whoever sees one business may not see the other.
      moved && "moved to another business",
      assignee && `in charge: ${assignee.name}`,
      addedNames.length && `with ${addedNames.join(", ")}`,
      input.remove_clients?.length && "removed a client",
    ].filter(Boolean);
    log("project_changed", `Changed the project ${current.name}${changes.length ? `: ${changes.join("; ")}` : ""}`);
  } else {
    statements.push(insert("projects", { id, ...row, created_at: now() }));
    log("project_created", `Opened the project ${name}${addedNames.length ? ` with ${addedNames.join(", ")}` : ""}`);
  }
  for (const other of added) statements.push(insert("project_clients", { project_id: id, client_id: other }));
  for (const other of input.remove_clients ?? []) {
    if (!linked.has(other)) throw new Error(`${other} isn't a client of this project.`);
    statements.push(env.DB.prepare("DELETE FROM project_clients WHERE project_id = ? AND client_id = ?").bind(id, other));
  }

  // A lead is a project with its first stage in "lead". There is nothing to convert later.
  const stage = current ? undefined : prepareStage({ id, name, business, stages: [] }, { status: "lead", ...input.stage }, statements, entries);
  return { id, name, business: business.name, currency: business.currency, ...(stage && { stage }) };
}
