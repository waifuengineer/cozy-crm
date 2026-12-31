// The clients behind the seed machine of the garden: the whole list, and one of them.
import { env } from "cloudflare:workers";
import { businessIds, type Access } from "./access";
import { openRecord, seesEntry } from "./reads";

// More than this would be too much for one request on the free plan.
const MOST = 10_000;

// The last time something was written down about a client, only counting what the person can see.
const lastSeen = (from: string) => `(SELECT MAX(l.at) FROM ${from} AND ${seesEntry})`;

// Returns JSON as text. The database writes it, because turning thousands of rows into objects and back
// would spend most of the 10 ms of CPU that the free plan gives.
// Which projects each client has isn't here: the garden already knows the ones the person sees.
export async function gardenClients(access: Access, id?: string | null): Promise<string> {
  if (id) {
    if (!id.startsWith("cli_")) throw new Error(`There is no client ${id}.`);
    return JSON.stringify(await openRecord(access, id));
  }
  const { results } = await env.DB.prepare(
    `SELECT json_group_array(json_array(id, name, company, phone, email, last_on)) AS part FROM (
       SELECT c.id, c.name, c.company, c.phone, c.email, (row_number() OVER (ORDER BY c.created_at DESC, c.id) - 1) / 1000 AS page,
         substr(MAX(c.created_at,
           COALESCE(${lastSeen("log l WHERE l.client_id = c.id")}, ''),
           COALESCE(${lastSeen("project_clients pc JOIN log l ON l.project_id = pc.project_id WHERE pc.client_id = c.id")}, '')), 1, 10) AS last_on
       FROM clients c WHERE c.archived_at IS NULL ORDER BY c.created_at DESC, c.id LIMIT ${MOST}
     ) GROUP BY page`,
  ).bind(businessIds(access), access.user.sees_all).all<{ part: string }>();
  // Each part is a list of its own, because a value can't be longer than 2 MB.
  return `[${results.map(({ part }) => part.slice(1, -1)).join(",")}]`;
}
