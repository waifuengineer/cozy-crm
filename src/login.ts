// Passwords, invitations and sessions.
//
// Cloudflare's free plan gives 10 ms of CPU per request, too little to hash a password well.
// So the browser does the slow part (public/login.js) and sends two values, never the password:
//   key:   PBKDF2 of the password, 600,000 rounds. The database keeps the SHA-256 of it, so what
//          is stored can't be used to log in, and guessing from it costs 600,000 rounds per try.
//   check: one SHA-256 of the password. Only the owner's login uses it, because that password is a
//          secret of the Worker and the server can repeat one round, but not 600,000.
import { env } from "cloudflare:workers";
import { AuthorizationError, CimdFetchError, type ConsentDescription } from "@cloudflare/workers-oauth-provider";
import { getAccess, sessionOf, type User } from "./access";
import { wordsFor, type Words } from "./text";
import { DAY, escapeHtml, newId, nowSeconds, plain, randomCode, sha256 } from "./helpers";

const MIN_PASSWORD = 12;
const MAX_ATTEMPTS = 10;
const MAX_REGISTRATIONS = 5;
const WINDOW = 15 * 60; // seconds
const WEB_SESSION = 60 * DAY;
const COOKIE = "cozy_session";

// ---------- Passwords ----------

// "Ana" and "ana" are the same person. public/login.js does the same.
export function cleanUsername(text: string) {
  return text.normalize("NFC").trim().toLowerCase();
}

export const isUsername = (username: string) => /^[\p{L}\p{N}][\p{L}\p{M}\p{N}._-]{1,39}$/u.test(username);

export function hasOwner() {
  return isUsername(cleanUsername(env.ADMIN_USER ?? "")) && (env.ADMIN_PASSWORD ?? "").length >= MIN_PASSWORD;
}

async function getSalt() {
  return (await env.DB.prepare("SELECT value FROM settings WHERE key = 'salt'").first<string>("value"))!;
}

// Both are SHA-256 in hex, so they have the same length and the comparison takes the same time for any guess.
function same(a: string, b: string) {
  const encoder = new TextEncoder();
  const [left, right] = [encoder.encode(a), encoder.encode(b)];
  return left.length === right.length && crypto.subtle.timingSafeEqual(left, right);
}

const isHash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

// It does the same work whether the username exists or not, and never says which part was wrong.
async function findUser(username: string, key: string, check: string) {
  const [salts, users] = await env.DB.batch<any>([
    env.DB.prepare("SELECT value FROM settings WHERE key = 'salt'"),
    env.DB.prepare("SELECT * FROM users WHERE username = ? AND is_owner = 0 AND removed_at IS NULL").bind(username),
  ]);
  const user = users.results[0] as User | undefined;
  const owner = cleanUsername(env.ADMIN_USER);
  const ownerCheck = await sha256(`${salts.results[0].value} ${owner} ${env.ADMIN_PASSWORD.normalize("NFC")}`);
  const isOwner = same(check, ownerCheck) && username === owner;
  const isUser = same(await sha256(key), user?.password_hash ?? "0".repeat(64)) && username !== owner;
  if (isOwner) return getOwner();
  return isUser ? user! : null;
}

// The owner is saved the first time they log in.
async function getOwner() {
  const username = cleanUsername(env.ADMIN_USER);
  const find = env.DB.prepare("SELECT * FROM users WHERE is_owner = 1");
  const owner = await find.first<User>();
  if (owner) return owner;
  await env.DB.prepare(
    `INSERT INTO users (id, username, name, is_owner, sees_all, created_at)
     SELECT ?, ?, ?, 1, 1, ? WHERE NOT EXISTS (SELECT 1 FROM users WHERE is_owner = 1)`,
  )
    .bind(newId("usr"), username, env.ADMIN_USER.trim(), new Date().toISOString())
    .run();
  return (await find.first<User>())!;
}

// ---------- Limits ----------

function address(request: Request) {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!ip.includes(":")) return ip;
  // One home or server usually gets a whole IPv6 /64, so count it as one address.
  const [left, right] = ip.split("::");
  const head = left.split(":");
  if (right !== undefined) while (head.length < 4) head.push("0");
  return head.slice(0, 4).join(":");
}

