// The tools, through a real MCP client, against a real local Worker.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { addDays, addMonths } from "../src/billing.ts";
import { ADMIN, connectAs, startServer } from "./server.js";

const ZONE = "America/Monterrey";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format();
let server, crm;

before(async () => {
  server = await startServer(8794);
  crm = await connectAs(server, ADMIN);
  await crm("save_business", { name: "Carpentry", currency: "MXN", timezone: ZONE });
  crm = await connectAs(server, ADMIN); // now it hears about the business
});
after(() => server?.close());

// A project with one stage, ready to charge.
async function won(name, more = {}) {
  const { project } = await crm("save_record", { project: { name, stage: { status: "won" }, ...more } });
  return { id: project.id, stage: project.stage.id };
}

test("the tools say what they do to the data", async () => {
  const { tools } = await crm.client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name).filter((name) => name !== "garden_data" && name !== "view_garden").sort(),
    ["annotate", "archive", "invite", "open_record", "record_payment", "remove_user", "save_business", "save_charge", "save_record", "save_stage", "search", "summary"],
  );
  for (const tool of tools) assert.equal(tool.annotations.readOnlyHint, ["search", "open_record", "summary", "view_garden", "garden_data"].includes(tool.name), tool.name);
  assert.match(crm.client.getInstructions(), new RegExp(`Kaze, who sees everything.*Carpentry \\(MXN, ${ZONE}\\)`));
});

test("serves the skills, and they only name tools and fields that exist", async () => {
  const client = new SkillsClient(crm.client);
  const { skills } = await client.list();
  assert.deepEqual(skills.map((skill) => skill.frontmatter.name), ["daily-review", "using-the-crm"]);
  const { tools } = await crm.client.listTools();
  const known = JSON.stringify(tools);
  for (const skill of skills) {
    const read = await client.read(skill);
    assert.ok(read.verified);
    for (const [, word] of readFileSync(`skills/${skill.frontmatter.name}/SKILL.md`, "utf8").matchAll(/`([a-z_]+)(?:: \w+)?`/g)) assert.ok(known.includes(`"${word}"`), word);
  }
});

test("a lead is a client with a project in lead", async () => {
  const saved = await crm("save_record", {
    client: { name: "Laura Núñez", company: "Café Azul", phone: "+52 (833) 123-4567", email: "Laura@Example.com", source: "Instagram", extra: { Birthday: "May 3" } },
    project: { name: "Kitchen", stage: { amount: 85000.5 } },
  });
  assert.equal(saved.project.stage.status, "lead");
  const record = await crm("open_record", { id: saved.project.id });
  assert.deepEqual(record.clients.map((client) => client.name), ["Laura Núñez"]);
  assert.equal(record.money.potential, 85000.5);
  assert.equal(record.garden, "a pot in the greenhouse");
  const client = await crm("open_record", { id: saved.client.id });
  assert.deepEqual(client.client.extra, { Birthday: "May 3" });
  assert.equal(client.projects[0].name, "Kitchen");
});

test("finds a client that exists by phone or email, and saves nothing", async () => {
  for (const same of [{ phone: "833 123 4567" }, { phone: "528331234567" }, { email: "laura@example.com " }]) {
    const answer = await crm("save_record", { client: { name: "Lau", ...same }, project: { name: "Never saved" } });
    assert.equal(answer.saved, false);
    assert.equal(answer.possible_duplicates[0].name, "Laura Núñez");
  }
  assert.deepEqual((await crm("search", { text: "never saved" })).projects, []);
  const { client: other } = await crm("save_record", { client: { name: "Lau" } });
  assert.equal((await crm("save_record", { client: { id: other.id, phone: "8331234567" } })).possible_duplicates[0].name, "Laura Núñez");
  await crm("archive", { ids: [other.id] });
  const answer = await crm("save_record", { client: { name: "Pedro Núñez", phone: "8331234567" }, allow_duplicate: true });
  assert.equal(answer.saved, true);
});

