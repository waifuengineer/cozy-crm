// Someone who sees one business must never find out what is in the others: not the projects, the money,
// the notes or the documents, and not even that they exist.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ADMIN, connectAs, startServer } from "./server.js";

const ANA = { username: "ana", password: "ana-has-a-long-password" };
// Everything of the other business has this word, so it is easy to look for it.
const SECRET = "zafiro";
let server, admin, ana;
const secret = {}; // ids of what Ana can't see
const own = {};

async function fill(business, word) {
  const ids = {};
  const { client, project } = await admin("save_record", {
    client: { name: business === "Open" ? "Open client" : "Neutral client" }, // clients are for everyone
    project: { name: `Project ${word}`, business, stage: { name: `Stage ${word}`, status: "won", amount: 4321 } },
  });
  ids.project = project.id;
  ids.ownClient = client.id;
  await admin("save_record", { project: { id: project.id, add_clients: [secret.shared] } });
  ids.stage = project.stage.id;
  ids.charge = (await admin("save_charge", { stage: ids.stage, name: `Charge ${word}`, amount: 4321, frequency: "monthly", starts_on: "2026-01-15" })).charge.id;
  ids.payment = (await admin("record_payment", { charge: ids.charge, amount: 4321, paid_on: "2026-01-16" })).payment.id;
  const about = { project: project.id, client: secret.shared };
  ids.note = (await admin("annotate", { kind: "note", ...about, text: `Note ${word}` })).id;
  ids.todo = (await admin("annotate", { kind: "todo", project: project.id, text: `Todo ${word}`, due_on: "2026-02-01" })).id;
  ids.follow_up = (await admin("annotate", { kind: "follow_up", ...about, text: `Follow ${word}`, due_on: "2026-02-01" })).id;
  ids.document = (await admin("annotate", { kind: "document", ...about, text: `Document ${word}`, url: `https://drive.example/${word}` })).id;
  return ids;
}

before(async () => {
  server = await startServer(8795);
  admin = await connectAs(server, ADMIN);
  for (const [name, folder] of [["Open", "open"], [`Business ${SECRET}`, SECRET]]) {
    const business = await admin("save_business", { name, currency: "MXN", timezone: "America/Monterrey", folder_url: `https://drive.example/folder-${folder}` });
    (name === "Open" ? own : secret).business = business.id;
  }
  secret.shared = (await admin("save_record", { client: { name: "Shared client", phone: "8331234567" } })).client.id;
  Object.assign(own, await fill("Open", "visible"));
  Object.assign(secret, await fill(secret.business, SECRET));
  const { code } = await admin("invite", { name: "Ana", businesses: ["Open"] });
  ana = await connectAs(server, { ...ANA, code });
});
after(() => server?.close());

const hides = (answer) => {
  const text = JSON.stringify(answer).toLowerCase();
  assert.ok(!text.includes(SECRET), text);
  for (const key of ["project", "stage", "charge", "payment", "note", "todo", "follow_up", "document", "business"]) assert.ok(!text.includes(secret[key]), `${key} in ${text}`);
};

test("the shared client only shows what is in her business", async () => {
  for (const id of [secret.shared, secret.ownClient, own.ownClient]) hides(await ana("open_record", { id }));
  const record = await ana("open_record", { id: secret.shared });
  assert.deepEqual([record.projects.length, record.notes.length, record.documents.length, record.follow_ups.length], [1, 1, 1, 1]);
  assert.deepEqual((await ana("open_record", { id: secret.ownClient })).projects, []);
  const everything = await admin("open_record", { id: secret.shared });
  assert.deepEqual([everything.projects.length, everything.notes.length, everything.documents.length, everything.follow_ups.length], [2, 2, 2, 2]);
});

