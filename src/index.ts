import { OAuthError, OAuthProvider, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import appSdk from "../node_modules/@modelcontextprotocol/ext-apps/dist/src/app-with-deps.js";
import { getAccess } from "./access";
import { gardenClients } from "./clients";
import { gardenPage, markSeen, webGarden } from "./garden";
import { authorize, canRegister, hasOwner, pageHeaders, setupPage, webAccess, webLogin, webLogout } from "./login";
import { mcp } from "./mcp";
import { wordsFor } from "./text";
import { DAY } from "./helpers";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      OAUTH_KV: KVNamespace;
      ADMIN_USER: string;
      ADMIN_PASSWORD: string;
      OAUTH_PROVIDER: OAuthHelpers;
    }
  }
}

type Props = { userId: string; session: string };

const LOGGED_OUT = "Your access changed. Connect again.";

function createProvider(origin: string) {
  const resource = `${origin}/mcp`;
  return new OAuthProvider<Cloudflare.Env>({
    apiRoute: "/mcp",
    apiHandler: { fetch: (request, _env, ctx) => handleMcp(request, ctx.props as Props, origin) },
    defaultHandler: { fetch: (request) => handleWeb(request as Request) },
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/token",
    clientRegistrationEndpoint: "/register",
    clientIdMetadataDocumentEnabled: true,
    // Keeping a copy would let anyone use up the free plan's daily writes just by opening /authorize.
    clientIdMetadataDocumentFallback: false,
    resourceMetadata: { resource, authorization_servers: [origin], resource_name: "Cozy CRM" },
    accessTokenTTL: 60 * 60,
    refreshTokenTTL: 30 * DAY,
    refreshTokenIdleTTL: 30 * DAY,

    clientRegistrationCallback: async ({ clientMetadata }) => {
      if (!(await canRegister(clientMetadata))) {
        return { code: "temporarily_unavailable", description: "Too many registrations. Try again in 15 minutes.", status: 429 };
      }
    },

    tokenExchangeCallback: async ({ props }) => {
      if (!(await getAccess(props.userId, props.session))) throw new OAuthError("invalid_grant", { description: LOGGED_OUT });
    },
  });
}

async function handleMcp(request: Request, props: Props, origin: string) {
  const access = hasOwner() ? await getAccess(props.userId, props.session) : null;
  if (!access) {
    return Response.json(
      { error: "invalid_token", error_description: LOGGED_OUT },
      {
        status: 401,
        headers: {
          "www-authenticate": `Bearer error="invalid_token", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
        },
      },
    );
  }
  return mcp.fetch(request, { authInfo: { token: "", clientId: "", scopes: [], extra: { access } } });
}

async function handleWeb(request: Request) {
  const { pathname, searchParams } = new URL(request.url);
  if (pathname === "/authorize") return authorize(request);
  if (pathname === "/app-sdk.js") {
    // The MCP Apps library for the garden widget. It holds nothing private, and the widget runs on the chat app's domain.
    const headers = { "content-type": "text/javascript", "access-control-allow-origin": "*", "cache-control": "public, max-age=86400" };
    return new Response(appSdk, { headers });
  }
  if (!hasOwner()) return setupPage(request);

  if (pathname === "/logout" && request.method === "POST") return webLogout(request);
  if (pathname === "/" && request.method === "POST") return webLogin(request);
  if (pathname === "/" && request.method === "GET") {
    const visit = await webAccess(request);
    if (!visit) return webLogin(request);
    const headers = pageHeaders();
    if (visit.renewed) headers.set("set-cookie", visit.renewed);
    return new Response(gardenPage("web", "", wordsFor(request).lang), { headers });
  }
  if (pathname === "/garden.json" || pathname === "/clients.json" || (pathname === "/seen" && request.method === "POST")) {
    const visit = await webAccess(request);
    if (!visit) return Response.json({ error: "Log in" }, { status: 401 });
    if (pathname === "/garden.json") return Response.json(await webGarden(visit.access), { headers: { "cache-control": "no-store" } });
    if (pathname === "/clients.json") {
      const headers = { "content-type": "application/json", "cache-control": "no-store" };
      return gardenClients(visit.access, searchParams.get("id")).then(
        (clients) => new Response(clients, { headers }),
        (error) => Response.json({ error: String(error?.message ?? error) }, { status: 404 }),
      );
    }
    const sent = (await request.json().catch(() => null)) as { at?: unknown; sizes?: unknown } | null;
    await markSeen(visit.access, sent?.at, sent?.sizes);
    return new Response(null, { status: 204 });
  }
  return new Response("Not found", { status: 404 });
}

// Tokens are tied to the server's own address, which is only known once a request arrives.
const providers = new Map<string, OAuthProvider<Cloudflare.Env>>();

export default {
  fetch(request, env, ctx) {
    const { origin, protocol, hostname } = new URL(request.url);
    if (protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
      return Response.redirect(request.url.replace("http:", "https:"), 308);
    }
    let provider = providers.get(origin);
    if (!provider) providers.set(origin, (provider = createProvider(origin)));
    return provider.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
