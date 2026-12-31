// Businesses, and the people who see them.
import { env } from "cloudflare:workers";
import { type Access, type Business, type User } from "./access";
import { insert, save, sent, update } from "./changes";
import { createInvitation } from "./login";
import { plantSizes } from "./worth.ts";
import { newId, now, plain } from "./helpers";

function onlyForThoseWhoSeeAll(access: Access, what: string) {
  if (!access.user.sees_all) throw new Error(`Only someone who sees everything can ${what}.`);
}

const names = (businesses: Business[]) => businesses.map((business) => business.name).join(", ");

// Finds a business by id or by name, among the ones the person sees.
export function findBusiness(access: Access, text?: string): Business {
  if (!access.businesses.length) {
    throw new Error(access.user.sees_all ? "There are no businesses yet. Ask the user for the name, the currency and the time zone, and create one with save_business." : "You don't see any business yet.");
  }
  if (!text) {
    if (access.businesses.length === 1) return access.businesses[0];
    throw new Error(`Which business? Ask the user if it isn't clear: ${names(access.businesses)}.`);
  }
  const found = access.businesses.filter((business) => business.id === text || plain(business.name) === plain(text));
  if (found.length === 1) return found[0];
  throw new Error(found.length ? `Several businesses are called ${text}. Use the id.` : `There is no business ${text}. These are: ${names(access.businesses)}.`);
}

export type BusinessInput = {
  id?: string;
  name?: string;
  currency?: string;
  timezone?: string;
  folder_url?: string | null;
  plant_sizes?: number[] | null;
};

export async function saveBusiness(access: Access, input: BusinessInput) {
  onlyForThoseWhoSeeAll(access, "create or change a business");
  const current = input.id ? findBusiness(access, input.id) : null;
  const row = sent({
    name: input.name,
    currency: input.currency,
    timezone: input.timezone,
    folder_url: input.folder_url,
    plant_sizes: input.plant_sizes && JSON.stringify(input.plant_sizes.map((amount) => Math.round(amount * 100))),
  });
  if (input.name && access.businesses.some((business) => business.id !== current?.id && plain(business.name) === plain(input.name!))) {
    throw new Error(`There is already a business called ${input.name}.`);
  }

  if (!current) {
    for (const field of ["name", "currency", "timezone"] as const) if (!input[field]) throw new Error(`A new business needs its ${field}. Ask the user.`);
    const business = { id: newId("bus"), folder_url: null, plant_sizes: null, ...row } as unknown as Business;
    await save(access, [insert("businesses", { ...business, created_at: new Date().toISOString() })], [
      { action: "business_created", admin: true, detail: `Created the business ${business.name}` },
    ]);
    return showBusiness(business);
  }

  if (input.currency && input.currency !== current.currency) {
    const used = await env.DB.prepare(
      `SELECT 1 FROM projects p WHERE p.business_id = ?1 AND (
         EXISTS (SELECT 1 FROM payments y WHERE y.project_id = p.id)
         OR EXISTS (SELECT 1 FROM stages s WHERE s.project_id = p.id AND (s.amount IS NOT NULL OR EXISTS (SELECT 1 FROM charges c WHERE c.stage_id = s.id)))
       ) LIMIT 1`,
    ).bind(current.id).first();
    if (used) throw new Error(`${current.name} already has amounts in ${current.currency}. Changing the currency would change what they mean.`);
  }
  if (Object.keys(row).length) {
    await save(access, [update("businesses", current.id, row)], [
      { action: "business_changed", admin: true, detail: `Changed the business ${input.name ?? current.name}: ${Object.keys(row).join(", ")}` },
    ]);
  }
  return showBusiness({ ...current, ...row } as Business);
}

export const showBusiness = (business: Business) => ({
  id: business.id,
  name: business.name,
  currency: business.currency,
  timezone: business.timezone,
  folder_url: business.folder_url,
  plant_sizes: plantSizes(business).map((cents) => cents / 100),
});

// ---------- People ----------

type Person = Pick<User, "id" | "username" | "name" | "is_owner" | "sees_all"> & { businesses: string };

