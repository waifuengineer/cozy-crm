// Every change is saved together with its line in the log, or not at all.
import { env } from "cloudflare:workers";
import type { Access } from "./access";

export type Entry = {
  action: string;
  detail: string;
  business?: string;
  project?: string;
  client?: string;
  admin?: boolean; // about people and businesses: only for those who see everything
};

export function logEntry(access: Access, entry: Entry) {
  return env.DB.prepare("INSERT INTO log (at, user_id, action, business_id, project_id, client_id, admin, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
    new Date().toISOString(), access.user.id, entry.action, entry.business ?? null, entry.project ?? null, entry.client ?? null, entry.admin ? 1 : 0, entry.detail,
  );
}

// D1 runs a batch as one transaction.
export function save(access: Access, statements: D1PreparedStatement[], entries: Entry[]) {
  return env.DB.batch<any>([...statements, ...entries.map((entry) => logEntry(access, entry))]);
}

type Value = string | number | null;

export function insert(table: string, row: Record<string, Value>) {
  const columns = Object.keys(row);
  return env.DB.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).bind(...Object.values(row));
}

export function update(table: string, id: string, row: Record<string, Value>) {
  const columns = Object.keys(row);
  return env.DB.prepare(`UPDATE ${table} SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`).bind(...Object.values(row), id);
}

// Only what was sent. Something missing stays as it is, and null empties it.
export function sent<T extends Record<string, Value | undefined>>(row: T) {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as Record<string, Value>;
}
