// Turns the password into two values before anything is sent. src/login.ts explains why.
// The password inputs have no name, so the browser never sends them.

const ROUNDS = 600000;

const hex = (buffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
const bytes = (text) => new TextEncoder().encode(text);

export async function protect(salt, username, password) {
  const mixed = `${salt} ${username.normalize("NFC").trim().toLowerCase()}`;
  const secret = password.normalize("NFC");
  const material = await crypto.subtle.importKey("raw", bytes(secret), "PBKDF2", false, ["deriveBits"]);
  const key = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: bytes(mixed), iterations: ROUNDS }, material, 256);
  const check = await crypto.subtle.digest("SHA-256", bytes(`${mixed} ${secret}`));
  return { key: hex(key), check: hex(check) };
}

if (typeof document !== "undefined") {
  for (const form of document.querySelectorAll("form")) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = form.querySelector("button:not([type])");
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = form.dataset.working;
      const password = form.querySelector("input[type=password]").value;
      const values = await protect(form.dataset.salt, form.elements.username.value, password);
      if (form.id === "join") delete values.check;
      for (const [name, value] of Object.entries(values)) {
        const input = Object.assign(document.createElement("input"), { type: "hidden", name, value });
        form.append(input);
      }
      form.submit();
    });
  }
  for (const button of document.querySelectorAll("[data-show]")) {
    button.addEventListener("click", () => {
      for (const form of document.querySelectorAll("form")) form.hidden = form.id !== button.dataset.show;
      document.querySelector("form:not([hidden]) input").focus();
    });
  }
  // The back button can bring the page back as it was when it was sent.
  addEventListener("pageshow", (event) => event.persisted && location.reload());
}
