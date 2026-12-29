// The tools. Here is only what the AI reads and what it can send. The work is in the other files.
import { createMcpHandler, McpServer, type McpRequestContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Access } from "./access";
import { invite, listBusinesses, removeUser, saveBusiness } from "./people";

function json(data: object) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data) }] };
}

const line = (max: number) => z.string().trim().min(1).max(max);

const READS = { readOnlyHint: true, openWorldHint: false };
const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const REMOVES = { ...WRITES, destructiveHint: true };

function isCurrency(code: string) {
  return /^[A-Z]{3}$/.test(code) && Intl.supportedValuesOf("currency").includes(code);
}

function isTimezone(name: string) {
  try {
    return Boolean(new Intl.DateTimeFormat("en", { timeZone: name }));
  } catch {
    return false;
  }
}

const webLink = z.url({ protocol: /^https?$/ }).max(2000);

function createServer({ requestInfo, authInfo }: McpRequestContext) {
  const access = authInfo!.extra!.access as Access;
  const { origin } = new URL(requestInfo!.url);
  const server = new McpServer({ name: "cozy-crm", title: "Cozy CRM", version: "1.0.0" }, {});

  server.registerTool(
    "summary",
    {
      title: "Summary",
      description: "businesses: the businesses the user sees, with their currency, time zone, shared folder and people.",
      inputSchema: z.object({ what: z.enum(["businesses"]) }),
      annotations: READS,
    },
    async () => json(await listBusinesses(access)),
  );

  server.registerTool(
    "save_business",
    {
      title: "Save business",
      description:
        "Create a business, or change it by sending its id. A new one needs name, currency and timezone. Only for people who see everything.",
      inputSchema: z.object({
        id: z.string().optional().describe("Only to change one that exists."),
        name: line(80).optional(),
        currency: z.string().trim().toUpperCase().refine(isCurrency, "Use a three-letter code like MXN or USD").optional(),
        timezone: z.string().trim().refine(isTimezone, "Use a name like America/Mexico_City").optional().describe("Like America/Mexico_City. It decides when a day starts, so what is late."),
        folder_url: webLink.nullable().optional().describe("Link to the folder in Google Drive, Dropbox or similar that is shared with the people of this business."),
        plant_sizes: z
          .array(z.number().positive())
          .length(3)
          .refine(([a, b, c]) => a < b && b < c, "From small to big")
          .nullable()
          .optional()
          .describe("Three amounts, from small to big: what a project must be worth in a year to draw a medium, a big and a huge plant."),
      }),
      annotations: { ...WRITES, idempotentHint: true },
    },
    async (input) => json(await saveBusiness(access, input)),
  );

  server.registerTool(
    "invite",
    {
      title: "Invite",
      description:
        "Let someone into the CRM. For a new person it returns a code to give them: it works once and lasts 7 days. Someone who already has an account gets the businesses right away, with no code. With new_password it returns a code for someone who forgot theirs. Passwords are never typed in the chat. Only for people who see everything.",
      inputSchema: z.object({
        name: line(60).describe("The person's name, or the username of someone who has an account."),
        businesses: z.array(z.string()).max(50).optional().describe("Names or ids of the businesses they will see."),
        sees_all: z.boolean().optional().describe("True to see every business, also the future ones, and to invite people. Only if the user says so."),
        new_person: z.boolean().optional().describe("True when it is someone else with the same name as a person who has an account."),
        new_password: z.boolean().optional().describe("True when the person forgot their password."),
      }),
      annotations: WRITES,
    },
    async (input) => json(await invite(access, input, origin)),
  );

  server.registerTool(
    "remove_user",
    {
      title: "Remove user",
      description:
        "Take someone out of some businesses, or out of the whole CRM if you send no businesses. Taking away the last business also closes the account. It can also cancel an invitation. Confirm with the user first. Only for people who see everything.",
      inputSchema: z.object({
        user: line(60).describe("Name or username, or the id of a pending invitation."),
        businesses: z.array(z.string()).max(50).optional().describe("Names or ids. Leave it out to remove them from everything."),
      }),
      annotations: REMOVES,
    },
    async (input) => json(await removeUser(access, input)),
  );

  return server;
}

export const mcp = createMcpHandler(createServer);
