// How a stage is charged, and what was paid.
import { env } from "cloudflare:workers";
import type { Access } from "./access";
import { addDays, addMonths, dayOf, duesBetween, nextDue, total, type Frequency } from "./billing.ts";
import { insert, save, update, type Entry } from "./changes";
import { newId, now, today } from "./helpers";
import { loadProject, needed, projectOf, type Charge } from "./projects";
import { chargedLines, fromCents, hasOpenStage, toCents, unpaid } from "./worth.ts";

export type ChargeInput = {
  id?: string;
  stage?: string;
  name?: string | null;
  amount?: number;
  frequency?: Frequency;
  starts_on?: string;
  ends_on?: string | null;
  times?: number;
  installments?: boolean;
};

export const FREQUENCY_WORDS: Record<Frequency, string> = {
  once: "once", fortnightly: "every fortnight", monthly: "every month", every_2_months: "every 2 months", every_3_months: "every 3 months",
};

export async function saveCharge(access: Access, input: ChargeInput) {
  const stageId = input.id ? null : needed(input.stage, "Send the stage of the new charge, or the id of a charge that exists.");
  const project = await loadProject(access, await (input.id ? projectOf(access, "charge", input.id) : projectOf(access, "stage", stageId!)));
  const stage = project.stages.find((other) => (stageId ? other.id === stageId : other.charges.some((charge) => charge.id === input.id)))!;
  const current = stage.charges.find((charge) => charge.id === input.id);
  const { currency, timezone } = project.business;
  const day = today(timezone);
  const say = (amount: number) => `${fromCents(amount)} ${currency}`;
  const log = (detail: string): Entry => ({ action: "charge_changed", business: project.business.id, project: project.id, detail: `${project.name}: ${detail}` });

  if (!current) {
    const frequency = needed(input.frequency, "How often is it charged? Send frequency.");
    const amount = toCents(needed(input.amount, "Send the amount of each charge."));
    const starts_on = input.starts_on ?? day;
    const ends_on = frequency === "once" ? null : endOf({ amount, frequency, starts_on, ends_on: null }, input);
    if (input.installments && !ends_on && frequency !== "once") throw new Error("A price paid in parts has an end. Send ends_on, or times with the number of payments.");
    const charge = { id: newId("chg"), stage_id: stage.id, name: input.name ?? null, amount, frequency, installments: input.installments && frequency !== "once" ? 1 : 0, starts_on, ends_on };
    checkEnd(charge);
    await save(access, [insert("charges", { ...charge, created_at: now() })], [log(`will be charged ${say(amount)} ${FREQUENCY_WORDS[frequency]} from ${starts_on}${ends_on ? ` to ${ends_on}` : ""}`)]);
    return { saved: true, charge: showCharge({ ...charge, paid: 0 }, day), ...(stage.status !== "won" && { note: `${stage.name} isn't won, so this isn't counted as income yet.` }) };
  }

  const changed: Charge = {
    ...current,
    name: input.name === undefined ? current.name : input.name,
    installments: input.installments === undefined ? current.installments : Number(input.installments),
    amount: input.amount === undefined ? current.amount : toCents(input.amount),
    frequency: input.frequency ?? current.frequency,
  };
  const newTerms = changed.amount !== current.amount || changed.frequency !== current.frequency;
  const happened = duesBetween(current, current.starts_on, addDays(day, -1)).length > 0 || current.paid > 0;

  // Something charged once, or a line where nothing has happened yet, is just corrected.
  if (!newTerms || current.frequency === "once" || !happened) {
    changed.starts_on = input.starts_on ?? current.starts_on;
    if (input.starts_on || changed.frequency !== current.frequency) changed.day = null;
    changed.ends_on = changed.frequency === "once" && input.ends_on === undefined ? null : endOf(changed, input);
    if (input.ends_on === undefined) checkEnd(changed);
    const { name, installments, amount, frequency, starts_on, ends_on, day: dayOfMonth } = changed;
    const ending = input.ends_on && !newTerms ? `the charge of ${say(amount)} ends on ${ends_on}` : `changed a charge: ${say(amount)} ${FREQUENCY_WORDS[frequency]} from ${starts_on}${ends_on ? ` to ${ends_on}` : ""}`;
    await save(access, [update("charges", current.id, { name, installments, amount, frequency, starts_on, ends_on, day: dayOfMonth ?? null })], [log(ending)]);
    return { saved: true, charge: showCharge(changed, day) };
  }

  // Changing the amount ends this line and starts another, so the months that already passed stay the same.
  const from = input.starts_on ?? day;
  const next = nextDue(current, from);
  if (!next && !input.starts_on) throw new Error("This charge is over. Add a new one with stage.");
  const starts_on = changed.frequency === current.frequency && next ? next.on : from;
  // Its day of the month stays, also when the new amount starts in a short month.
  const sameDay = changed.frequency === current.frequency ? dayOf(current) : null;
  const fresh: Charge = { ...changed, id: newId("chg"), starts_on, ends_on: current.ends_on, day: sameDay, paid: 0 };
  fresh.ends_on = fresh.frequency === "once" ? null : endOf(fresh, input);
  checkEnd(fresh);
  // If the old one had already ended, it stays that way.
  const ends_on = current.ends_on && current.ends_on < starts_on ? current.ends_on : addDays(starts_on, -1);
  const { paid: _, ...row } = fresh;
  delete (row as Record<string, unknown>).archived_at;
  await save(
    access,
    [update("charges", current.id, { ends_on }), insert("charges", { ...row, created_at: now() })],
    [log(`from ${starts_on} it is charged ${say(fresh.amount)} ${FREQUENCY_WORDS[fresh.frequency]}. It was ${say(current.amount)}`)],
  );
  return { saved: true, charge: showCharge(fresh, day), previous: { id: current.id, ends_on, note: "What was charged before stays the same." } };
}

