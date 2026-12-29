import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ADMIN, authorizeUrl, connectAs, exchange, filled, form, getCode, getTokens, post, refresh, register, startServer, webLogin } from "./server.js";

const ANA = { username: "ana.lopez", password: "ana-has-a-long-password" };
let server, admin;

before(async () => (server = await startServer(8793)));
after(() => server?.close());

function ping(token) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "summary", arguments: { what: "businesses" } } });
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (token) headers.authorization = `Bearer ${token}`;
  return post(`${server.url}/mcp`, body, headers);
}

test("tells clients where to log in", async () => {
  const response = await ping();
  assert.equal(response.status, 401);
  const metadata = response.headers.get("www-authenticate").match(/resource_metadata="([^"]+)"/)[1];
  assert.equal((await (await fetch(metadata)).json()).resource, `${server.url}/mcp`);
  const provider = await (await fetch(`${server.url}/.well-known/oauth-authorization-server`)).json();
  assert.equal(provider.client_id_metadata_document_supported, true);
  assert.deepEqual(provider.code_challenge_methods_supported, ["S256"]);
});

test("shows who is asking, without running what they send, in the language of the browser", async () => {
  const response = await fetch(await authorizeUrl(server, "x"));
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /client\.example/);
  assert.ok(!html.includes("<b>app"));
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.ok(html.match(/<h1>(.*)<\/h1>/)[1].length < 120);
  assert.match(html, /I have an invitation/);
  assert.match(await (await fetch(server.url, { headers: { "accept-language": "es-MX,es;q=0.9,en;q=0.5" } })).text(), /Tengo una invitación/);
});

test("never sends the password: its inputs have no name", async () => {
  const html = await (await fetch(server.url)).text();
  const inputs = html.match(/<input[^>]*type="password"[^>]*>/g);
  assert.equal(inputs.length, 2);
  for (const input of inputs) assert.ok(!input.includes("name="));
  const sent = String(await filled(server, ADMIN));
  assert.ok(!sent.includes(ADMIN.password));
});

test("the owner logs in with an app, in any case", async () => {
  const login = await getCode(server, { ...ADMIN, username: " KAZE " });
  const tokens = await (await exchange(server, login)).json();
  assert.equal(tokens.expires_in, 3600);
  assert.equal((await ping(tokens.access_token)).status, 200);

  const renewed = await (await refresh(server, tokens.refresh_token)).json();
  assert.equal((await ping(renewed.access_token)).status, 200);

  // A code works once. Using it again ends the session it opened.
  assert.equal((await exchange(server, login)).status, 400);
  assert.equal((await ping(renewed.access_token)).status, 401);
});

test("refuses what does not match", async () => {
  const go = async (changes) => fetch(await authorizeUrl(server, "x", changes), { redirect: "manual" });
  assert.equal((await go({ redirect_uri: "https://evil.example/callback" })).status, 400);
  assert.equal((await go({ client_id: "nobody" })).status, 400);
  assert.match((await go({ code_challenge: undefined })).headers.get("location"), /^https:\/\/client\.example\/callback\?error=/);
  assert.equal((await exchange(server, { ...(await getCode(server, ADMIN)), verifier: "wrong".repeat(10) })).status, 400);
  assert.equal((await register(server, ["http://evil.example/callback"])).status, 400);
  assert.equal((await register(server, ["javascript:alert(1)"])).status, 400);
  assert.equal((await ping("owner:made:up")).status, 401);
});

