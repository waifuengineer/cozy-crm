// The list of clients that opens from the seed machine, with a simple search, and the card of each one.
// Names, phones and notes were written by people, so they only go in as text, and the links are built here.

// "José" and "jose" are the same when searching.
const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const digits = (text) => text.replace(/\D/g, "");

const ROWS = 60; // drawn at once. The search looks in all of them

// The list comes as [id, name, company, phone, email, last day with news], to take less room.
// Where each one stands comes from the garden, which only knows the projects this person sees. Someone with
// several projects can be in several places: a pot is a lead, a bed is something won.
export const PLACES = ["pot", "bed", "finished", "lost", "none"];

export function readClients(rows, { projects, lost_clients }) {
  const standing = new Map();
  const add = (id, place) => standing.set(id, (standing.get(id) ?? new Set()).add(place));
  for (const { place, look, client_ids } of projects) for (const id of client_ids) add(id, look.season === "dry" ? "lost" : place);
  for (const id of lost_clients) add(id, "lost");
  return rows.map(([id, name, company, phone, email, last_on]) => ({
    id, name, company, phone, email, last_on,
    stands: PLACES.filter((place) => (standing.get(id) ?? new Set(["none"])).has(place)),
    text: plain([name, company, phone, email].filter(Boolean).join(" ")),
    number: digits(phone ?? ""),
  }));
}

const isPlanted = ({ stands }) => stands.includes("bed") || stands.includes("pot");

// "show" is one of the places, "all", or "unplanted": the ones with no pot and no bed, the most forgotten first.
export const isIn = (client, show) => show === "all" || (show === "unplanted" ? !isPlanted(client) : client.stands.includes(show));

export function findClients(clients, search, show, language) {
  const words = plain(search).split(/\s+/).filter(Boolean);
  const number = /[a-z@]/.test(plain(search)) ? "" : digits(search);
  const found = clients.filter((client) => isIn(client, show) && (words.every((word) => client.text.includes(word)) || (number.length > 2 && client.number.includes(number))));
  const { compare } = new Intl.Collator(language, { sensitivity: "base", numeric: true });
  return found.sort((a, b) => (show === "unplanted" ? a.last_on.localeCompare(b.last_on) : 0) || compare(a.name, b.name));
}

// WhatsApp needs the code of the country. When the phone doesn't have it, it is the one of the business,
// and only where it is clear: otherwise the message could go to someone else.
const COUNTRIES = [
  [/Mexico_City|Monterrey|Cancun|Merida|Chihuahua|Ciudad_Juarez|Ojinaga|Matamoros|Hermosillo|Mazatlan|Bahia_Banderas|Tijuana/, "52", 10],
  [/New_York|Detroit|Chicago|Denver|Phoenix|Los_Angeles|Anchorage|Honolulu|Toronto|Vancouver/, "1", 10],
  [/Bogota/, "57", 10],
  [/Lima/, "51", 9],
  [/Santiago/, "56", 9],
  [/Madrid|Canary/, "34", 9],
];