// Counts the attempt before it is checked, so parallel guesses can't slip through.
async function countAttempt(who: string) {
  const count = await env.DB.prepare(
    `INSERT INTO attempts (who, count, since) VALUES (?1, 1, ?2)
     ON CONFLICT (who) DO UPDATE SET
       count = CASE WHEN since <= ?2 - ${WINDOW} THEN 1 ELSE count + 1 END,
       since = CASE WHEN since <= ?2 - ${WINDOW} THEN ?2 ELSE since END
     RETURNING count`,
  )
    .bind(who, nowSeconds())
    .first<number>("count");
  return count!;
}

// Takes back only the attempt that worked. Forgetting all of them would let someone with an account
// log in every nine guesses and never have to wait.
async function forgiveAttempt(who: string) {
  await env.DB.batch([
    env.DB.prepare("UPDATE attempts SET count = count - 1 WHERE who = ?").bind(who),
    env.DB.prepare("DELETE FROM attempts WHERE since <= ?").bind(nowSeconds() - WINDOW),
  ]);
}

// Every registration is stored, and the free plan allows 1,000 writes a day. The limit is for the whole
// server, so strangers can use up registrations but never the writes that keep people logged in.
export async function canRegister(client: object) {
  if (JSON.stringify(client).length > 5000) return false;
  return (await countAttempt("registrations")) <= MAX_REGISTRATIONS;
}

// ---------- Invitations ----------

const cleanCode = (code: string) => plain(code).replace(/[^a-z0-9]/g, "");

// The code is only shown once. The database keeps its hash.
export async function createInvitation(input: { name: string; seesAll: boolean; businesses: string[]; userId?: string }) {
  const code = randomCode(12);
  const expires = new Date(Date.now() + 7 * DAY * 1000).toISOString();
  const id = newId("inv");
  await env.DB.batch([
    // A new code for a password replaces the one before.
    env.DB.prepare("DELETE FROM invitations WHERE used_at IS NULL AND (expires_at < ? OR user_id = ?)").bind(new Date().toISOString(), input.userId ?? ""),
    env.DB.prepare("INSERT INTO invitations (id, code_hash, name, sees_all, businesses, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
      id, await sha256(code), input.name, input.seesAll ? 1 : 0, JSON.stringify(input.businesses), input.userId ?? null, new Date().toISOString(), expires,
    ),
  ]);
  return { id, code: code.match(/.{4}/g)!.join("-"), expires_at: expires };
}

type Invitation = { id: string; name: string; sees_all: number; businesses: string; user_id: string | null };

// Returns the user, or what went wrong.
async function useInvitation(code: string, username: string, key: string, words: Words): Promise<User | string> {
  const now = new Date().toISOString();
  const invitation = await env.DB.prepare("SELECT * FROM invitations WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?")
    .bind(await sha256(cleanCode(code)), now)
    .first<Invitation>();
  if (!invitation) return words.badCode;

  const passwordHash = await sha256(key);
  const use = env.DB.prepare("UPDATE invitations SET used_at = ? WHERE id = ?").bind(now, invitation.id);
  const isUnused = "EXISTS (SELECT 1 FROM invitations WHERE id = ? AND used_at IS NULL)";

  if (invitation.user_id) {
    const user = await env.DB.prepare("SELECT * FROM users WHERE id = ? AND removed_at IS NULL").bind(invitation.user_id).first<User>();
    if (!user) return words.badCode;
    if (user.username !== username) return `${words.otherUser} ${user.username}.`;
    const [changed] = await env.DB.batch<User>([
      env.DB.prepare(`UPDATE users SET password_hash = ?, session = session + 1 WHERE id = ? AND ${isUnused} RETURNING *`).bind(passwordHash, user.id, invitation.id),
      use,
    ]);
    return changed.results[0] ?? words.badCode;
  }

  if (!isUsername(username)) return words.badUser;
  const taken = await env.DB.prepare("SELECT 1 FROM users WHERE username = ? AND removed_at IS NULL").bind(username).first();
  if (taken || username === cleanUsername(env.ADMIN_USER)) return words.taken;
  const id = newId("usr");
  const [created] = await env.DB.batch<User>([
    env.DB.prepare(
      `INSERT INTO users (id, username, name, password_hash, sees_all, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE ${isUnused} RETURNING *`,
    ).bind(id, username, invitation.name, passwordHash, invitation.sees_all, now, invitation.id),
    env.DB.prepare(
      `INSERT INTO members (user_id, business_id) SELECT u.id, b.id FROM users u, businesses b
       WHERE u.id = ? AND b.archived_at IS NULL AND b.id IN (SELECT value FROM json_each(?))`,
    ).bind(id, invitation.businesses),
    env.DB.prepare("INSERT INTO log (at, user_id, action, admin, detail) SELECT ?, id, 'joined', 1, name || ' created their account' FROM users WHERE id = ?").bind(now, id),
    use,
  ]);
  return created.results[0] ?? words.badCode;
}