test("the owner logs in on the web, and out", async () => {
  const { response, cookie } = await webLogin(server, ADMIN);
  assert.equal(response.status, 303);
  assert.match(response.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
  const inside = () => fetch(server.url, { headers: { cookie } }).then((page) => page.text());
  assert.ok(!(await inside()).includes('id="login"'));
  await post(`${server.url}/logout`, "", { cookie });
  assert.ok((await inside()).includes('id="login"'));
});

test("invites someone to one business, once", async () => {
  admin = await connectAs(server, ADMIN);
  await admin("save_business", { name: "Carpintería", currency: "MXN", timezone: "America/Monterrey", folder_url: "https://drive.example/folder" });
  await admin("save_business", { name: "Solar", currency: "USD", timezone: "America/Tijuana" });
  await assert.rejects(admin("invite", { name: "Ana" }), /Which businesses/);
  const invitation = await admin("invite", { name: "Ana", businesses: ["carpinteria"] });
  assert.match(invitation.code, /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/);
  assert.equal(invitation.folders[0].folder_url, "https://drive.example/folder");
  assert.equal((await admin("summary", { what: "businesses" })).pending_invitations.length, 1);

  // What is stored doesn't let anyone in.
  const [stored] = server.sql("SELECT code_hash FROM invitations");
  assert.ok(!stored.code_hash.includes(invitation.code.replaceAll("-", "")));

  const join = async (changes) => post(server.url, await filled(server, { ...ANA, code: invitation.code, ...changes }));
  assert.equal((await join({ code: "aaaa-bbbb-cccc" })).status, 400);
  assert.match(await (await join({ username: "a" })).text(), /2 to 40/);
  assert.match(await (await join({ username: "kaze" })).text(), /already has that username/);
  // Typed in another way, it is the same code.
  assert.equal((await join({ code: invitation.code.replaceAll("-", " ").toUpperCase() })).status, 303);
  assert.equal((await join({ username: "other" })).status, 400);

  const ana = await connectAs(server, ANA);
  const seen = await ana("summary", { what: "businesses" });
  assert.deepEqual(seen.businesses.map((business) => business.name), ["Carpintería"]);
  assert.equal(seen.people, undefined);
  assert.equal(seen.pending_invitations, undefined);
});

test("two people can't use the same code at the same time", async () => {
  const { code } = await admin("invite", { name: "Race", businesses: ["Solar"] });
  const both = await Promise.all(["race.one", "race.two"].map(async (username) => post(server.url, await filled(server, { username, password: "a-long-enough-one", code }))));
  assert.deepEqual(both.map((response) => response.status).sort(), [303, 400]);
  const { people } = await admin("summary", { what: "businesses" });
  await admin("remove_user", { user: people.find((person) => person.name === "Race").username });
});

test("only stores a hash that can't be used to log in", async () => {
  const [{ password_hash }] = server.sql("SELECT password_hash FROM users WHERE username = 'ana.lopez'");
  const fields = await filled(server, ANA);
  assert.notEqual(password_hash, fields.get("key"));
  const { check } = Object.fromEntries(fields);
  assert.equal((await post(server.url, form({ username: ANA.username, key: password_hash, check }))).status, 401);
  assert.equal(server.sql("SELECT password_hash FROM users WHERE is_owner = 1")[0].password_hash, null);
});

test("answers the same whether the username exists or not", async () => {
  const answer = async (username) => {
    const response = await post(server.url, await filled(server, { username, password: "not-the-password" }));
    return [response.status, (await response.text()).replaceAll(username, "")];
  };
  assert.deepEqual(await answer("nobody"), await answer("ana.lopez"));
  assert.deepEqual(await answer("nobody"), await answer("kaze"));
  await server.sql("DELETE FROM attempts WHERE who != 'registrations'");
});

test("only those who see everything invite, remove and create businesses", async () => {
  const ana = await connectAs(server, ANA);
  await assert.rejects(ana("invite", { name: "Eva", businesses: ["Carpintería"] }), /sees everything/);
  await assert.rejects(ana("remove_user", { user: "kaze" }), /sees everything/);
  await assert.rejects(ana("save_business", { name: "Mine", currency: "MXN", timezone: "America/Monterrey" }), /sees everything/);
  await assert.rejects(admin("remove_user", { user: "kaze" }), /owner can't be removed/);
});

test("gives a business to someone who has an account, with no code", async () => {
  const ana = await connectAs(server, ANA);
  const added = await admin("invite", { name: "ana", businesses: ["Solar", "SOLAR"] });
  assert.equal(added.code, undefined);
  // It works in the session that was already open.
  assert.equal((await ana("summary", { what: "businesses" })).businesses.length, 2);
  // Naming a business twice isn't losing two of them.
  const taken = await admin("remove_user", { user: "Ana", businesses: ["Solar", "solar"] });
  assert.equal(taken.removed_from, "Solar");
  assert.equal((await ana("summary", { what: "businesses" })).businesses.length, 1);
});

test("a new password needs a code, and logs the old one out", async () => {
  const old = await getTokens(server, ANA);
  const { cookie } = await webLogin(server, ANA);
  const { code } = await admin("invite", { name: "ana.lopez", new_password: true });
  const changed = { ...ANA, password: "another-long-password" };
  const wrong = await post(server.url, await filled(server, { ...changed, username: "someone", code }));
  assert.match(await wrong.text(), /for the account of ana\.lopez/);
  assert.equal((await post(server.url, await filled(server, { ...changed, code }))).status, 303);
  assert.equal((await ping(old.access_token)).status, 401);
  assert.equal((await refresh(server, old.refresh_token)).status, 400);
  assert.match(await (await fetch(server.url, { headers: { cookie } })).text(), /id="login"/);
  assert.equal((await webLogin(server, ANA)).response.status, 401);
  ANA.password = changed.password;
  assert.equal((await webLogin(server, ANA)).response.status, 303);
  await assert.rejects(admin("invite", { name: "kaze", new_password: true }), /in Cloudflare/);
});

test("removing someone closes their sessions right away, and their username is free again", async () => {
  const tokens = await getTokens(server, ANA);
  const { cookie } = await webLogin(server, ANA);
  const removed = await admin("remove_user", { user: "Ana", businesses: ["Carpintería"] });
  assert.equal(removed.removed_from, "the whole CRM");
  assert.equal(removed.folders.length, 1);
  assert.equal((await ping(tokens.access_token)).status, 401);
  assert.equal((await refresh(server, tokens.refresh_token)).status, 400);
  assert.match(await (await fetch(server.url, { headers: { cookie } })).text(), /id="login"/);
  assert.equal((await webLogin(server, ANA)).response.status, 401);

  const { code } = await admin("invite", { name: "Ana", sees_all: true });
  assert.equal((await post(server.url, await filled(server, { ...ANA, code }))).status, 303);
  const ana = await connectAs(server, ANA);
  await admin("save_business", { name: "Later", currency: "MXN", timezone: "America/Monterrey" });
  assert.equal((await ana("summary", { what: "businesses" })).businesses.length, 3);
});

test("codes expire, and can be cancelled", async () => {
  const late = await admin("invite", { name: "Late", businesses: ["Solar"] });
  server.sql("UPDATE invitations SET expires_at = '2020-01-01T00:00:00.000Z' WHERE name = 'Late'");
  assert.equal((await post(server.url, await filled(server, { username: "late", password: "a-long-enough-one", code: late.code }))).status, 400);
  const gone = await admin("invite", { name: "Gone", businesses: ["Solar"] });
  const [pending] = (await admin("summary", { what: "businesses" })).pending_invitations;
  assert.equal((await admin("remove_user", { user: pending.id })).cancelled_invitation, "Gone");
  assert.equal((await post(server.url, await filled(server, { username: "gone", password: "a-long-enough-one", code: gone.code }))).status, 400);
});

test("two people with the same name can be told apart by their username", async () => {
  for (const username of ["luz", "luz2"]) {
    const { code } = await admin("invite", { name: "Luz", businesses: ["Solar"], new_person: true });
    assert.equal((await post(server.url, await filled(server, { username, password: "a-long-enough-one", code }))).status, 303);
  }
  await assert.rejects(admin("remove_user", { user: "Lúz" }), /Use the username: luz, luz2/);
  assert.ok((await admin("invite", { name: "luz", new_password: true })).code);
  assert.equal((await admin("remove_user", { user: "luz" })).name, "Luz");
  assert.equal((await admin("remove_user", { user: "luz2" })).name, "Luz");
});

test("limits what strangers can store", async () => {
  assert.equal((await register(server, undefined, "x".repeat(5000))).status, 429);
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await register(server)).status);
  assert.equal(statuses.at(-1), 429);
});