export function whatsappNumber(phone, timezone) {
  const number = digits(phone ?? "");
  if (/^\s*\(?\s*(\+|00)/.test(phone ?? "")) {
    const whole = number.replace(/^00/, "");
    return whole.length >= 8 && whole.length <= 15 ? whole : null;
  }
  const [, code, long] = COUNTRIES.find(([zones]) => zones.test(timezone ?? "")) ?? [];
  return code && number.length === long ? code + number : null;
}

// ---------- Little pictures of where each one stands ----------

const COLORS = { g: "#2f9a4c", G: "#6cb743", b: "#6a4230", p: "#b04f2e", P: "#c9633c", w: "#fff5dc", o: "#ee7fa4", y: "#ffc94d", h: "#a8703f" };
const ICONS = {
  none: [".wwwwwww.", ".ooooooo.", ".oooGooo.", ".ooGgGoo.", ".oooGooo.", ".ooogooo.", ".ooooooo.", ".ooooooo."],
  pot: ["..G...G..", ".GgG.GgG.", "..gg.gg..", "....g....", "..PPPPP..", "...ppp...", "...ppp...", "...ppp..."],
  bed: ["...GGG...", "..GGGgG..", ".GGGggGG.", ".GGgGGgg.", "..ggggg..", "....b....", "....b....", ".hhhhhhh."],
  lost: [".........", "...b.....", "...b..b..", "...bb.b..", "....bb...", "....b....", "....b....", ".hhhhhhh."],
  finished: ["..y...o..", ".yyy.ooo.", "yy.yoo.oo", "hhhhhhhhh", "hhhhhhhhh", "bbbbbbbbb", "hhhhhhhhh", "........."],
};

function icon(kind, make) {
  const canvas = make("canvas", { width: 9, height: 8, className: "icon" });
  canvas.setAttribute("aria-hidden", "true");
  const brush = canvas.getContext("2d");
  ICONS[kind].forEach((row, y) => [...row].forEach((dot, x) => {
    if (dot === ".") return;
    brush.fillStyle = COLORS[dot];
    brush.fillRect(x, y, 1, 1);
  }));
  return canvas;
}

// ---------- The panel ----------

// "page" has what the garden shares: state, words, language, and make, price, dayName, ask, openLink and goTo.
export async function openClients(box, page) {
  const { state, words, language, make, ask } = page;
  let clients;
  let shown = "all";
  let search = "";
  let opened; // the one with its card open

  const close = () => {
    box.hidden = true;
    box.replaceChildren();
    page.closed();
  };
  const button = (text, onclick, more = {}) => make("button", { text, onclick, type: "button", ...more });
  const show = (title, ...content) => {
    const shut = button("×", close, { className: "shut" });
    shut.setAttribute("aria-label", words.close);
    box.replaceChildren(make("div", { className: "top" }, title, shut), ...content.filter(Boolean));
    box.scrollTop = 0;
  };
  box.close = close;
  box.setAttribute("aria-label", words.clients);
  box.hidden = false;

  // ---------- The list ----------

  const list = make("div", { className: "found" });
  function fill() {
    const found = findClients(clients, search, shown, language);
    const row = (client) => {
      const line = make("button", { type: "button", onclick: () => card(client) },
        icon(["bed", "pot", "finished", "lost", "none"].find((place) => client.stands.includes(place)), make),
        make("span", {},
          make("strong", { text: client.name }),
          client.company && make("span", { text: client.company }),
          make("em", { text: shown === "unplanted" ? words.lastOn(page.dayName(client.last_on, { day: "numeric", month: "short", year: "numeric" })) : client.stands.map((place) => words.standing[place]).join(" · ") }),
        ));
      line.dataset.id = client.id;
      return make("li", {}, line);
    };
    list.replaceChildren(
      ...[
        shown === "unplanted" && make("p", { className: "soft", text: words.unplantedHelp }),
        !found.length && make("p", { text: !clients.length ? words.noClients : search.trim() || shown !== "unplanted" ? words.noMatch : words.noUnplanted }),
        make("ul", {}, ...found.slice(0, ROWS).map(row)),
        found.length > ROWS && make("p", { className: "soft", text: words.narrow(found.length - ROWS) }),
        state.clients > clients.length && make("p", { className: "soft", text: words.tooMany(clients.length) }),
      ].filter(Boolean),
    );
  }

  function everyone(back) {
    opened = null;
    const input = make("input", { type: "search", value: search, placeholder: words.search, autocomplete: "off", oninput: () => ((search = input.value), fill()) });
    input.setAttribute("aria-label", words.search);
    const count = (place) => clients.filter((client) => isIn(client, place)).length;
    const choose = (now) => {
      shown = now;
      select.value = now === "unplanted" ? "all" : now;
      seeds.setAttribute("aria-pressed", now === "unplanted");
      fill();
    };
    const select = make("select", { onchange: () => choose(select.value) }, ...["all", ...PLACES].map((place) => make("option", { value: place, text: `${words.filters[place]} (${count(place)})` })));
    select.setAttribute("aria-label", words.filter);
    const seeds = button(words.unplanted(count("unplanted")), () => choose(shown === "unplanted" ? "all" : "unplanted"));
    show(make("h2", {}, make("span", { text: `${words.clients} ` }), make("b", { text: clients.length })), make("div", { className: "tools" }, input, make("div", { className: "filters" }, select, seeds)), list);
    choose(shown);
    if (back) list.querySelector(`[data-id="${CSS.escape(back)}"]`)?.focus();
    else if (matchMedia("(pointer: fine)").matches) input.focus(); // on a phone the keyboard would cover the list
  }

  // ---------- One client ----------

  function link(text, url) {
    const element = make("a", { text, href: url, target: "_blank", rel: "noopener noreferrer" });
    if (page.openLink) element.onclick = (event) => (event.preventDefault(), page.openLink(url));
    return element;
  }

  function contact({ id, phone, email }) {
    const own = state.projects.find((project) => project.client_ids.includes(id))?.business;
    const { timezone } = state.businesses.find((one) => one.id === own) ?? state.businesses[0] ?? {};
    const whatsapp = whatsappNumber(phone, timezone);
    const number = digits(phone ?? "");
    return [
      make("div", { className: "actions" }, ...[
        whatsapp && link(words.whatsapp, `https://wa.me/${whatsapp}`),
        number.length > 2 && link(words.call, `tel:${/^\s*\+/.test(phone) ? "+" : ""}${number}`),
        email && link(words.email, `mailto:${encodeURIComponent(email)}`),
      ].filter(Boolean)),
      phone && make("p", { className: "copy", text: phone }),
      email && make("p", { className: "copy", text: email }),
    ];
  }

  function details({ client, projects, follow_ups, notes: [note] }) {
    const [next] = follow_ups.sort((a, b) => (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999"));
    const mixed = new Set(state.businesses.map((one) => one.currency)).size > 1;
    return [
      next && make("p", { text: words.followUp(next.text, next.due_on && page.dayName(next.due_on)) }),
      make("h3", { text: words.projects }),
      !projects.length && make("p", { className: "soft", text: words.noProjects }),
      make("ul", {}, ...projects.map((project) => {
        const inGarden = ["bed", "pot"].includes(state.projects.find((other) => other.id === project.id)?.place);
        const content = [
          make("strong", { text: project.name }),
          make("span", { text: [words.statuses[project.status], state.businesses.length > 1 && project.business].filter(Boolean).join(" · ") }),
          project.late && make("em", { className: "red", text: words.owes(page.money(project.late, project.currency) + (mixed ? ` ${project.currency}` : "")) }),
        ];
        return make("li", {}, inGarden ? make("button", { type: "button", onclick: () => (close(), page.goTo(project.id)) }, make("span", {}, ...content)) : make("div", {}, ...content));
      })),
      note && make("h3", { text: words.lastNote }),
      note && make("p", { className: "note", text: note.text }),
      note && make("p", { className: "soft", text: [page.dayName(note.created_at.slice(0, 10)), note.by, note.project].filter(Boolean).join(" · ") }),
      client.referred_by && make("p", { className: "soft", text: words.referredBy(client.referred_by.name) }),
      client.source && make("p", { className: "soft", text: words.cameFrom(client.source) }),
    ].filter(Boolean);
  }

  async function card(client) {
    opened = client.id;
    const more = make("div", { className: "more" }, make("p", { className: "soft", text: words.loading }));
    const back = button(words.allClients, () => everyone(client.id), { className: "back" });
    show(back, make("div", { className: "client" }, ...[make("h2", { text: client.name }), client.company && make("p", { className: "strong", text: client.company }), ...contact(client), more].filter(Boolean)));
    back.focus();
    try {
      const content = details(await ask(client.id));
      if (opened === client.id) more.replaceChildren(...content);
    } catch (error) {
      console.error(error);
      more.replaceChildren(make("p", { text: words.failedClients }), button(words.retry, () => card(client)));
    }
  }

  // ---------- Opening it ----------

  async function start() {
    show(make("h2", { text: words.clients }), make("p", { className: "soft", text: words.loading }));
    try {
      const rows = await ask();
      clients = readClients(rows, state);
      if (!box.hidden) everyone();
    } catch (error) {
      console.error(error);
      show(make("h2", { text: words.clients }), make("p", { text: words.failedClients }), button(words.retry, start));
    }
  }
  await start();
}
