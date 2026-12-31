// The garden: what the server sends, who can see it, and that everything can be drawn.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { addDays, addMonths } from "../src/billing.ts";
import { findClients, readClients, whatsappNumber } from "../public/clients.js";
import { drawGarden, drawGreenhouse, MACHINE } from "../public/scene.js";
import { choresOf, gnomes, lookBefore } from "../public/gnomes.js";
import { random } from "../public/pixels.js";
import { wordsIn } from "../public/words.js";
import { ADMIN, connectAs, post, startServer, webLogin } from "./server.js";

const ZONE = "America/Monterrey";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format();
const ANA = { username: "ana", password: "ana-has-a-long-password" };
let server, crm, cookie, anaCookie;

before(async () => {
  server = await startServer(8796);
  crm = await connectAs(server, ADMIN);
  for (const name of ["Carpentry", "Secret"]) await crm("save_business", { name, currency: "MXN", timezone: ZONE });
  ({ cookie } = await webLogin(server, ADMIN));
  const { code } = await crm("invite", { name: "Ana", businesses: ["Carpentry"] });
  ({ cookie: anaCookie } = await webLogin(server, { ...ANA, code }));
});
after(() => server?.close());

const garden = async (who = cookie) => (await fetch(`${server.url}/garden.json`, { headers: { cookie: who } })).json();
const see = (at, sizes, who = cookie) => post(`${server.url}/seen`, JSON.stringify({ at, sizes }), { cookie: who });
const kinds = async (who) => (await garden(who)).away.events.map((event) => `${event.kind} ${event.name}`);
// As if the last visit had been some days ago.
const lastVisit = (days) => server.sql(`UPDATE users SET last_visit_at = '${new Date(Date.now() - days * 86400000).toISOString()}'`);

async function add(name, status, charge, business = "Carpentry") {
  // Clients are for everyone, so the ones of the other business have a neutral name.
  const client = business === "Carpentry" ? `Client of ${name}` : "Someone else";
  const { project } = await crm("save_record", { client: { name: client }, project: { name, business, stage: { status: status === "won" ? "won" : "lead", amount: 500 } } });
  if (status !== "won" && status !== "lead") await crm("save_stage", { id: project.stage.id, status });
  if (charge) await crm("save_charge", { stage: project.stage.id, ...charge });
  return { id: project.id, stage: project.stage.id };
}

test("the page asks for the login, and its files can be read from the chat", async () => {
  assert.match(await (await fetch(server.url)).text(), /id="login"/);
  assert.equal((await fetch(`${server.url}/garden.json`)).status, 401);
  assert.equal((await fetch(`${server.url}/clients.json`)).status, 401);
  assert.equal((await post(`${server.url}/seen`, "{}")).status, 401);
  const page = await fetch(server.url, { headers: { cookie, "accept-language": "es-MX" } });
  const html = await page.text();
  assert.match(html, /<html lang="es">[^]*data-place="web"/);
  assert.ok(!html.includes("{{"));
  assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);
  for (const [, path] of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    const file = await fetch(server.url + path);
    assert.equal(file.status, 200, path);
    assert.equal(file.headers.get("access-control-allow-origin"), "*", path);
  }
  for (const path of ["/scene.js", "/pixels.js", "/gnomes.js", "/clients.js", "/words.js", "/app-sdk.js", "/fonts/nunito.woff2", "/icon-512.png"]) assert.equal((await fetch(server.url + path)).status, 200, path);
});