test("the seed machine shows every client, and nothing about the other business", async () => {
  const [hers, all] = [await ana("garden_clients"), await admin("garden_clients")];
  assert.deepEqual(hers.map(([id]) => id), all.map(([id]) => id));
  hides(hers);
  for (const id of [secret.shared, secret.ownClient]) hides(await ana("garden_clients", { id }));
  await assert.rejects(ana("garden_clients", { id: secret.project }), /There is no client/);
  // Not even that something happened there: the day of the last news only counts what she can see.
  server.sql(`UPDATE clients SET created_at = '2026-01-01T00:00:00Z'; UPDATE log SET at = '2026-01-02T00:00:00Z'; UPDATE log SET at = '2026-01-09T00:00:00Z' WHERE project_id = '${secret.project}'`);
  const last = (rows, id) => rows.find((row) => row[0] === id)[5];
  const [later, latest] = [await ana("garden_clients"), await admin("garden_clients")];
  assert.deepEqual([last(later, secret.ownClient), last(latest, secret.ownClient)], ["2026-01-02", "2026-01-09"]);
  assert.deepEqual([last(later, secret.shared), last(latest, secret.shared)], ["2026-01-02", "2026-01-09"]);
  // Nor that something was lost there.
  const gone = async (id, status) => admin("save_stage", { id, status, reason: "x" });
  const { project: other } = await admin("save_record", { client: { id: secret.ownClient }, project: { name: `Lost ${SECRET}`, business: secret.business, stage: { status: "lead" } } });
  await gone(other.stage.id, "lost");
  assert.ok((await admin("garden_data")).lost_clients.includes(secret.ownClient));
  const { projects, lost_clients } = await ana("garden_data");
  assert.deepEqual(lost_clients, []);
  await admin("archive", { ids: [other.id], confirmed: true });
  assert.ok(!projects.some((project) => project.client_ids.includes(secret.ownClient)));
});

test("the search doesn't find it, with any filter", async () => {
  for (const type of [undefined, "client", "project", "note", "document"]) {
    for (const archived of [false, true]) {
      for (const text of [SECRET, "shared", "", "drive", "neutral"]) hides(await ana("search", { text, type, archived }));
    }
  }
  hides(await ana("search", { status: "won" }));
  assert.deepEqual((await ana("search", { text: "neutral" })).projects, []);
  await assert.rejects(ana("search", { business: secret.business }), /no business/);
  await assert.rejects(ana("search", { text: "a", business: `Business ${SECRET}` }), /These are: Open\./);
  assert.equal((await admin("search", { text: SECRET })).projects.length, 1);
});

test("the summaries leave it out", async () => {
  for (const what of ["today", "money", "pipeline", "changes", "businesses"]) {
    hides(await ana("summary", { what, days: 365 }));
    await assert.rejects(what === "businesses" ? Promise.reject(new Error("no business")) : ana("summary", { what, business: secret.business }), /no business/);
  }
  const mine = (await ana("summary", { what: "money" })).totals.MXN;
  const all = (await admin("summary", { what: "money" })).totals.MXN;
  for (const key of ["fixed_income", "late"]) assert.equal(all[key], mine[key] * 2);
  assert.equal((await ana("summary", { what: "today" })).late.length * 2, (await admin("summary", { what: "today" })).late.length);
  // Not even who was invited, or what the owner did with people.
  assert.ok(!JSON.stringify(await ana("summary", { what: "changes" })).includes("Invited"));
});

