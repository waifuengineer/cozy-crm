// Notes, to-dos, follow-ups and documents.
import { env } from "cloudflare:workers";
import { businessIds, type Access } from "./access";
import { insert, save, sent, update } from "./changes";
import { newId, now, plain } from "./helpers";
import { loadProject, needed, projectsOf, seesAnnotation } from "./projects";
import { findClient } from "./records";

export type AnnotateInput = {
  kind: "note" | "todo" | "follow_up" | "document";
  id?: string;
  project?: string;
  client?: string;
  text?: string;
  due_on?: string | null;
  done?: boolean;
  url?: string;
};

const TABLES = { note: "notes", todo: "todos", follow_up: "todos", document: "documents" } as const;

export async function annotate(access: Access, input: AnnotateInput) {
  const table = TABLES[input.kind];
  const isTodo = table === "todos";
  if (input.id) return changeAnnotation(access, input, table);

  const project = input.project ? await loadProject(access, input.project) : null;
  const client = input.client ? await findClient(input.client) : null;
  const text = needed(input.text, input.kind === "document" ? "Send the title of the document in text." : "Send the text.");
  if (input.kind === "document" && !input.url) throw new Error("Send the link to the document in url. The CRM doesn't store files: upload it to the shared folder of the business and save its link.");
  if (input.kind === "follow_up" && !client) throw new Error("A follow-up is with a client. Send the client, or use todo.");
  if (isTodo && !project) {
    if (!client) throw new Error("Send the project of this to-do.");
    const open = (await projectsOf(access, client.id)).map((other) => `${other.id} (${other.name}, ${other.business.name})`);
    throw new Error(
      `A follow-up needs a project, so it shows up in the garden. ${client.name} ${open.length ? `has these: ${open.join(", ")}. Use one, or open a new one` : "has none that you see. Open one"} with save_record: the client's id and a project named after what they want. It starts as a lead.`,
    );
  }
  if (!project && !client) throw new Error("Send a client, a project, or both.");

  const id = newId({ note: "nte", todo: "tdo", follow_up: "tdo", document: "doc" }[input.kind]);
  const row = {
    id,
    project_id: project?.id ?? null,
    client_id: client?.id ?? null,
    created_by: access.user.id,
    created_at: now(),
    ...(input.kind === "document" ? { title: text, url: input.url!, search: plain(`${text} ${input.url}`) } : isTodo ? { text, due_on: input.due_on ?? null } : { text, search: plain(text) }),
  };
  const what = isTodo ? (client ? "follow-up" : "to-do") : input.kind;
  const short = text.length > 80 ? `${text.slice(0, 77)}...` : text;
  await save(access, [insert(table, row)], [
    {
      action: `${input.kind}_added`,
      business: project?.business.id,
      project: project?.id,
      client: project ? undefined : client?.id,
      detail: `${project?.name ?? client!.name}: new ${what}, ${short}${isTodo && input.due_on ? ` (for ${input.due_on})` : ""}`,
    },
  ]);
  const folder = project?.business.folder_url;
  return {
    saved: true, id, kind: what,
    ...(isTodo && { due_on: input.due_on ?? null }),
    ...(project && { project: project.name }),
    ...(client && { client: client.name }),
    ...(isTodo && !input.due_on && { note: "It has no day, so it won't show up as late." }),
    ...(input.kind === "document" && project && {
      note: folder ? `If the link isn't inside ${folder}, tell the user that others may not be able to open it.` : `${project.business.name} has no shared folder, so others may not be able to open it. Suggest creating one, sharing it with the people of the business, and saving its link with save_business.`,
    }),
  };
}

async function changeAnnotation(access: Access, input: AnnotateInput, table: "notes" | "todos" | "documents") {
  const row = await env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?2 AND archived_at IS NULL AND ${seesAnnotation(table)}`)
    .bind(businessIds(access), input.id)
    .first<Record<string, string | null>>();
  if (!row) throw new Error(`There is no ${table.slice(0, -1)} ${input.id}.`);
  const project = row.project_id ? await loadProject(access, row.project_id, true) : null;
  const text = input.text ?? row.text ?? row.title!;
  const changes =
    table === "todos"
      ? sent({ text: input.text, due_on: input.due_on, done_at: input.done === undefined ? undefined : input.done ? now() : null })
      : table === "notes"
        ? { text, search: plain(text) }
        : { title: text, url: input.url ?? row.url, search: plain(`${text} ${input.url ?? row.url}`) };
  if (!Object.keys(changes).length) throw new Error("Send what changes: text, due_on or done.");
  const name = project?.name ?? (await findClient(row.client_id!, true)).name;
  const what = input.done ? "done" : input.done === false ? "not done after all" : input.due_on ? `moved to ${input.due_on}` : "changed";
  await save(access, [update(table, input.id!, changes)], [
    {
      action: input.done ? "todo_done" : `${input.kind}_changed`,
      business: project?.business.id,
      project: project?.id,
      client: project ? undefined : row.client_id!,
      detail: `${name}: ${text.slice(0, 80)}, ${what}`,
    },
  ]);
  return { saved: true, id: input.id, text, ...(table === "todos" && { due_on: input.due_on === undefined ? row.due_on : input.due_on, done: input.done ?? Boolean(row.done_at) }) };
}