test("shows the pots, the plants and the money", async () => {
  await crm.client.callTool({ name: "summary", arguments: { what: "businesses" } });
  await add("Lead", "lead");
  await add("Quote", "negotiation");
  await add("Care", "won", { amount: 3000, frequency: "monthly", starts_on: today });
  await add("Table", "won", { amount: 900, frequency: "once", starts_on: addDays(today, -9) });
  const state = await garden();
  const look = (name) => {
    const { place, look, late } = state.projects.find((project) => project.name === name);
    return [place, look.kind, look.season, look.step, late[0]?.days].join(" ");
  };
  assert.equal(look("Lead"), "pot bush green 1 ");
  assert.equal(look("Quote"), "pot bush green 4 ");
  assert.equal(look("Care"), "bed tree green 0 ");
  assert.equal(look("Table"), "bed bush winter 0 9");
  const later = await add("Later", "won", { amount: 3000, frequency: "monthly", starts_on: addMonths(today, 3) });
  const plant = (await garden()).projects.find((project) => project.id === later.id);
  assert.deepEqual([plant.has_charges, plant.next_charge, plant.fixed], [true, addMonths(today, 3), 0]);
  assert.deepEqual([state.businesses[0].fixed, state.businesses[0].potential], [3000, 1000]);
  assert.equal(state.today, today);
});

test("the first visit tells nothing, and the next one only what is new", async () => {
  assert.deepEqual(await kinds(), []);
  const { at } = await garden();
  assert.equal((await see(at)).status, 204);
  assert.deepEqual(await kinds(), []);
  const chair = await add("Chair", "lead");
  assert.deepEqual(await kinds(), ["contacts ", "new Chair"]);
  await crm("save_stage", { id: chair.stage, status: "won" });
  await crm("record_payment", { project: chair.id, amount: 100 });
  const wrong = await crm("record_payment", { project: chair.id, amount: 50 });
  await crm("record_payment", { void: wrong.payment.id, reason: "x" });
  assert.deepEqual(await kinds(), ["contacts ", "won Chair", "payment Chair"]);
  assert.equal((await garden()).away.events[2].amount, 100);
  // Neither the future nor the past can be marked as seen.
  for (const bad of ["2999-01-01T00:00:00.000Z", "2020-01-01T00:00:00.000Z", "soon", null]) await see(bad);
  assert.equal((await kinds()).length, 3);
  await see((await garden()).at);
  assert.deepEqual(await kinds(), []);
});

test("time alone brings the autumn, the winter and what is late", async () => {
  await add("Ending", "won", { amount: 5, frequency: "monthly", starts_on: addDays(addMonths(today, 1), -1), times: 1 });
  await add("Over", "won", { amount: 5, frequency: "once", starts_on: addDays(today, -1) });
  const over = (await garden()).projects.find((project) => project.name === "Over");
  await crm("record_payment", { project: over.id, amount: 5 });
  const lead = (await garden()).projects.find((project) => project.name === "Lead");
  await crm("annotate", { kind: "todo", project: lead.id, text: "Call", due_on: addDays(today, -1) });
  // They were created today, so make them older than the last visit.
  server.sql("UPDATE projects SET created_at = '2026-01-01T00:00:00Z'; UPDATE clients SET created_at = '2026-01-01T00:00:00Z'; UPDATE log SET at = '2026-01-01T00:00:00Z'; UPDATE payments SET created_at = '2026-01-01T00:00:00Z'");
  lastVisit(3);
  assert.deepEqual(await kinds(), ["late Lead", "autumn Ending", "winter Over"]);
});

test("tells which plants grew since the last visit", async () => {
  const seed = await add("Seed", "lead");
  const tree = await add("Sapling", "won", { amount: 100, frequency: "monthly", starts_on: today });
  const { at } = await garden();
  await see(at, { [seed.id]: "pot 1", [tree.id]: "bed 1", bad: "bed 99", [`${tree.id} `]: ["bed 1"] });
  assert.deepEqual(await kinds(), []);
  await crm("save_stage", { id: seed.stage, status: "proposal" });
  await crm("save_charge", { stage: tree.stage, amount: 90000, frequency: "monthly", starts_on: today });
  const { away } = await garden();
  assert.deepEqual(away.events.map(({ kind, name, from }) => [kind, name, from]).sort(), [["grew", "Sapling", 1], ["grew", "Seed", 1]]);
  // The page may send anything, and it is only about what it saw.
  await see((await garden()).at, "nonsense");
  assert.deepEqual(await kinds(), []);
});