async function listPeople() {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.username, u.name, u.is_owner, u.sees_all,
       (SELECT json_group_array(m.business_id) FROM members m JOIN businesses b ON b.id = m.business_id AND b.archived_at IS NULL WHERE m.user_id = u.id) AS businesses
     FROM users u WHERE u.removed_at IS NULL ORDER BY u.created_at`,
  ).all<Person>();
  return results.map((person) => ({ ...person, businesses: JSON.parse(person.businesses) as string[] }));
}

// By username first, because it is unique. Two people can have the same name.
function pick<T extends { username: string; name: string }>(people: T[], text: string) {
  const exact = people.find((person) => person.username === text.trim().toLowerCase());
  if (exact) return exact;
  const found = people.filter((person) => plain(person.name) === plain(text));
  if (found.length > 1) throw new Error(`Several people are called ${text}. Use the username: ${found.map((person) => person.username).join(", ")}.`);
  return found[0] as T | undefined;
}

// Each one only once, even if it was named twice.
const findBusinesses = (access: Access, texts: string[] = []) => [...new Set(texts.map((text) => findBusiness(access, text)))];

// Someone who can be in charge of a project of this business.
export async function findAssignee(business: Business, text: string) {
  const people = (await listPeople()).filter((person) => person.sees_all || person.businesses.includes(business.id));
  const person = pick(people, text);
  if (!person) throw new Error(`Nobody called ${text} sees ${business.name}. These people do: ${people.map((other) => other.name).join(", ")}.`);
  return person;
}

export async function listBusinesses(access: Access) {
  const [people, invitations] = await Promise.all([
    listPeople(),
    access.user.sees_all
      ? env.DB.prepare("SELECT id, name, sees_all, businesses, user_id, expires_at FROM invitations WHERE used_at IS NULL AND expires_at > ? ORDER BY created_at").bind(new Date().toISOString()).all<any>()
      : null,
  ]);
  const nameOf = (id: string) => access.businesses.find((business) => business.id === id)?.name;
  return {
    businesses: access.businesses.map((business) => ({
      ...showBusiness(business),
      people: people
        .filter((person) => person.sees_all || person.businesses.includes(business.id))
        .map((person) => ({ username: person.username, name: person.name })),
    })),
    ...(invitations && {
      people: people.map((person) => ({
        username: person.username,
        name: person.name,
        sees: person.sees_all ? "everything" : person.businesses.map(nameOf),
        ...(person.is_owner && { owner: true }),
      })),
      pending_invitations: invitations.results.map((row) => ({
        id: row.id,
        name: row.name,
        for: row.user_id ? "a new password" : row.sees_all ? "everything" : JSON.parse(row.businesses).map(nameOf).filter(Boolean),
        expires_at: row.expires_at,
      })),
    }),
  };
}

export type InviteInput = { name: string; businesses?: string[]; sees_all?: boolean; new_person?: boolean; new_password?: boolean };

export async function invite(access: Access, input: InviteInput, origin: string) {
  onlyForThoseWhoSeeAll(access, "invite people");
  const businesses = findBusinesses(access, input.businesses);
  const person = input.new_person ? undefined : pick(await listPeople(), input.name);

  if (input.new_password) {
    if (!person) throw new Error(`Nobody is called ${input.name}.`);
    if (person.is_owner) throw new Error("The owner's password is changed in Cloudflare: Workers & Pages, this Worker, Settings, Variables and Secrets, ADMIN_PASSWORD.");
    const { code, expires_at } = await createInvitation({ name: person.name, seesAll: false, businesses: [], userId: person.id });
    await save(access, [], [{ action: "invited", admin: true, detail: `Created a code for a new password for ${person.name}` }]);
    return { code, expires_at, username: person.username, how: `Open ${origin}, choose "I have an invitation", and type the code, the same username and a new password.` };
  }

  if (!input.sees_all && !businesses.length) {
    throw new Error(`Which businesses will ${input.name} see? Send businesses, or sees_all for all of them. Ask the user. These are: ${names(access.businesses)}.`);
  }

  // Someone with an account gets the businesses right away, with no code.
  if (person) {
    const missing = businesses.filter((business) => !person.businesses.includes(business.id));
    const already = { added: false, username: person.username, name: person.name, note: `${person.name} already has an account and sees that. If this is someone else with the same name, send new_person.` };
    if (person.sees_all || (!input.sees_all && !missing.length)) return already;
    const what = input.sees_all ? "everything" : names(missing);
    await save(
      access,
      input.sees_all
        ? [update("users", person.id, { sees_all: 1 })]
        : missing.map((business) => insert("members", { user_id: person.id, business_id: business.id })),
      [{ action: "access_added", admin: true, detail: `${person.name} now sees ${what}` }],
    );
    return {
      added: true, username: person.username, name: person.name, now_also_sees: what,
      folders: folders(input.sees_all ? access.businesses : missing, "Share this folder with them."),
      note: `${person.name} already had an account, so there is no code. If this is someone else with the same name, take it back with remove_user and send new_person.`,
    };
  }

  const { id, code, expires_at } = await createInvitation({ name: input.name, seesAll: input.sees_all ?? false, businesses: businesses.map((business) => business.id) });
  const what = input.sees_all ? "everything" : names(businesses);
  await save(access, [], [{ action: "invited", admin: true, detail: `Invited ${input.name} to see ${what}` }]);
  return {
    id, code, expires_at, name: input.name, will_see: what,
    how: `${input.name} opens ${origin} for the garden, or connects ${origin}/mcp to their AI, chooses "I have an invitation" and types the code. It works once.`,
    folders: folders(input.sees_all ? access.businesses : businesses, "Share this folder with them."),
  };
}

export async function removeUser(access: Access, input: { user: string; businesses?: string[] }) {
  onlyForThoseWhoSeeAll(access, "remove people");
  const person = pick(await listPeople(), input.user);
  if (!person) return cancelInvitation(access, input.user);
  if (person.is_owner) throw new Error("The owner can't be removed, so that nobody is left out of their own CRM.");
  if (person.id === access.user.id) throw new Error("You can't remove yourself. Ask someone else who sees everything.");

  const businesses = findBusinesses(access, input.businesses);
  if (businesses.length && person.sees_all) {
    throw new Error(`${person.name} sees everything, so there is no single business to take away. Remove them from the whole CRM and invite them again to the right ones.`);
  }
  const lost = businesses.filter((business) => person.businesses.includes(business.id));
  if (businesses.length && !lost.length) throw new Error(`${person.name} doesn't see ${names(businesses)}.`);

  const free = (business: string | null) =>
    env.DB.prepare("UPDATE projects SET assignee_id = NULL WHERE assignee_id = ?1 AND (?2 IS NULL OR business_id = ?2)").bind(person.id, business);
  // Without businesses they would still see every client, so the last one takes the account with it.
  if (lost.length && lost.length < person.businesses.length) {
    await save(
      access,
      lost.flatMap((business) => [env.DB.prepare("DELETE FROM members WHERE user_id = ? AND business_id = ?").bind(person.id, business.id), free(business.id)]),
      [{ action: "access_removed", admin: true, detail: `${person.name} no longer sees ${names(lost)}` }],
    );
    return { name: person.name, removed_from: names(lost), folders: folders(lost) };
  }
  await save(
    access,
    [
      update("users", person.id, { removed_at: new Date().toISOString() }),
      env.DB.prepare("DELETE FROM web_sessions WHERE user_id = ?").bind(person.id),
      env.DB.prepare("DELETE FROM invitations WHERE user_id = ? AND used_at IS NULL").bind(person.id),
      free(null),
    ],
    [{ action: "user_removed", admin: true, detail: `Removed ${person.name} from the CRM` }],
  );
  return {
    name: person.name,
    removed_from: "the whole CRM",
    ...(lost.length && { note: "It was their only business, so the account was closed. Their sessions are closed too." }),
    folders: folders(access.businesses.filter((business) => person.sees_all || person.businesses.includes(business.id))),
  };
}

async function cancelInvitation(access: Access, text: string) {
  const { results } = await env.DB.prepare("SELECT id, name FROM invitations WHERE used_at IS NULL AND expires_at > ?").bind(now()).all<{ id: string; name: string }>();
  const found = results.filter((invitation) => invitation.id === text || plain(invitation.name) === plain(text));
  if (!found.length) throw new Error(`Nobody is called ${text}, with an account or with a pending invitation.`);
  if (found.length > 1) throw new Error(`There are several pending invitations for ${text}. Use the id: ${found.map((invitation) => invitation.id).join(", ")}.`);
  const [{ id, name }] = found;
  await save(access, [env.DB.prepare("DELETE FROM invitations WHERE id = ?").bind(id)], [{ action: "invitation_cancelled", admin: true, detail: `Cancelled the invitation of ${name}` }]);
  return { cancelled_invitation: name, note: "The code doesn't work anymore. They never had an account." };
}

const folders = (businesses: Business[], note = "Take them out of this shared folder too.") =>
  businesses.filter((business) => business.folder_url).map((business) => ({ business: business.name, folder_url: business.folder_url, note }));