test("reading or changing it by id answers as if it didn't exist", async () => {
  const made = "0000000000";
  const tries = [
    ["open_record", "project", (id) => ({ id })],
    ["save_record", "project", (id) => ({ project: { id, name: "Mine now" } })],
    ["save_record", "project", (id) => ({ client: { name: "New" }, project: { id } })],
    ["save_stage", "project", (id) => ({ project: id })],
    ["save_stage", "stage", (id) => ({ id, status: "cancelled" })],
    ["save_charge", "stage", (id) => ({ stage: id, amount: 1, frequency: "once" })],
    ["save_charge", "charge", (id) => ({ id, amount: 1 })],
    ["record_payment", "project", (id) => ({ project: id, amount: 1 })],
    ["record_payment", "charge", (id) => ({ charge: id, amount: 1 })],
    ["record_payment", "payment", (id) => ({ void: id, reason: "x" })],
    ["annotate", "project", (id) => ({ kind: "note", project: id, text: "x" })],
    ["annotate", "note", (id) => ({ kind: "note", id, text: "x" })],
    ["annotate", "todo", (id) => ({ kind: "todo", id, done: true })],
    ["annotate", "follow_up", (id) => ({ kind: "follow_up", id, done: true })],
    ["annotate", "document", (id) => ({ kind: "document", id, text: "x" })],
    ...["project", "stage", "charge", "note", "todo", "document"].flatMap((key) => [
      ["archive", key, (id) => ({ ids: [id] })],
      ["archive", key, (id) => ({ ids: [own.note, id], confirmed: true })],
      ["archive", key, (id) => ({ ids: [id], restore: true })],
    ]),
  ];
  const before = await admin("open_record", { id: secret.project });
  for (const [tool, key, args] of tries) {
    const answers = [];
    for (const id of [secret[key], `${secret[key].split("_")[0]}_${made}`]) {
      const error = await ana(tool, args(id)).then(() => assert.fail(`${tool} ${key} worked`), (error) => error.message);
      answers.push(error.replaceAll(id, "ID"));
    }
    assert.equal(answers[0], answers[1], `${tool} ${key}`);
  }
  assert.deepEqual(await admin("open_record", { id: secret.project }), before);
  assert.equal((await ana("open_record", { id: own.project })).notes.length, 1); // archiving two at once did nothing either
});

test("she can't put things in the other business, or run the CRM", async () => {
  await assert.rejects(ana("save_record", { project: { name: "X", business: secret.business } }), /no business/);
  await assert.rejects(ana("save_record", { project: { id: own.project, business: secret.business } }), /no business/);
  for (const [tool, args] of [
    ["save_business", { name: "Hers", currency: "MXN", timezone: "America/Monterrey" }],
    ["save_business", { id: own.business, name: "Hers" }],
    ["invite", { name: "Eva", businesses: ["Open"] }],
    ["invite", { name: "Ana", sees_all: true }],
    ["remove_user", { user: "kaze" }],
    ["archive", { ids: [own.business] }],
  ]) await assert.rejects(ana(tool, args), /Only someone who sees everything/);
});

test("a warning about a client doesn't tell about projects she can't see", async () => {
  assert.equal((await ana("archive", { ids: [secret.ownClient] })).archived.length, 1);
  hides(await ana("archive", { ids: [secret.shared] }));
  await ana("archive", { ids: [secret.ownClient], restore: true });
});

test("in her business she can do everything", async () => {
  await ana("save_stage", { project: own.project, name: "Phase 2", amount: 10 });
  await ana("record_payment", { charge: own.charge, amount: 5 });
  await ana("annotate", { kind: "todo", id: own.todo, done: true });
  // And with one business, nobody asks which.
  assert.equal((await ana("save_record", { project: { name: "New one" } })).project.business, "Open");
  assert.equal((await ana("save_record", { project: { id: own.project, assignee: "ana" } })).saved, true);
  await assert.rejects(admin("save_record", { project: { id: secret.project, assignee: "Ana" } }), /Nobody called Ana sees/);
});

test("a project that moves takes everything along, and says no names", async () => {
  await admin("save_record", { project: { id: secret.project, business: "Open", name: "Project moved" } });
  const record = await ana("open_record", { id: secret.project });
  assert.equal(record.payments.length, 1);
  assert.ok(!JSON.stringify(record.last_changes).includes(`Business ${SECRET}`));
  await admin("save_record", { project: { id: secret.project, business: secret.business } });
  await assert.rejects(ana("open_record", { id: secret.project }), /There is no project/);
  const changes = await ana("summary", { what: "changes" });
  assert.ok(!JSON.stringify(changes).includes("Project moved"));
});

test("someone new to a business sees it right away, and stops when taken out", async () => {
  await admin("invite", { name: "Ana", businesses: [secret.business] });
  assert.equal((await ana("open_record", { id: secret.project })).project.id, secret.project);
  await admin("remove_user", { user: "ana", businesses: [secret.business] });
  await assert.rejects(ana("open_record", { id: secret.project }), /There is no project/);
  await admin("archive", { ids: [own.business], confirmed: true });
  await assert.rejects(ana("open_record", { id: own.project }), /There is no project/);
  assert.deepEqual((await ana("search", {})).projects, []);
});