test("someone who doesn't see a business doesn't see its plants, or what happened to them", async () => {
  const hidden = await add("Zafiro", "won", { amount: 7777, frequency: "monthly", starts_on: addDays(today, -40) }, "Secret");
  await crm("record_payment", { project: hidden.id, amount: 7777 });
  lastVisit(1);
  assert.ok(JSON.stringify(await garden()).includes("Zafiro"));
  const ana = await garden(anaCookie);
  assert.ok(ana.projects.length > 3);
  assert.deepEqual(ana.businesses.map((business) => business.name), ["Carpentry"]);
  for (const word of ["Zafiro", "7777", "Secret", hidden.id]) assert.ok(!JSON.stringify(ana).includes(word), word);
  await crm("remove_user", { user: "ana" });
  assert.equal((await fetch(`${server.url}/garden.json`, { headers: { cookie: anaCookie } })).status, 401);
});

test("the machine has all the clients, and each one opens", async () => {
  const list = async (query = "", who = cookie) => fetch(`${server.url}/clients.json${query}`, { headers: { cookie: who } });
  const evil = `<img src=x onerror=alert(1)> "Ñandú"`;
  const { client } = await crm("save_record", { client: { name: evil, company: "Pérez, S.A.", phone: "+52 (833) 555-0101", email: "n@example.com", source: "Instagram" } });
  await crm("annotate", { kind: "note", client: client.id, text: "Prefers mornings" });
  const rows = await (await list()).json();
  const state = await garden();
  assert.equal(rows.length, state.clients);
  assert.deepEqual(rows.find((row) => row[0] === client.id).slice(1, 5), [evil, "Pérez, S.A.", "+52 (833) 555-0101", "n@example.com"]);
  // It is the same inside the chat.
  assert.deepEqual(await crm("garden_clients"), rows);
  // What was lost leaves the garden, and its client is still in the list.
  const lost = await add("Pergola", "lead");
  await crm("save_stage", { id: lost.stage, status: "lost", reason: "Too expensive" });
  const after = await garden();
  assert.ok(!after.projects.some((project) => project.id === lost.id));
  const clients = readClients(await (await list()).json(), after);
  const names = (show) => findClients(clients, "", show, "es").map(({ name }) => name);
  assert.deepEqual(names("lost"), ["Client of Pergola"]);
  assert.ok(names("none").includes(evil) && names("bed").includes("Client of Care") && names("pot").includes("Client of Quote"));
  assert.deepEqual(findClients(clients, "perez NANDU", "unplanted", "es").map(({ id }) => id), [client.id]);
  const one = await (await list(`?id=${client.id}`)).json();
  assert.deepEqual([one.client.source, one.notes[0].text, one.projects], ["Instagram", "Prefers mornings", []]);
  assert.deepEqual(await crm("garden_clients", { id: client.id }), one);
  for (const id of ["cli_0000000000", state.projects[0].id, "x'"]) assert.equal((await list(`?id=${encodeURIComponent(id)}`)).status, 404);
  await crm("archive", { ids: [client.id], confirmed: true });
  assert.ok(!(await (await list()).json()).some((row) => row[0] === client.id));
  assert.equal((await garden()).clients, rows.length);
});

test("several new contacts are told at once", async () => {
  await see((await garden()).at);
  for (const name of ["Ana", "Beto", "Carla", "Dora"]) await crm("save_record", { client: { name } });
  const [event, ...rest] = (await garden()).away.events;
  assert.deepEqual([event.kind, event.clients, event.count, rest], ["contacts", ["Ana", "Beto", "Carla"], 4, []]);
  assert.match(wordsIn("es").events.contacts("Ana, Beto, Carla", 4), /^4 contactos nuevos: Ana, Beto, Carla y 1 más/);
});