test("changes only what was sent, and null empties it", async () => {
  const { client } = await crm("save_record", { client: { name: "Marco", company: "Roble", source: "Fair", extra: { size: "M", color: "red" } } });
  await crm("save_record", { client: { id: client.id, company: null, extra: { color: null, pet: "Cat" } } });
  const { client: now } = await crm("open_record", { id: client.id });
  assert.deepEqual(now, { id: client.id, name: "Marco", source: "Fair", extra: { size: "M", pet: "Cat" } });
  await assert.rejects(crm("save_record", { client: { id: client.id, referred_by: client.id } }), /themselves/);
  await assert.rejects(crm("save_record", { client: { id: "cli_nothing", name: "X" } }), /There is no client/);
});

test("a project can have none, one or several clients", async () => {
  const { project } = await crm("save_record", { project: { name: "Own workshop" } });
  const ids = [];
  for (const name of ["Rosa", "Raúl"]) ids.push((await crm("save_record", { client: { name }, project: { id: project.id } })).client.id);
  assert.deepEqual((await crm("open_record", { id: project.id })).clients.map((client) => client.name), ["Raúl", "Rosa"]);
  // Linking twice does nothing.
  await crm("save_record", { project: { id: project.id, add_clients: ids, remove_clients: [ids[0]] } });
  assert.deepEqual((await crm("open_record", { id: project.id })).clients.map((client) => client.name), ["Raúl"]);
  await assert.rejects(crm("save_record", { project: { id: project.id, remove_clients: [ids[0]] } }), /isn't a client/);
});

test("the stages go from lead to won or lost", async () => {
  const { project } = await crm("save_record", { project: { name: "Shelves", stage: { name: "Living room", amount: 1000 } } });
  const id = project.stage.id;
  await crm("save_stage", { id, status: "proposal", sent_on: "2026-03-01", expected_close_on: "2026-04-01" });
  await assert.rejects(crm("save_stage", { id, status: "lost" }), /why it was lost/);
  await assert.rejects(crm("save_stage", { id, status: "cancelled" }), /Only a won stage/);
  const lost = await crm("save_stage", { id, status: "lost", reason: "Too expensive", on: "2026-04-02" });
  assert.equal(lost.stage.ended_on, "2026-04-02");
  // Back to negotiation: it wasn't lost.
  await crm("save_stage", { id, status: "negotiation" });
  let [stage] = (await crm("open_record", { id: project.id })).stages;
  assert.deepEqual([stage.ended_on, stage.reason, stage.amount, stage.sent_on], [undefined, undefined, 1000, "2026-03-01"]);

  const win = await crm("save_stage", { id, status: "won", on: "2026-04-05" });
  assert.match(win.stage.next, /save_charge/);
  await assert.rejects(crm("save_stage", { id, status: "lost", reason: "They left" }), /cancelled/);
  await assert.rejects(crm("save_stage", { id, status: "cancelled", on: "2026-04-01" }), /before the day it was won/);
  await assert.rejects(crm("save_stage", { id, status: "cancelled", on: addDays(today, 5) }), /hasn't come yet.*save_charge/);
  await crm("save_stage", { id, status: "cancelled", on: "2026-05-01", reason: "Moved away" });
  [stage] = (await crm("open_record", { id: project.id })).stages;
  assert.deepEqual([stage.won_on, stage.ended_on], ["2026-04-05", "2026-05-01"]);
  await assert.rejects(crm("save_stage", { id, status: "lost", reason: "x" }), /still owed/);
  await crm("save_stage", { id, status: "won" }); // it was a mistake
  [stage] = (await crm("open_record", { id: project.id })).stages;
  assert.deepEqual([stage.won_on, stage.ended_on], ["2026-04-05", undefined]);

  const second = await crm("save_stage", { project: project.id });
  assert.deepEqual([second.stage.name, second.stage.status], ["Stage 2", "lead"]);
});

test("changing the amount leaves the past as it was", async () => {
  const project = await won("Website care");
  const starts_on = addMonths(today, -3);
  const { charge } = await crm("save_charge", { stage: project.stage, amount: 1000, frequency: "monthly", starts_on });
  const next = addMonths(starts_on, 5);
  const change = await crm("save_charge", { id: charge.id, amount: 1500, starts_on: addDays(next, -3) });
  assert.equal(change.charge.starts_on, next); // still charged on the same day of the month
  assert.equal(change.previous.ends_on, addDays(next, -1));
  const { stages, money } = await crm("open_record", { id: project.id });
  assert.deepEqual(stages[0].charges.map((line) => [line.amount, line.ends_on]), [[1000, addDays(next, -1)], [1500, null]]);
  // On the 31st, three months ago can be a 30th. Then this month's charge was yesterday, and it is late too.
  assert.equal(money.late, addMonths(starts_on, 3) === today ? 3000 : 4000);
  assert.equal(money.fixed_income, 1000);
});

test("charging again something that ended doesn't invent the months in between", async () => {
  const project = await won("Seasonal");
  const { charge } = await crm("save_charge", { stage: project.stage, amount: 100, frequency: "monthly", starts_on: "2026-01-10", times: 2 });
  await crm("record_payment", { charge: charge.id, amount: 200 });
  const again = await crm("save_charge", { id: charge.id, amount: 150, starts_on: "2027-06-10", ends_on: null });
  assert.equal(again.previous.ends_on, "2026-02-10");
  const { money, stages } = await crm("open_record", { id: project.id });
  assert.deepEqual([money.late, money.fixed_income], [0, 0]);
  assert.equal(stages[0].charges[1].next_on, "2027-06-10");
});

test("a charge of the last day of the month keeps it when its price changes in February", async () => {
  const project = await won("Rent");
  const { charge } = await crm("save_charge", { stage: project.stage, amount: 100, frequency: "monthly", starts_on: "2026-10-31" });
  const change = await crm("save_charge", { id: charge.id, amount: 120, starts_on: "2027-02-01" });
  assert.deepEqual([change.charge.starts_on, change.charge.day_of_month], ["2027-02-28", 31]);
  await crm("save_charge", { id: change.charge.id, ends_on: "2027-04-30" });
  await crm("save_stage", { id: project.stage, status: "cancelled" });
  const [, line] = (await crm("open_record", { id: project.id })).stages[0].charges;
  assert.deepEqual([line.ends_on, line.next_on], [today, null]);
});

test("a charge that hasn't happened is only corrected", async () => {
  const project = await won("Table");
  const { charge } = await crm("save_charge", { stage: project.stage, amount: 900, frequency: "monthly", starts_on: addDays(today, 5) });
  const change = await crm("save_charge", { id: charge.id, amount: 950, frequency: "once" });
  assert.equal(change.charge.id, charge.id);
  assert.equal((await crm("open_record", { id: project.id })).stages[0].charges.length, 1);
});

test("a price in parts: down payment, twelve payments, and it isn't fixed income", async () => {
  const project = await won("House");
  await crm("save_charge", { stage: project.stage, name: "Down payment", amount: 5000, frequency: "once" });
  const { charge } = await crm("save_charge", { stage: project.stage, amount: 1000, frequency: "monthly", starts_on: "2027-01-31", times: 12, installments: true });
  assert.equal(charge.ends_on, "2027-12-31");
  assert.equal((await crm("open_record", { id: project.id })).money.fixed_income, 0);
  await assert.rejects(crm("save_charge", { stage: project.stage, amount: 10, frequency: "monthly", installments: true }), /has an end/);
  await assert.rejects(crm("save_charge", { stage: project.stage, amount: 10, frequency: "monthly", starts_on: "2027-02-01", ends_on: "2027-01-01" }), /before it starts/);
  await assert.rejects(crm("save_charge", { stage: project.stage, amount: 10, frequency: "monthly", starts_on: "2027-02-30" }), /real day/);
});

test("payments: partial, ahead of time, to the right charge, and voided", async () => {
  const project = await won("Garden doors");
  const starts_on = addMonths(today, -1);
  // On the 31st, a month ago can be a 30th. Then the second charge was yesterday, and it is late too.
  const isToday = addMonths(starts_on, 1) === today;
  const late = isToday ? 600 : 1600;
  const { charge } = await crm("save_charge", { stage: project.stage, amount: 1000, frequency: "monthly", starts_on });
  const first = await crm("record_payment", { project: project.id, amount: 400 });
  assert.equal(first.payment.counts_for.charge, charge.id);
  assert.equal(first.still_late, late);
  assert.deepEqual(first.covers, [{ on: starts_on, amount: 400 }]);
  assert.deepEqual(first.next_charge, { on: isToday ? today : addMonths(starts_on, 2), missing: 1000 });
  const again = await crm("record_payment", { project: project.id, amount: 400 });
  assert.match(again.warning, /already a payment/);
  await assert.rejects(crm("record_payment", { void: again.payment.id }), /Send the reason/);
  await crm("record_payment", { void: again.payment.id, reason: "Typed twice" });
  await assert.rejects(crm("record_payment", { void: again.payment.id, reason: "x" }), /already voided/);
  const record = await crm("open_record", { id: project.id });
  assert.equal(record.money.late, late);
  assert.equal(record.payments.length, 2);
  assert.equal(record.payments.find((payment) => payment.id === again.payment.id).voided, "Typed twice");
  await assert.rejects(crm("record_payment", { project: project.id, amount: 1, paid_on: addDays(today, 1) }), /hasn't come yet/);
  await assert.rejects(crm("record_payment", { project: project.id, amount: -5 }), /amount/);

  const { project: lead } = await crm("save_record", { project: { name: "Early payer" } });
  const advance = await crm("record_payment", { project: lead.id, amount: 500 });
  assert.match(advance.note, /advance/);
  await crm("save_stage", { id: lead.stage.id, status: "won" });
  await crm("save_charge", { stage: lead.stage.id, amount: 800, frequency: "once", starts_on: addDays(today, -2) });
  assert.equal((await crm("open_record", { id: lead.id })).money.late, 300);
});

test("notes, to-dos, follow-ups and documents", async () => {
  const { client } = await crm("save_record", { client: { name: "Nadia" } });
  await crm("annotate", { kind: "note", client: client.id, text: "Prefers mornings" });
  await assert.rejects(crm("annotate", { kind: "follow_up", client: client.id, text: "Call her", due_on: today }), /needs a project.*save_record/);
  await assert.rejects(crm("annotate", { kind: "todo", text: "Something" }), /Send the project/);
  await assert.rejects(crm("annotate", { kind: "note", text: "Loose" }), /Send a client/);
  const { project } = await crm("save_record", { client: { id: client.id }, project: { name: "Wardrobe for Nadia" } });
  await assert.rejects(crm("annotate", { kind: "follow_up", project: project.id, text: "Call" }), /with a client/);
  const call = await crm("annotate", { kind: "follow_up", client: client.id, project: project.id, text: "Call her", due_on: addDays(today, -1) });
  const todo = await crm("annotate", { kind: "todo", project: project.id, text: "Buy hinges" });
  assert.match(todo.note, /no day/);
  await crm("annotate", { kind: "todo", id: call.id, due_on: addDays(today, 3) });
  await crm("annotate", { kind: "todo", id: todo.id, done: true });
  let record = await crm("open_record", { id: client.id });
  assert.deepEqual(record.follow_ups, [{ id: call.id, text: "Call her", due_on: addDays(today, 3), project: "Wardrobe for Nadia" }]);
  assert.equal(record.notes[0].text, "Prefers mornings");
  assert.deepEqual((await crm("open_record", { id: project.id })).todos.map((other) => other.id), [call.id]);

  await assert.rejects(crm("annotate", { kind: "document", project: project.id, text: "Plans" }), /Send the link/);
  await assert.rejects(crm("annotate", { kind: "document", project: project.id, text: "Plans", url: "javascript:alert(1)" }), /url/i);
  const plans = await crm("annotate", { kind: "document", project: project.id, text: "Plans", url: "https://drive.example/plans" });
  assert.match(plans.note, /no shared folder/);
  await crm("annotate", { kind: "document", id: plans.id, text: "Final plans" });
  const found = await crm("search", { text: "final drive", type: "document" });
  assert.deepEqual([found.documents[0].title, found.documents[0].url], ["Final plans", "https://drive.example/plans"]);
});

test("searches without minding accents, by client too, and by status", async () => {
  assert.deepEqual((await crm("search", { text: "nunez cafe" })).clients.map((client) => client.name), ["Laura Núñez"]);
  assert.deepEqual((await crm("search", { text: "LAURA" })).projects.map((project) => project.name), ["Kitchen"]);
  assert.deepEqual((await crm("search", { text: "123-4567", type: "client" })).clients.map((client) => client.name).sort(), ["Laura Núñez"]);
  assert.equal((await crm("search", { text: "8331234567", type: "client" })).clients.length, 2);
  assert.deepEqual(await crm("search", { text: "100%_" }), { clients: [], projects: [], notes: [], documents: [] });
  const leads = await crm("search", { status: "lead" });
  assert.ok(leads.projects.some((project) => project.name === "Kitchen"));
  assert.ok(!leads.projects.some((project) => project.name === "House"));
  const few = await crm("search", { limit: 2 });
  assert.equal(few.projects.length, 2);
  assert.match(few.more, /more/);
});

test("today: what is late, what is for today and what comes next", async () => {
  const { business } = await crm("save_business", { name: "Agenda", currency: "USD", timezone: ZONE }).then((saved) => ({ business: saved }));
  const project = await won("Clock", { business: business.id });
  await crm("save_charge", { stage: project.stage, amount: 100, frequency: "once", starts_on: addDays(today, -10) });
  await crm("save_charge", { stage: project.stage, amount: 50, frequency: "once", starts_on: today });
  await crm("save_charge", { stage: project.stage, amount: 25, frequency: "once", starts_on: addDays(today, 7) });
  await crm("save_charge", { stage: project.stage, amount: 12, frequency: "once", starts_on: addDays(today, 8) });
  await crm("annotate", { kind: "todo", project: project.id, text: "Yesterday", due_on: addDays(today, -1) });
  await crm("annotate", { kind: "todo", project: project.id, text: "Now", due_on: today });
  const agenda = await crm("summary", { what: "today", business: "agenda" });
  assert.equal(agenda.today, today);
  assert.deepEqual(agenda.late.map((item) => item.missing ?? item.text), [100, "Yesterday"]);
  assert.deepEqual(agenda.due_today.map((item) => item.amount ?? item.text).sort(), [50, "Now"]);
  assert.deepEqual(agenda.next_7_days.map((item) => [item.on, item.amount]), [[addDays(today, 7), 25]]);

  const money = await crm("summary", { what: "money", business: "Agenda" });
  assert.deepEqual(Object.keys(money.totals), ["USD"]);
  assert.equal(money.totals.USD.late, 100);
  assert.deepEqual(money.month_by_project.map((row) => row.project), money.totals.USD.month ? ["Clock"] : []);
  const advance = await crm("save_business", { name: "Only advance", currency: "MXN", timezone: ZONE });
  const { project: lead } = await crm("save_record", { project: { name: "Paid first", business: advance.id } });
  await crm("record_payment", { project: lead.id, amount: 5 });
  await assert.rejects(crm("save_business", { id: advance.id, currency: "USD" }), /already has amounts/);
  await crm("archive", { ids: [advance.id], confirmed: true });
  const all = await crm("summary", { what: "money" });
  assert.deepEqual(Object.keys(all.totals).sort(), ["MXN", "USD"]);
});

test("each business has its own today", async () => {
  // At any moment, one of these two is on another day.
  const zones = ["Pacific/Kiritimati", "Pacific/Pago_Pago"];
  const days = zones.map((timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone }).format());
  assert.notEqual(days[0], days[1]);
  const seen = [];
  for (const [i, timezone] of zones.entries()) {
    const business = await crm("save_business", { name: `Zone ${i}`, currency: "MXN", timezone });
    const project = await won(`Project ${i}`, { business: business.id });
    await crm("annotate", { kind: "todo", project: project.id, text: "Early day", due_on: days[1] });
    const agenda = await crm("summary", { what: "today", business: business.id });
    seen.push([agenda.late.length, agenda.due_today.length]);
    const paid = crm("record_payment", { project: project.id, amount: 5, paid_on: days[0] });
    if (i === 0) assert.equal((await paid).payment.paid_on, days[0]);
    else await assert.rejects(paid, /hasn't come yet/);
  }
  assert.deepEqual(seen, [[1, 0], [0, 1]]);
});

test("the pipeline and the changes", async () => {
  const pipeline = await crm("summary", { what: "pipeline", business: "Carpentry" });
  assert.ok(pipeline.totals.MXN.lead.potential >= 85000.5);
  assert.ok(pipeline.open.every((row) => ["lead", "qualified", "proposal", "negotiation"].includes(row.status)));
  const { changes } = await crm("summary", { what: "changes", business: "Agenda", days: 1 });
  assert.ok(changes.length > 3);
  assert.ok(changes.every((change) => change.business === "Agenda" && change.by === "Kaze"));
});

test("archiving warns about money, hides, and can be undone", async () => {
  const project = await won("Fence", { business: "Carpentry" });
  const { charge } = await crm("save_charge", { stage: project.stage, amount: 777, frequency: "monthly" });
  const warned = await crm("archive", { ids: [project.id] });
  assert.equal(warned.archived, false);
  assert.match(warned.warnings[0], /777 MXN every month.*stop counting as income/);
  await crm("archive", { ids: [project.id], confirmed: true });
  assert.deepEqual((await crm("search", { text: "fence", type: "project" })).projects, []);
  assert.equal((await crm("search", { text: "fence", type: "project", archived: true })).projects[0].id, project.id);
  await assert.rejects(crm("save_stage", { id: project.stage, amount: 5 }), /There is no project/);
  await crm("archive", { ids: [project.id], restore: true });
  assert.equal((await crm("open_record", { id: project.id })).money.fixed_income, 777);
  await assert.rejects(crm("archive", { ids: [project.id], restore: true }), /to restore/);

  assert.match((await crm("archive", { ids: [charge.id] })).warnings[0], /777/);
  await crm("archive", { ids: [charge.id], confirmed: true });
  assert.equal((await crm("open_record", { id: project.id })).money.fixed_income, 0);

  const [client] = (await crm("search", { text: "raul", type: "client" })).clients;
  assert.match((await crm("archive", { ids: [client.id] })).archived[0].note, /Own workshop.*leaves the projects/);
  assert.deepEqual((await crm("search", { text: "raul", type: "client" })).clients, []);
  assert.equal((await crm("search", { text: "own workshop" })).projects.length, 1);
  await assert.rejects(crm("archive", { ids: ["pay_123"] }), /voided/);
});

test("moving a project keeps its history, only between the same currency", async () => {
  const project = await won("Traveler", { business: "Carpentry" });
  await assert.rejects(crm("save_record", { project: { id: project.id, business: "Agenda" } }), /can't move/);
  await crm("save_record", { project: { id: project.id, business: "Zone 0" } });
  assert.equal((await crm("open_record", { id: project.id })).project.business, "Zone 0");
});

// Last, because connecting the same app again ends its session before.
test("an app that speaks the old protocol works too", async () => {
  const old = await connectAs(server, ADMIN, "legacy");
  assert.equal((await old("summary", { what: "businesses" })).businesses[0].name, "Carpentry");
});
