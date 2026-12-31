// The stages of a project: from lead to won or lost.
import type { Access } from "./access";
import { insert, save, sent, update, type Entry } from "./changes";
import { newId, now, today } from "./helpers";
import { loadProject, needed, projectOf, type Project, type Status } from "./projects";
import { fromCents, OPEN, toCents } from "./worth.ts";

export type StageInput = {
  id?: string;
  project?: string;
  name?: string;
  status?: Status;
  amount?: number | null;
  sent_on?: string | null;
  expected_close_on?: string | null;
  on?: string;
  reason?: string;
};

export async function saveStage(access: Access, input: StageInput) {
  const project = await loadProject(access, input.id ? await projectOf(access, "stage", input.id) : needed(input.project, "Send the project of the new stage, or the id of one that exists."));
  const statements: D1PreparedStatement[] = [];
  const entries: Entry[] = [];
  const stage = prepareStage(project, input, statements, entries);
  await save(access, statements, entries);
  return { saved: true, project: { id: project.id, name: project.name, currency: project.business.currency }, stage };
}

export function prepareStage(project: Pick<Project, "id" | "name" | "business" | "stages">, input: StageInput, statements: D1PreparedStatement[], entries: Entry[]) {
  const current = input.id ? project.stages.find((stage) => stage.id === input.id)! : null;
  const todayIs = today(project.business.timezone);
  const day = input.on ?? todayIs;
  if (day > todayIs) throw new Error(`${day} hasn't come yet. If something that was won ends that day, send ends_on for its charges with save_charge.`);
  const status = input.status ?? current?.status ?? "lead";
  const id = current?.id ?? newId("stg");
  const name = input.name ?? current?.name ?? `Stage ${project.stages.length + 1}`;

  const row: Record<string, string | number | null> = {
    name,
    ...sent({
      amount: input.amount === undefined || input.amount === null ? input.amount : toCents(input.amount),
      sent_on: input.sent_on,
      expected_close_on: input.expected_close_on,
    }),
  };
  const moves = status !== current?.status;
  if (moves || (input.on && !OPEN.includes(status))) {
    if (status === "lost" && current?.status === "won") throw new Error("This stage was already won. If the client left, use cancelled.");
    if (status === "lost" && current?.status === "cancelled") throw new Error("This stage was won and cancelled, so what was due is still owed. It can't be lost.");
    if (status === "cancelled" && current?.status !== "won" && moves) throw new Error("Only a won stage can be cancelled. One that wasn't won yet is lost.");
    if (status === "lost" && !input.reason && moves) throw new Error("Ask the user why it was lost, and send it in reason. If they don't know, send that.");
    row.status = status;
    row.won_on = status === "won" ? (moves && current?.status === "cancelled" ? current.won_on : day) : status === "cancelled" ? current!.won_on : null;
    row.ended_on = status === "lost" || status === "cancelled" ? day : null;
    if (row.ended_on && row.won_on && row.ended_on < row.won_on) throw new Error(`It can't end before the day it was won, ${row.won_on}.`);
    row.reason = row.ended_on ? (input.reason ?? current?.reason ?? null) : null;
  } else if (input.reason) {
    row.reason = input.reason;
  }

  const words: Record<Status, string> = {
    lead: "is a lead", qualified: "is qualified", proposal: "has a proposal", negotiation: "is in negotiation",
    won: "was won", lost: "was lost", cancelled: "was cancelled",
  };
  if (current) statements.push(update("stages", id, row));
  else statements.push(insert("stages", { id, project_id: project.id, status, created_at: now(), ...row }));
  // Opening a project already leaves its own line in the log.
  if (project.stages.length || status !== "lead") {
    entries.push({
      action: moves ? `stage_${status}` : "stage_changed",
      business: project.business.id,
      project: project.id,
      detail: moves ? `${project.name}: ${name} ${words[status]}${input.on && input.on !== todayIs ? ` on ${day}` : ""}${row.reason ? ` (${row.reason})` : ""}` : `${project.name}: changed ${name}`,
    });
  }

  const hasCharges = Boolean(current?.charges.length);
  const amount = row.amount === undefined ? (current?.amount ?? null) : (row.amount as number | null);
  return {
    id,
    name,
    status,
    amount: amount === null ? null : fromCents(amount),
    ...(row.won_on && { won_on: row.won_on }),
    ...(row.ended_on && { ended_on: row.ended_on }),
    ...(status === "won" && !hasCharges && { next: "It has no charges yet, so it isn't counted as income. Ask the user how it will be paid (once, in parts, or every month, and since when) and add it with save_charge." }),
    ...(status === "cancelled" && moves && { note: "Its charges end this day and its payments stay. What was already due is still owed. If the user forgives it, end the charge before that day with save_charge." }),
  };
}
