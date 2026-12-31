// Small things that several files use.

export const DAY = 24 * 60 * 60;

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export const now = () => new Date().toISOString();

export function toHex(bytes: ArrayBuffer | Uint8Array) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256(text: string) {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

// No vowels and nothing that looks like something else, so it can be read out loud and spells no words.
const LETTERS = "23456789bcdfghjkmnpqrstvwxz";

export function randomCode(length: number) {
  let code = "";
  while (code.length < length) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    // 243 is the last multiple of 27 that fits in a byte. Skipping the rest keeps every letter as likely.
    if (byte < 243) code += LETTERS[byte % LETTERS.length];
  }
  return code;
}

// The start of an id says what it is: "cli_7k2mf9xq" is a client.
export const newId = (kind: string) => `${kind}_${randomCode(10)}`;

// "José  PÉREZ" and "jose perez" are the same when searching.
export function plain(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export function today(timezone: string, at = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}