test("a very long list of clients still fits", async () => {
  const { count } = server.sql(`INSERT INTO clients (id, name, company, phone, email, search, created_at, updated_at)
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10050)
    SELECT 'cli_many' || i, 'Client number ' || i, 'A company', '833 000 ' || i, 'client' || i || '@example.com', 'x', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z' FROM n;
    SELECT COUNT(*) AS count FROM clients WHERE archived_at IS NULL`)[0];
  const rows = await (await fetch(`${server.url}/clients.json`, { headers: { cookie } })).json();
  assert.equal(rows.length, 10000);
  assert.equal(new Set(rows.map(([id]) => id)).size, 10000);
  assert.equal((await garden()).clients, count);
  const start = performance.now();
  const clients = readClients(rows, { projects: [], lost_clients: [] });
  assert.equal(findClients(clients, "number 1234", "all", "en").at(0).name, "Client number 1234");
  assert.ok(performance.now() - start < 1500);
  server.sql("DELETE FROM clients WHERE id LIKE 'cli_many%'");
});

test("opens inside the chat", async () => {
  const { tools } = await crm.client.listTools();
  const view = tools.find((tool) => tool.name === "view_garden");
  assert.deepEqual(tools.find((tool) => tool.name === "garden_data")._meta.ui.visibility, ["app"]);
  const { contents: [page] } = await crm.client.readResource({ uri: view._meta.ui.resourceUri });
  assert.match(page.mimeType, /mcp-app/);
  assert.ok(page.text.includes(`src="${server.url}/garden.js"`) && page.text.includes('data-place="chat"') && !page.text.includes("{{"));
  assert.deepEqual(page._meta.ui.csp.resourceDomains, [server.url]);
  const shown = await crm.client.callTool({ name: "view_garden", arguments: { business: "Carpentry" } });
  assert.match(shown.content[0].text, /\d+ plants, \d+ pots/);
  assert.equal(shown.structuredContent.business, (await garden()).businesses[0].id);
  assert.ok((await crm("garden_data")).projects.length > 5);
});

test("draws any plant, the same way every time, and quickly", () => {
  const beds = [];
  for (const kind of ["tree", "bush"]) for (const season of ["green", "autumn", "winter", "dry"]) for (const size of [1, 2, 3, 4]) for (const late of [false, true]) beds.push({ id: `${kind}${season}${size}${late}`, look: { kind, season, size, late } });
  const start = performance.now();
  const picture = drawGarden({ beds, pots: 30, finished: 9 });
  assert.ok(performance.now() - start < 3000);
  assert.equal(picture.places.length, beds.length);
  // Every plant can be seen, so it can be tapped.
  const owners = new Set(picture.owner);
  for (const place of picture.places) assert.ok(owners.has(place.owner), place.id);
  assert.deepEqual(drawGarden({ beds, pots: 30, finished: 9 }).pixels, picture.pixels);
  for (const count of [0, 1, 4, 5, 8, 9]) assert.ok(drawGarden({ beds: beds.slice(0, count) }).free.length > 0);
  for (const count of [0, 1, 12, 13, 60]) assert.equal(drawGreenhouse(beds.slice(0, count).map(({ id }, i) => ({ id, look: { step: 1 + (i % 4), late: i % 3 === 0 } }))).places.length, count);
});

test("both languages say the same things", () => {
  const shape = (value) => (typeof value === "function" ? value.length : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)])) : typeof value);
  assert.deepEqual(shape(wordsIn("es-MX")), shape(wordsIn("en")));
  assert.equal(wordsIn("fr").garden, "My garden");
});

// ---------- The seed machine ----------

test("finds clients by any of their data, and the forgotten ones first", () => {
  const projects = [
    { place: "bed", look: { season: "green" }, client_ids: ["a"] },
    { place: "pot", look: { season: "green" }, client_ids: ["a", "b"] },
    { place: "finished", look: { season: "winter" }, client_ids: ["c"] },
    { place: "bed", look: { season: "dry" }, client_ids: ["d"] },
  ];
  const clients = readClients([
    ["a", "Álvaro", null, null, null, "2026-01-01"],
    ["b", "Beto", "Luna", "833 111 2233", "b@x.mx", "2026-01-02"],
    ["c", "carla", null, null, null, "2026-03-01"],
    ["d", "Dora", null, null, null, "2026-02-01"],
    ["e", "Eva", null, null, null, "2026-02-01"],
  ], { projects, lost_clients: ["b"] });
  assert.deepEqual(clients.map(({ stands }) => stands.join(" ")), ["pot bed", "pot lost", "finished", "lost", "none"]);
  const find = (text, show = "all") => findClients(clients, text, show, "es").map(({ id }) => id).join("");
  assert.deepEqual(["pot", "bed", "finished", "lost", "none"].map((show) => find("", show)), ["ab", "a", "c", "bd", "e"]);
  assert.deepEqual([find(""), find("", "unplanted"), find("alvaro"), find("LUNA be"), find("8331112233"), find("111-22"), find("b@x"), find("zz")], ["abcde", "dec", "a", "b", "b", "b", "b", ""]);
});

