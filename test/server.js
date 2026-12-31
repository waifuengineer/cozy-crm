// Starts a real local Worker with an empty database, and logs in the way a browser and an app do.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { protect } from "../public/login.js";

export const ADMIN = { username: "Kaze", password: "correct-horse-battery" };
const REDIRECT = "https://client.example/callback";
const env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" };

export async function startServer(port) {
  const url = `http://localhost:${port}`;
  const state = mkdtempSync(join(tmpdir(), "cozy-"));
  const migrated = spawnSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--local", "--persist-to", state], { env });
  if (migrated.status !== 0) throw new Error(String(migrated.stderr) + migrated.stdout);

  let worker;
  async function start(username, password) {
    worker = spawn(
      "npx",
      ["wrangler", "dev", "--port", port, "--inspector-port", port + 1000, "--persist-to", state, "--var", `ADMIN_USER:${username}`, `ADMIN_PASSWORD:${password}`],
      { env, detached: true, stdio: process.env.DEBUG ? "inherit" : "ignore" },
    );
    for (let i = 0; i < 80; i++) {
      try {
        await fetch(url);
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    throw new Error("The local Worker did not start");
  }
  async function stop() {
    const closed = new Promise((resolve) => worker.once("exit", resolve));
    process.kill(-worker.pid);
    await closed;
  }

  await start(ADMIN.username, ADMIN.password);
  const server = {
    url,
    // Same data, another password for the owner.
    async restart(password = ADMIN.password) {
      await stop();
      await start(ADMIN.username, password);
    },
    async close() {
      await stop();
      rmSync(state, { recursive: true, force: true });
    },
    // Runs SQL on the local database, for what can't be done from outside, like going back in time.
    sql(command) {
      const run = spawnSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--persist-to", state, "--json", "--command", command], { env });
      if (run.status !== 0) throw new Error(String(run.stderr) + run.stdout);
      return JSON.parse(run.stdout).at(-1).results;
    },
  };
  return server;
}

export const post = (url, body, headers = {}) => fetch(url, { method: "POST", body, headers, redirect: "manual" });
export const form = (fields) => new URLSearchParams(fields);

let salt;
// What the browser sends when someone fills in the form. With a code, it is the invitation form.
export async function filled(server, { username, password, code }) {
  salt = (await (await fetch(server.url)).text()).match(/data-salt="([0-9a-f]+)"/)?.[1] ?? salt;
  const { key, check } = await protect(salt, username, password);
  return form(code ? { username, key, code } : { username, key, check });
}

// ---------- The web page ----------

export async function webLogin(server, person) {
  const response = await post(server.url, await filled(server, person));
  return { response, cookie: response.headers.get("set-cookie")?.split(";")[0] };
}

// ---------- An app that connects ----------

const apps = new Map();

export async function register(server, redirect_uris = [REDIRECT], client_name = `Test <b>app</b>${" padding".repeat(50)}`) {
  const body = JSON.stringify({ client_name, redirect_uris, token_endpoint_auth_method: "none" });
  return post(`${server.url}/register`, body, { "content-type": "application/json" });
}

export async function appId(server) {
  if (!apps.has(server)) apps.set(server, (await (await register(server)).json()).client_id);
  return apps.get(server);
}

export async function authorizeUrl(server, verifier, changes = {}) {
  const params = {
    response_type: "code",
    client_id: await appId(server),
    redirect_uri: REDIRECT,
    state: "abc",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${server.url}/mcp`,
    ...changes,
  };
  for (const key in params) if (params[key] === undefined) delete params[key];
  return `${server.url}/authorize?${form(params)}`;
}

export async function getCode(server, person) {
  const verifier = randomBytes(32).toString("base64url");
  const response = await post(await authorizeUrl(server, verifier), await filled(server, person));
  if (response.status !== 302) throw new Error(`Login failed: ${response.status}`);
  return { code: new URL(response.headers.get("location")).searchParams.get("code"), verifier };
}

export async function exchange(server, { code, verifier }) {
  return post(
    `${server.url}/token`,
    form({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: await appId(server), redirect_uri: REDIRECT }),
  );
}

export async function refresh(server, refresh_token) {
  return post(`${server.url}/token`, form({ grant_type: "refresh_token", refresh_token, client_id: await appId(server) }));
}

export async function getTokens(server, person) {
  return (await exchange(server, await getCode(server, person))).json();
}

// Logs in and returns a function that calls tools as that person.
export async function connectAs(server, person, mode = "auto") {
  const { access_token } = await getTokens(server, person);
  const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode } });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${access_token}` } } }));
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0].text;
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };
  return Object.assign(call, { client });
}