function endOf(charge: Pick<Charge, "amount" | "frequency" | "starts_on" | "ends_on">, input: ChargeInput) {
  if (input.times && charge.frequency !== "once") return duesBetween({ ...charge, ends_on: null }, charge.starts_on, addMonths(charge.starts_on, input.times * 3))[input.times - 1].on;
  return input.ends_on === undefined ? charge.ends_on : input.ends_on;
}

function checkEnd(charge: Pick<Charge, "starts_on" | "ends_on">) {
  if (charge.ends_on && charge.ends_on < charge.starts_on) throw new Error(`It ends on ${charge.ends_on}, before it starts on ${charge.starts_on}.`);
}

export function showCharge(charge: Omit<Charge, "paid"> & { paid?: number }, day: string) {
  return {
    id: charge.id,
    ...(charge.name && { name: charge.name }),
    amount: fromCents(charge.amount),
    frequency: charge.frequency,
    ...(charge.installments && { installments: true }),
    starts_on: charge.starts_on,
    // In short months it goes to the last day.
    ...(charge.day && charge.day !== Number(charge.starts_on.slice(8)) && { day_of_month: charge.day }),
    ends_on: charge.ends_on,
    next_on: nextDue(charge, day)?.on ?? null,
    paid: fromCents(charge.paid ?? 0),
  };
}

// ---------- Payments ----------

export type PaymentInput = { project?: string; charge?: string; amount?: number; paid_on?: string; void?: string; reason?: string };

export async function recordPayment(access: Access, input: PaymentInput) {
  if (input.void) return voidPayment(access, input.void, input.reason);
  const amount = toCents(needed(input.amount, "Send the amount."));
  const projectId = input.charge ? await projectOf(access, "charge", input.charge) : needed(input.project, "Send the project that was paid, or the charge.");
  if (input.project && input.project !== projectId) throw new Error(`The charge ${input.charge} isn't from the project ${input.project}.`);
  const project = await loadProject(access, projectId);
  const { currency, timezone } = project.business;
  const day = today(timezone);
  const paid_on = input.paid_on ?? day;
  if (paid_on > day) throw new Error(`${paid_on} hasn't come yet. Today is ${day}. Record it when it is paid.`);

  // Without a charge it goes to the only one it can be for. If there are several, it counts for the oldest debt of the project.
  const lines = chargedLines(project);
  const owing = lines.filter((charge) => total(duesBetween(charge, charge.starts_on, day)) > charge.paid);
  const guess = lines.length === 1 ? lines[0] : owing.length === 1 ? owing[0] : undefined;
  const charge = input.charge ? project.stages.flatMap((stage) => stage.charges).find((line) => line.id === input.charge) : guess;

  const same = await env.DB.prepare("SELECT id FROM payments WHERE project_id = ? AND amount = ? AND paid_on = ? AND voided_at IS NULL LIMIT 1")
    .bind(project.id, amount, paid_on)
    .first<string>("id");
  const payment = { id: newId("pay"), project_id: project.id, charge_id: charge?.id ?? null, amount, paid_on, created_by: access.user.id, created_at: now() };
  await save(access, [insert("payments", payment)], [
    { action: "payment", business: project.business.id, project: project.id, detail: `${project.name} paid ${fromCents(amount)} ${currency}${paid_on === day ? "" : ` on ${paid_on}`}` },
  ]);

  const after = await loadProject(access, project.id);
  const late = unpaid(after, day);
  const soon = addMonths(day, 4);
  const pending = unpaid(after, soon);
  const next = pending.find((due) => due.on >= day);
  // Which dates this money went to.
  const covered = new Map<string, number>();
  for (const due of unpaid(project, soon)) covered.set(due.on, (covered.get(due.on) ?? 0) + due.amount);
  for (const due of pending) covered.set(due.on, (covered.get(due.on) ?? 0) - due.amount);
  const covers = [...covered].filter(([, cents]) => cents > 0).map(([on, cents]) => ({ on, amount: fromCents(cents) }));
  return {
    saved: true,
    payment: { id: payment.id, amount: fromCents(amount), currency, paid_on, counts_for: charge ? { charge: charge.id, ...(charge.name && { name: charge.name }) } : "the whole project, oldest debt first" },
    project: { id: project.id, name: project.name },
    still_late: fromCents(total(late)),
    ...(covers.length && { covers }),
    next_charge: next ? { on: next.on, missing: fromCents(next.amount) } : null,
    ...(same && { warning: `There was already a payment of the same amount on the same day, ${same}. If it is the same one, void this one.` }),
    ...(!lines.length && hasOpenStage(project) && { note: "Nothing is won in this project yet, so it counts as an advance." }),
  };
}

async function voidPayment(access: Access, id: string, reason?: string) {
  const project = await loadProject(access, await projectOf(access, "payment", id), true);
  const payment = (await env.DB.prepare("SELECT amount, paid_on, voided_at FROM payments WHERE id = ?").bind(id).first<{ amount: number; paid_on: string; voided_at: string | null }>())!;
  if (payment.voided_at) throw new Error("That payment was already voided.");
  if (!reason) throw new Error("Send the reason. Payments aren't deleted: they stay as voided, with their reason.");
  const { currency } = project.business;
  await save(access, [update("payments", id, { voided_at: now(), void_reason: reason })], [
    { action: "payment_voided", business: project.business.id, project: project.id, detail: `${project.name}: voided the payment of ${fromCents(payment.amount)} ${currency} from ${payment.paid_on} (${reason})` },
  ]);
  return { voided: { id, amount: fromCents(payment.amount), currency, paid_on: payment.paid_on }, project: { id: project.id, name: project.name } };
}