test("a WhatsApp link needs to know the country", () => {
  assert.equal(whatsappNumber("833 111 2233", "America/Monterrey"), "528331112233");
  assert.equal(whatsappNumber("+34 600 111 222", "America/Monterrey"), "34600111222");
  assert.equal(whatsappNumber("0034 600 111 222", "America/Monterrey"), "34600111222");
  for (const [phone, zone] of [["111 2233", "America/Monterrey"], ["833 111 2233", "Asia/Tokyo"], ["833 111 2233", undefined], ["ask his wife", "America/Monterrey"], [null, "America/Monterrey"]]) assert.equal(whatsappNumber(phone, zone), null);
});

test("the machine is in the garden and in the greenhouse, and it can be tapped", () => {
  for (const draw of [(machine) => drawGarden({ beds: [], machine }), (machine) => drawGreenhouse([], machine)]) {
    const full = draw({ seeds: 12 });
    assert.ok(full.owner.filter((owner) => owner === MACHINE).length > 500);
    for (const other of [{ seeds: 0 }, { seeds: 3 }, { seeds: 12, open: true }]) assert.notDeepEqual(draw(other).pixels, full.pixels);
    assert.deepEqual(draw({ seeds: 400 }).pixels, full.pixels);
  }
});

// ---------- The gnomes ----------

const look = (season, more = {}) => ({ kind: "tree", size: 3, season, late: false, step: 0, ...more });
const BEDS = [
  { id: "green", place: "bed", look: look("green"), next_charge: "2026-05-04" },
  { id: "late", place: "bed", look: look("green", { late: true }), next_charge: "2026-05-04" },
  { id: "autumn", place: "bed", look: look("autumn"), next_charge: "2026-05-20" },
  { id: "winter", place: "bed", look: look("winter"), next_charge: null },
  { id: "dry", place: "bed", look: look("dry"), next_charge: null },
];
const POTS = [{ id: "pot", place: "pot", look: { kind: "bush", size: 1, season: "green", late: false, step: 4 }, next_charge: null }];

function crewIn(scene, projects, count = 4) {
  return gnomes({ count, places: scene.places, chores: choresOf(projects, "2026-05-01"), land: scene.land, next: random("test") });
}

// Runs a gnome until it has shown what happened, and says how the plant looked along the way.
function tell({ clients = [], ...event }, projects = BEDS, draw = () => drawGarden({ beds: projects, pots: 1, finished: 2 })) {
  const band = crewIn(draw(), projects, 1);
  const seen = [];
  const before = band.crew[0].task;
  const machine = ({ open, full }) => seen.push(`${open ? "open" : "shut"} ${full}`);
  band.tell({ clients, ...event }, projects.find((project) => project.id === event.project)?.look, { show: (now) => seen.push(now), harvest: () => seen.push("harvest"), machine });
  const { task } = band.crew[0];
  assert.notEqual(task, before);
  const held = new Set();
  let frames = 0;
  while (band.crew[0].task === task && frames++ < 1000) {
    band.step();
    held.add(band.crew[0].hold);
  }
  assert.ok(frames < 250, `${event.kind} took ${frames} frames`);
  return { seen, held };
}

test("each plant gets the care it needs", () => {
  assert.deepEqual(choresOf(BEDS, "2026-05-01"), [
    { id: "green", what: "water", soon: true },
    { id: "late", what: "worry", soon: true },
    { id: "autumn", what: "rake", soon: false },
    { id: "winter", what: "shovel", soon: false },
  ]);
});