test("changing the owner's password in Cloudflare logs the owner out, and nobody else", async () => {
  const [owner, ana] = [await getTokens(server, ADMIN), await getTokens(server, ANA)];
  await server.restart("another-long-password-here");
  assert.equal((await ping(owner.access_token)).status, 401);
  assert.equal((await ping(ana.access_token)).status, 200);
  assert.equal((await webLogin(server, ADMIN)).response.status, 401);
  assert.equal((await webLogin(server, { ...ADMIN, password: "another-long-password-here" })).response.status, 303);
});

test("refuses to work with a short password", async () => {
  await server.restart("short");
  assert.equal((await fetch(server.url)).status, 503);
  assert.equal((await fetch(await authorizeUrl(server, "x"))).status, 503);
  await server.restart();
});

test("an address waits after ten wrong logins, even if it gets in between them", async () => {
  server.sql("DELETE FROM attempts");
  const wrong = await filled(server, { ...ADMIN, password: "wrong-password-here" });
  const guess = (body = wrong) => post(server.url, body).then((response) => response.status);
  for (let i = 0; i < 6; i++) assert.equal(await guess(), 401);
  assert.equal(await guess(await filled(server, ANA)), 303);
  const statuses = await Promise.all(Array.from({ length: 6 }, () => guess()));
  assert.equal(statuses.filter((status) => status === 401).length, 4);
  assert.equal(await guess(await filled(server, ADMIN)), 429);
  assert.equal((await post(await authorizeUrl(server, "x"), await filled(server, ADMIN))).status, 429);
  // Codes of invitations count too.
  assert.equal(await guess(form({ username: "x", key: "0".repeat(64), code: "aaaa-bbbb-cccc" })), 429);
});
