// Who is asking, and which businesses that person sees.
// It is read again on every request, so removing someone works right away.
import { env } from "cloudflare:workers";
import { sha256 } from "./helpers";

export type User = {
  id: string;
  username: string;
  name: string;
  password_hash: string | null;
  is_owner: number;
  sees_all: number;
  session: number;
  last_visit_at: string | null;
  last_visit_sizes: string | null;
};

export type Business = {
  id: string;
  name: string;
  currency: string;
  timezone: string;
  folder_url: string | null;
  plant_sizes: string | null;
};

export type Access = { user: User; businesses: Business[] };

// Saved with each session. When it stops matching, the session ends.
// The owner's password lives in Cloudflare, so changing it there has to log the owner out too.
export async function sessionOf(user: User) {
  return user.is_owner ? sha256(`session ${user.session} ${env.ADMIN_PASSWORD}`) : String(user.session);
}

export async function getAccess(userId: string, session: string): Promise<Access | null> {
  const [users, businesses] = await env.DB.batch<any>([
    env.DB.prepare("SELECT * FROM users WHERE id = ? AND removed_at IS NULL").bind(userId),
    env.DB.prepare(
      `SELECT b.id, b.name, b.currency, b.timezone, b.folder_url, b.plant_sizes FROM businesses b
       WHERE b.archived_at IS NULL AND (
         EXISTS (SELECT 1 FROM users u WHERE u.id = ?1 AND u.sees_all = 1)
         OR EXISTS (SELECT 1 FROM members m WHERE m.user_id = ?1 AND m.business_id = b.id)
       ) ORDER BY b.created_at, b.name`,
    ).bind(userId),
  ]);
  const user = users.results[0] as User | undefined;
  if (!user || (await sessionOf(user)) !== session) return null;
  return { user, businesses: businesses.results as Business[] };
}

// For "business_id IN (SELECT value FROM json_each(?))".
export const businessIds = (access: Access) => JSON.stringify(access.businesses.map((business) => business.id));