test("the gnomes stay in the garden, and never two at the same plant", () => {
  for (const [scene, projects] of [
    [drawGarden({ beds: BEDS, pots: 1, finished: 2 }), BEDS],
    [drawGarden({ beds: [] }), []],
    [drawGreenhouse(POTS), POTS],
    [drawGreenhouse([]), []],
  ]) {
    const band = crewIn(scene, projects);
    const held = new Set();
    for (let i = 0; i < 6000; i++) {
      band.step();
      const plants = band.crew.map((gnome) => gnome.plant).filter(Boolean);
      assert.equal(new Set(plants).size, plants.length);
      for (const gnome of band.crew) {
        const [x, y] = scene.at(gnome.x, gnome.y, gnome.z);
        assert.ok(x > 0 && y > 0 && x < scene.width && y < scene.height && scene.depth[Math.round(y) * scene.width + Math.round(x)] > -Infinity, `${x} ${y}`);
        held.add(gnome.hold);
      }
    }
    if (projects === BEDS) for (const tool of ["can", "rake", "shovel"]) assert.ok(held.has(tool), tool);
    let dots = 0;
    band.paint({ fillRect: () => dots++ }, scene);
    band.settle();
    band.paint({ fillRect: () => dots++ }, scene);
    assert.ok(dots > 200);
  }
});

test("they act out what happened while you were away", () => {
  const green = BEDS[0];
  assert.equal(lookBefore({ kind: "won" }, green), null);
  assert.equal(lookBefore({ kind: "grew", from: 1 }, green).size, 1);
  assert.equal(lookBefore({ kind: "grew", from: 2 }, POTS[0]).step, 2);
  assert.equal(lookBefore({ kind: "late" }, BEDS[1]).late, false);
  assert.equal(lookBefore({ kind: "cancelled" }, BEDS[4]).season, "green");
  // A bed or a pot with nothing planted yet can be drawn
  assert.equal(drawGarden({ beds: [{ id: "a", look: null }] }).places.length, 1);
  assert.equal(drawGreenhouse([{ id: "a", look: null }]).places.length, 1);

  // It is planted small, watered, and only then it grows.
  const won = tell({ kind: "won", project: "green" });
  assert.deepEqual(won.seen.map(({ size }) => size), [1, 3]);
  assert.ok(won.held.has("pot") && won.held.has("can"));
  assert.deepEqual(tell({ kind: "new", project: "pot" }, POTS, () => drawGreenhouse(POTS)).seen.map(({ step }) => step), [1, 4]);
  const grew = tell({ kind: "grew", project: "green", from: 1 });
  assert.deepEqual([grew.seen, grew.held.has("can")], [[green.look], true]);
  assert.deepEqual(tell({ kind: "finished", project: "gone" }).seen, ["harvest"]);
  assert.ok(tell({ kind: "payment", project: "green" }).held.has("coin"));
  assert.ok(tell({ kind: "autumn", project: "autumn" }).held.has("rake"));
  assert.ok(tell({ kind: "winter", project: "winter" }).held.has("shovel"));
  assert.ok(tell({ kind: "cancelled", project: "dry" }).held.has("axe"));
  assert.deepEqual(tell({ kind: "late", project: "late" }).seen, [BEDS[1].look]);
  // A new contact refills the machine, and when it becomes a lead its seed is bought there.
  const refill = tell({ kind: "contacts", project: null, count: 2 });
  assert.deepEqual(refill.seen, ["open 0", "open 0.5", "open 1", "shut 1"]);
  assert.ok(refill.held.has("sack"));
  const bought = tell({ kind: "new", project: "pot", clients: ["Laura"] }, POTS, () => drawGreenhouse(POTS));
  assert.deepEqual(bought.seen.map((now) => now.step ?? now), ["shut 1", 1, 4]);
  for (const thing of ["coin", "seeds", "can"]) assert.ok(bought.held.has(thing), thing);
  assert.ok(tell({ kind: "lost", project: "nowhere" }, POTS, () => drawGreenhouse(POTS)).held.has("pot"));
});