// ---------- The form, shared by the web page and the apps that connect ----------

type Failure = { error: string; status: number };

async function readForm(request: Request): Promise<{ user: User } | Failure> {
  const { words } = wordsFor(request);
  const who = address(request);
  if ((await countAttempt(who)) > MAX_ATTEMPTS) return { error: words.tooMany, status: 429 };

  const form = await request.formData().catch(() => null);
  const username = cleanUsername(String(form?.get("username") ?? ""));
  const [key, check, code] = [form?.get("key"), form?.get("check"), form?.get("code")];
  const joining = typeof code === "string";
  if (!isHash(key) || (!joining && !isHash(check))) return { error: words.wrong, status: 400 };

  const user = joining ? await useInvitation(code, username, key, words) : await findUser(username, key, check as string);
  if (!user) return { error: words.wrong, status: 401 };
  if (typeof user === "string") return { error: user, status: 400 };
  await forgiveAttempt(who);
  return { user };
}

export function page(request: Request, title: string, body: string, status = 200) {
  const html = `<!doctype html>
<html lang="${wordsFor(request).lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Cozy CRM</title>
<link rel="icon" href="/icon-192.png">
<link rel="apple-touch-icon" href="/icon-192.png">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="stylesheet" href="/login.css">
</head>
<body><main>${body}</main></body>
</html>`;
  return new Response(html, { status, headers: pageHeaders() });
}

export function pageHeaders() {
  return new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    // No form-action: browsers would also apply it to the redirect back to the app, and block it.
    "content-security-policy":
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  });
}

export function setupPage(request: Request) {
  const { words } = wordsFor(request);
  return page(request, words.setupTitle, `<h1>${words.setupTitle}</h1><p>${words.setup}</p>`, 503);
}

async function loginPage(request: Request, intro: string, failure?: Failure, sent?: FormData) {
  const { words } = wordsFor(request);
  const salt = await getSalt();
  const joining = sent?.has("code") ?? false;
  const username = escapeHtml(String(sent?.get("username") ?? "").slice(0, 40));
  const error = (shown: boolean) => (failure && shown ? `<p class="error" role="alert">${escapeHtml(failure.error)}</p>` : "");
  const userInput = (id: string) =>
    `<input id="${id}" name="username" value="${username}" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="40" required>`;
  return page(
    request,
    words.login,
    `${intro}
     <noscript><p class="error">${words.noScript}</p></noscript>
     <form method="post" id="login" data-salt="${salt}" data-working="${words.working}" ${joining ? "hidden" : ""}>
       <label for="user">${words.user}</label>${userInput("user")}
       <label for="password">${words.password}</label>
       <input id="password" type="password" autocomplete="current-password" required>
       ${error(!joining)}
       <button>${words.enter}</button>
       <button type="button" class="link" data-show="join">${words.haveInvitation}</button>
     </form>
     <form method="post" id="join" data-salt="${salt}" data-working="${words.working}" data-short="${words.short}" ${joining ? "" : "hidden"}>
       <h2>${words.join}</h2>
       <p class="soft">${words.joinHelp}</p>
       <label for="code">${words.code}</label>
       <input id="code" name="code" value="${escapeHtml(String(sent?.get("code") ?? "").slice(0, 40))}" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="40" required>
       <label for="new-user">${words.newUser}</label>${userInput("new-user")}
       <label for="new-password">${words.newPassword}</label>
       <input id="new-password" type="password" autocomplete="new-password" minlength="${MIN_PASSWORD}" required>
       ${error(joining)}
       <button>${words.create}</button>
       <button type="button" class="link" data-show="login">${words.haveAccount}</button>
     </form>
     <script type="module" src="/login.js"></script>`,
    failure?.status,
  );
}

// ---------- The web page: a cookie ----------

export async function webLogin(request: Request) {
  if (!hasOwner()) return setupPage(request);
  const intro = `<h1>Cozy CRM</h1>`;
  if (request.method === "GET") return loginPage(request, intro);
  const sent = request.clone();
  const result = await readForm(request);
  if ("error" in result) return loginPage(request, intro, result, await sent.formData().catch(() => undefined));

  const token = randomCode(40);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM web_sessions WHERE expires_at < ?").bind(nowSeconds()),
    env.DB.prepare("INSERT INTO web_sessions (token_hash, user_id, session, expires_at) VALUES (?, ?, ?, ?)").bind(
      await sha256(token), result.user.id, await sessionOf(result.user), nowSeconds() + WEB_SESSION,
    ),
  ]);
  return redirect("/", cookie(request, token, WEB_SESSION));
}

function redirect(location: string, setCookie: string) {
  return new Response(null, { status: 303, headers: { location, "set-cookie": setCookie, "cache-control": "no-store" } });
}

function cookie(request: Request, value: string, maxAge: number) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function readCookie(request: Request) {
  return request.headers.get("cookie")?.match(new RegExp(`(?:^|; *)${COOKIE}=([a-z0-9]+)`))?.[1];
}

// Coming back renews the session, so the icon on the phone keeps working.
export async function webAccess(request: Request) {
  const token = readCookie(request);
  if (!token || !hasOwner()) return null;
  const hash = await sha256(token);
  const saved = await env.DB.prepare("SELECT user_id, session, expires_at FROM web_sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(hash, nowSeconds())
    .first<{ user_id: string; session: string; expires_at: number }>();
  const access = saved && (await getAccess(saved.user_id, saved.session));
  if (!access) return null;
  let renewed: string | undefined;
  if (saved.expires_at < nowSeconds() + WEB_SESSION / 2) {
    await env.DB.prepare("UPDATE web_sessions SET expires_at = ? WHERE token_hash = ?").bind(nowSeconds() + WEB_SESSION, hash).run();
    renewed = cookie(request, token, WEB_SESSION);
  }
  return { access, renewed };
}

export async function webLogout(request: Request) {
  const token = readCookie(request);
  if (token) await env.DB.prepare("DELETE FROM web_sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  return redirect("/", cookie(request, "", 0));
}

// ---------- The apps that connect: OAuth ----------

function consent(client: ConsentDescription, words: Words) {
  // The app picks its own name, so it can't be long enough to push the rest of the page away.
  const name = escapeHtml(client.clientName.replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, 60));
  const who = client.clientDomain ? `${words.publishedBy} <strong>${escapeHtml(client.clientDomain)}</strong>.` : words.notVerified;
  const where = client.redirectIsLoopback ? words.thisComputer : escapeHtml(client.redirectHost);
  return `<h1>${words.let} “${name}” ${words.useIt}</h1>
    <p>${words.willBe}</p>
    <p class="soft">${who} ${words.goesTo} <strong>${where}</strong>. ${words.onlyIf}</p>`;
}

export async function authorize(request: Request) {
  if (!hasOwner()) return setupPage(request);
  if (request.method !== "GET" && request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const { words } = wordsFor(request);

  try {
    // Both the page and the form get the OAuth request from the address, and both validate it.
    const oauthRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request);
    const intro = consent(await env.OAUTH_PROVIDER.describeConsent(oauthRequest), words);
    if (request.method === "GET") return loginPage(request, intro);

    const sent = request.clone();
    const result = await readForm(request);
    if ("error" in result) return loginPage(request, intro, result, await sent.formData().catch(() => undefined));

    const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
      request: oauthRequest,
      userId: result.user.id,
      metadata: {},
      scope: oauthRequest.scope,
      props: { userId: result.user.id, session: await sessionOf(result.user) },
    });
    return new Response(null, { status: 302, headers: { location: redirectTo, "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) {
      return new Response(null, { status: 302, headers: { location: error.redirectTo } });
    }
    if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
      const reason = error instanceof AuthorizationError ? error.description : words.cantRead;
      return page(request, words.cantConnect, `<h1>${words.cantConnect}</h1><p>${escapeHtml(reason)}</p>`, 400);
    }
    throw error;
  }
}
