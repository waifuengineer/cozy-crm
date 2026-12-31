// The garden page. The same code runs on the web page and inside the chat, as an MCP App.
// What changes is where the data comes from: see "Data" at the end.
import { choresOf, FRAME, gnomes, lookBefore } from "./gnomes.js";
import { openClients } from "./clients.js";
import { BED, drawGarden, drawGreenhouse, GREENHOUSE, HARVEST, MACHINE, MOST_SEEDS, TABLE } from "./scene.js";
import { wordsIn } from "./words.js";

const $ = (id) => document.getElementById(id);
const inChat = document.body.dataset.place === "chat";
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

let words = wordsIn(document.documentElement.lang);
let language = document.documentElement.lang;
let state; // what the server sent
let business = ""; // the one chosen in the filter. Empty: all of them
let inside = false; // looking at the greenhouse from inside
let scene; // the picture on the screen, and where everything is in it
let crew; // the gnomes
let acting = null; // while the gnomes show what happened: { id, look, finished, machine }, how things were before it
let scale = 2;
let chosen = null; // the project with its card open

// ---------- Little helpers ----------

function make(tag, { text, ...properties } = {}, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  if (text !== undefined) element.textContent = text;
  element.append(...children.filter(Boolean));
  return element;
}

function money(amount, currency) {
  const digits = Number.isInteger(amount) || Math.abs(amount) >= 1000 ? 0 : 2;
  return new Intl.NumberFormat(language, { style: "currency", currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
}

const dayName = (day, options = { day: "numeric", month: "long" }) => new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

const currencyOf = (project) => state.businesses.find((other) => other.id === project.business).currency;
// With several currencies, "$" alone doesn't say which.
const mixed = () => new Set(state.businesses.map((other) => other.currency)).size > 1;
const price = (amount, currency) => money(amount, currency) + (mixed() ? ` ${currency}` : "");

const shown = (place) => state.projects.filter((project) => project.place === place && (!business || project.business === business));
const title = (project) => (project.clients.length ? project.clients[0] + (project.clients.length > 1 ? ` +${project.clients.length - 1}` : "") : project.name);
const subtitle = (project) => (project.clients.length ? project.name : "");

function lateText(project, thing) {
  if (thing.kind === "charge") return words.lateCharge(price(thing.amount, currencyOf(project)), words.days(thing.days));
  return words.lateTodo(thing.text, words.days(thing.days));
}

// ---------- The numbers at the top ----------

function showNumbers() {
  $("title").firstElementChild.textContent = inside ? words.greenhouse : words.garden;
  $("date").textContent = dayName(state.today, { weekday: "long", day: "numeric", month: "long" });
  const totals = new Map();
  for (const one of state.businesses) {
    if (business && one.id !== business) continue;
    const total = totals.get(one.currency) ?? { fixed: 0, month: 0, potential: 0 };
    for (const key in total) total[key] += one[key];
    totals.set(one.currency, total);
  }
  // A currency with nothing in it only takes room.
  const used = [...totals].filter(([, total]) => total.fixed || total.month || total.potential);
  const amounts = (key) => (used.length ? used : [...totals].slice(0, 1)).map(([currency, total]) => make("dd", { text: price(Math.round(total[key]), currency) }));
  $("numbers").replaceChildren(
    ...[
      [words.fixed, amounts("fixed")],
      [words.month, amounts("month")],
      [words.potential, amounts("potential")],
      [words.leads, [make("dd", { text: shown("pot").length })]],
      [words.finished, [make("dd", { text: shown("finished").length })]],
    ].map(([name, values]) => make("div", {}, make("dt", { text: name }), ...values)),
  );
}

function showFilter() {
  const select = $("business");
  select.hidden = state.businesses.length < 2;
  select.setAttribute("aria-label", words.allBusinesses);
  select.replaceChildren(
    make("option", { value: "", text: words.allBusinesses }),
    ...state.businesses.map((one) => make("option", { value: one.id, text: one.name })),
  );
  select.value = business;
}

// ---------- The picture ----------

function draw() {
  acting = null;
  drawPlants();
  const beds = shown("bed");
  const pots = shown("pot");
  labels(inside ? pots : beds, pots);
  const plants = inside ? pots : beds;
  crew = gnomes({ count: Math.min(5, 2 + Math.floor(plants.length / 3)), places: scene.places, chores: choresOf(plants, state.today), land: scene.land });
  if (still) crew.settle();
  drawGnomes();
  resize();
}

// The clients with nothing planted now, as far as this person can see.
function seeds() {
  const planted = state.projects.filter(({ place, look }) => place !== "finished" && look.season !== "dry").flatMap((project) => project.client_ids);
  return Math.min(MOST_SEEDS, Math.max(0, state.clients - new Set(planted).size));
}

function drawPlants() {
  const plants = (place) => shown(place).map(({ id, look }) => ({ id, look: acting?.id === id ? acting.look : look }));
  const finished = shown("finished").length - (acting?.finished ?? 0);
  const machine = acting?.machine ?? { seeds: seeds() };
  scene = inside ? drawGreenhouse(plants("pot"), machine) : drawGarden({ beds: plants("bed"), pots: shown("pot").length, finished, machine });
  for (const id of ["picture", "gnomes"]) Object.assign($(id), { width: scene.width, height: scene.height });
  $("picture").getContext("2d").putImageData(new ImageData(scene.pixels, scene.width), 0, 0);
}

function drawGnomes() {
  const brush = $("gnomes").getContext("2d");
  brush.clearRect(0, 0, scene.width, scene.height);
  crew.paint(brush, scene);
}

// The browser stops calling this when nobody is looking at the page.
let lastFrame = 0;
function animate(time) {
  requestAnimationFrame(animate);
  if (!crew || time - lastFrame < FRAME) return;
  lastFrame = time;
  crew.step();
  drawGnomes();
}

// A gnome shows one of the things that happened. The plant looks as it was until the gnome gets there.
function actOut(event) {
  const project = state.projects.find((other) => other.id === event.project);
  stopActing();
  if (still || (project?.place === "finished") !== (event.kind === "finished")) return;
  const change = (now) => {
    acting = now;
    drawPlants();
  };
  // How many seeds the machine had before, and how many after.
  const isRefill = event.kind === "contacts";
  const after = isRefill ? Math.min(MOST_SEEDS, Math.max(seeds(), event.count)) : seeds();
  const before = isRefill ? Math.max(0, after - event.count) : buysSeed(event) ? Math.min(MOST_SEEDS, after + 1) : after;
  change({ ...(project && { id: project.id, look: lookBefore(event, project), finished: event.kind === "finished" ? 1 : 0 }), machine: { seeds: before } });
  const mine = crew.tell(event, project?.look, {
    show: (look) => {
      if (mine !== crew.telling) return;
      change({ ...acting, look });
      if (buysSeed(event)) watch(scene.places.find((place) => place.id === project.id).plant); // it comes from the machine
    },
    harvest: () => mine === crew.telling && change(null),
    machine: ({ open, full }) => mine === crew.telling && change({ ...acting, machine: { open, seeds: Math.round(before + (after - before) * full) } }),
  });
}

// What becomes a lead buys the seed that was in the machine.
const buysSeed = (event) => event.kind === "new" && event.clients.length > 0;

// Puts a point of the picture in the middle of what the box at the bottom leaves free.
const watch = ([x, y]) => center(x, y + $("away").offsetHeight / 2 / scale, true);

// Everything as it is now, also if a gnome was in the middle of something.
function stopActing() {
  if (crew) crew.telling = null;
  if (!acting) return;
  acting = null;
  drawPlants();
}

// The labels are real text over the picture, tilted like the wood they are written on.
function labels(projects, pots) {
  const at = (element, [left, top]) => {
    element.style.setProperty("--x", left);
    element.style.setProperty("--y", top);
    return element;
  };
  const all = projects.map((project, i) => {
    const place = scene.places[i];
    const late = project.late[0];
    const button = at(make("button", { className: `wood${inside ? " table" : ""}` }, make("b", { text: title(project) }), !inside && subtitle(project) && make("span", { text: subtitle(project) })), place.label);
    button.dataset.id = project.id;
    button.setAttribute("aria-label", [title(project), subtitle(project), late && lateText(project, late)].filter(Boolean).join(". "));
    button.onclick = () => choose(project.id);
    return button;
  });
  for (const [i, project] of projects.entries()) {
    if (!project.look.late) continue;
    all.push(at(make("i", { className: "alert", text: "!" }), [scene.places[i].plant[0], scene.places[i].top]));
  }
  const shop = at(make("button", { className: "pill", onclick: showClients }, make("span", { text: `${words.clients} ` }), make("b", { text: state.clients })), scene.machine);
  shop.id = "shop";
  all.push(shop);
  if (!inside) {
    for (const spot of scene.free) all.push(at(make("span", { className: "free", text: words.free }), spot));
    const late = pots.filter((pot) => pot.look.late).length;
    const door = at(make("button", { className: "pill" }, make("span", { text: `${words.greenhouse} ` }), make("b", { text: pots.length }), late && make("em", { text: `${late} !` })), scene.greenhouse);
    door.onclick = () => enter(true);
    const harvest = at(make("button", { className: "sign", text: shown("finished").length }), scene.harvest);
    harvest.setAttribute("aria-label", `${words.finished}: ${shown("finished").length}`);
    harvest.onclick = showHarvest;
    all.push(door, harvest);
  }
  $("labels").replaceChildren(...all);
}

const small = () => inChat && !document.body.classList.contains("full");

// Whole pixels, or the drawing would look uneven.
function resize() {
  if (!scene) return;
  const view = $("scroll");
  const ratio = devicePixelRatio || 1;
  const fit = Math.min(view.clientWidth / scene.width, view.clientHeight / scene.height);
  const next = Math.min(3, Math.max(small() ? 1 : 2, Math.floor(fit * ratio) / ratio));
  const world = $("world");
  scale = next;
  document.body.classList.toggle("far", scale < 1.6);
  world.style.setProperty("--px", `${scale}px`);
  world.style.width = `${scene.width * scale}px`;
  world.style.height = `${scene.height * scale}px`;
  center(scene.width / 2, scene.height / 2 + (inside ? 0 : 10));
}

function center(x, y, smooth = false) {
  const view = $("scroll");
  view.scrollTo({ left: x * scale - view.clientWidth / 2, top: y * scale - view.clientHeight / 2, behavior: smooth && !still ? "smooth" : "instant" });
}

function enter(yes) {
  inside = yes;
  close();
  document.body.classList.toggle("inside", inside);
  $("bar").hidden = !inside;
  $("bar").replaceChildren(make("button", { text: words.back, onclick: () => enter(false) }));
  showNumbers();
  draw();
  showLists();
  $("message").textContent = inside && !shown("pot").length ? words.noPots : "";
}

// Dragging with the mouse. A finger already scrolls by itself.
let dragged = false;
$("scroll").addEventListener("pointerdown", (event) => {
  dragged = false;
  if (event.pointerType !== "mouse" || event.button !== 0) return;
  const view = $("scroll");
  const start = [event.clientX, event.clientY, view.scrollLeft, view.scrollTop];
  const move = (now) => {
    const [dx, dy] = [now.clientX - start[0], now.clientY - start[1]];
    if (!dragged && Math.hypot(dx, dy) < 5) return;
    dragged = true;
    document.body.classList.add("dragging");
    view.scrollTo({ left: start[2] - dx, top: start[3] - dy, behavior: "instant" });
  };
  const stop = () => {
    document.body.classList.remove("dragging");
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", stop);
    removeEventListener("pointercancel", stop);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", stop);
  addEventListener("pointercancel", stop);
});
// A drag that ends on a label isn't a tap on it.
$("scroll").addEventListener("click", (event) => {
  if (dragged) event.stopPropagation();
}, true);

const ownerAt = (event) => {
  const box = $("picture").getBoundingClientRect();
  const [x, y] = [Math.floor((event.clientX - box.left) / scale), Math.floor((event.clientY - box.top) / scale)];
  return x < 0 || y < 0 || x >= scene.width || y >= scene.height ? 0 : scene.owner[y * scene.width + x];
};
const placeOf = (owner) => scene.places.find((place) => place.owner === owner);

$("picture").addEventListener("click", (event) => {
  const owner = ownerAt(event);
  if (owner === GREENHOUSE) return enter(true);
  if (owner === HARVEST) return showHarvest();
  if (owner === MACHINE) return showClients();
  const place = placeOf(owner);
  if (place) choose(place.id);
  else close();
});
$("picture").addEventListener("pointermove", (event) => {
  const owner = scene && ownerAt(event);
  $("picture").classList.toggle("over", Boolean([GREENHOUSE, HARVEST, MACHINE].includes(owner) || (owner && placeOf(owner))));
});

// ---------- The card of a plant ----------

function close() {
  chosen = null;
  $("card").hidden = true;
  for (const label of $("labels").querySelectorAll(".chosen")) label.classList.remove("chosen");
}

function openCard(anchor, ...content) {
  const card = $("card");
  const shut = make("button", { className: "shut", text: "×", onclick: close });
  shut.setAttribute("aria-label", words.close);
  card.replaceChildren(shut, ...content.filter(Boolean));
  card.hidden = false;
  document.body.classList.remove("open"); // the sheet, on a phone
  // Above the plant if there is room, and always whole.
  const view = $("scroll");
  const [x, y] = anchor.map((value) => value * scale);
  const [wide, high] = [card.offsetWidth, card.offsetHeight];
  const left = Math.max(8, Math.min(scene.width * scale - wide - 8, x - wide / 2));
  const top = y - high - 14 > 8 ? y - high - 14 : Math.min(scene.height * scale - high - 8, y + 60);
  card.style.left = `${left}px`;
  card.style.top = `${Math.max(8, top)}px`;
  view.scrollTo({ left: x - view.clientWidth / 2, top: (Math.max(8, top) + Math.max(top + high, y + 40)) / 2 - view.clientHeight / 2, behavior: still ? "instant" : "smooth" });
}

function choose(id) {
  const project = state.projects.find((other) => other.id === id);
  if (!project) return;
  if (project.place === "finished") return showHarvest();
  if ((project.place === "pot") !== inside) enter(project.place === "pot");
  const index = scene.places.findIndex((place) => place.id === id);
  if (index < 0) return;
  close();
  chosen = id;
  $("labels").querySelector(`[data-id="${CSS.escape(id)}"]`)?.classList.add("chosen");
  const place = scene.places[index];
  openCard([place.plant[0], place.top - 8], ...describe(project));
}

function describe(project) {
  const currency = currencyOf(project);
  const { look } = project;
  const facts = [];
  if (project.place === "pot") {
    facts.push(words.steps[look.step], project.potential ? `${price(project.potential, currency)} ${words.quoted}` : words.notQuoted);
  } else {
    if (project.fixed) facts.push(`${price(project.fixed, currency)} ${words.aMonth}`);
    if (project.month && project.month !== project.fixed) facts.push(`${price(project.month, currency)} ${words.thisMonth}`);
    if (look.season === "green" && !project.has_charges) facts.push(words.noCharges);
    if (project.next_charge) facts.push(words.nextCharge(dayName(project.next_charge)));
    if (look.season === "autumn" || (look.season === "green" && project.last_charge)) facts.push(words.lastCharge(dayName(project.last_charge)));
    if (look.season === "winter") facts.push(words.winter(dayName(project.since)));
    if (look.season === "dry") facts.push(words.cancelled(dayName(project.since)));
    if (look.step) facts.push(words.newStage + (project.potential ? `: ${price(project.potential, currency)}` : ""));
  }
  const name = state.businesses.length > 1 && state.businesses.find((one) => one.id === project.business).name;
  return [
    make("h2", { text: project.clients.length ? project.clients.join(", ") : project.name }),
    subtitle(project) && make("p", { className: "strong", text: subtitle(project) }),
    name && make("p", { className: "soft", text: name }),
    ...facts.map((text) => make("p", { text })),
    ...project.late.slice(0, 4).map((thing) => make("p", { className: "late", text: lateText(project, thing) })),
    project.late.length > 4 && make("p", { className: "late", text: words.andMore(project.late.length - 4) }),
    ...project.next.map((todo) => make("p", { className: "soft", text: words.next(todo.text, dayName(todo.on)) })),
  ];
}

function showHarvest() {
  if (inside) enter(false);
  close();
  const finished = shown("finished");
  openCard([scene.harvest[0], scene.harvest[1] - 10],
    make("h2", { text: `${words.finished}: ${finished.length}` }),
    ...finished.slice(-8).reverse().map((project) => make("p", { text: [title(project), subtitle(project)].filter(Boolean).join(", ") })),
    finished.length > 8 && make("p", { className: "soft", text: words.andMore(finished.length - 8) }),
  );
}

// ---------- The clients, in the seed machine ----------

let ask; // asks the server for all the clients, or for one of them
let openLink; // inside the chat, the chat app opens the links

function showClients() {
  close();
  openClients($("clients"), {
    state, words, language, make, money, dayName, ask, openLink,
    closed: () => $("shop")?.focus({ preventScroll: true }),
    goTo(id) {
      const project = state.projects.find((other) => other.id === id);
      if (business && project.business !== business) {
        business = "";
        showFilter();
        enter(inside);
      }
      choose(id);
    },
  });
}

// ---------- The lists on the side, or the sheet on a phone ----------

function thumbnail(project) {
  const canvas = make("canvas", { width: 26, height: 26 });
  canvas.setAttribute("aria-hidden", "true");
  // The pots are only drawn when someone is in the greenhouse, so here they get their own little picture.
  const place = (scene.places.find((other) => other.id === project.id) && scene) || drawGreenhouse([{ id: project.id, look: project.look }]);
  const { plant, top } = place.places.find((other) => other.id === project.id);
  const source = place === scene ? $("picture") : make("canvas", { width: place.width, height: place.height });
  if (place !== scene) source.getContext("2d").putImageData(new ImageData(place.pixels, place.width), 0, 0);
  const size = Math.max(26, Math.min(56, plant[1] + 4 - top));
  canvas.getContext("2d").imageSmoothingEnabled = false;
  canvas.getContext("2d").drawImage(source, Math.round(plant[0] - size / 2), Math.round(plant[1] + 5 - size), size, size, 0, 0, 26, 26);
  return canvas;
}

function list(name, help, projects, text, tone) {
  if (!projects.length) return [];
  return [
    make("h2", { className: tone }, make("span", { text: name }), make("b", { text: projects.length })),
    make("p", { className: "soft", text: help }),
    make("ul", {}, ...projects.slice(0, 30).map((project) =>
      make("li", {}, make("button", { onclick: () => choose(project.id) },
        thumbnail(project),
        make("span", {}, make("strong", { text: title(project) }), subtitle(project) && make("span", { text: subtitle(project) }), make("em", { className: tone, text: text(project) })),
      )),
    )),
  ];
}

function showLists() {
  const pots = shown("pot");
  const late = (inside ? pots : [...shown("bed"), ...pots]).filter((project) => project.late.length).sort((a, b) => b.late[0].days - a.late[0].days);
  const autumn = inside ? [] : shown("bed").filter((project) => project.look.season === "autumn");
  const biggest = inside ? pots.filter((project) => project.potential).sort((a, b) => b.potential - a.potential).slice(0, 5) : [];
  $("lists").replaceChildren(
    ...list(words.late, words.lateHelp, late, (project) => lateText(project, project.late[0]), "red"),
    ...(late.length ? [] : [make("h2", {}, make("span", { text: words.late })), make("p", { className: "soft", text: words.allGood })]),
    ...list(words.autumn, words.autumnHelp, autumn, (project) => words.lastCharge(dayName(project.last_charge)), "orange"),
    ...list(words.biggest, words.biggestHelp, biggest, (project) => price(project.potential, currencyOf(project)), "green"),
  );
  $("hint").textContent = `${inside && pots.length ? `${words.wonHelp} ` : ""}${words.hint}`;
  $("handle").setAttribute("aria-label", words.late);
}

$("handle").onclick = () => {
  const open = document.body.classList.toggle("open");
  $("handle").setAttribute("aria-expanded", open);
};

// ---------- While you were away ----------

const TOO_MANY = 8;

function eventText(event) {
  if (event.kind === "contacts") return words.events.contacts(event.clients.join(", "), event.count);
  const name = event.clients.length ? `${event.name} (${event.clients[0]})` : event.name;
  return words.events[event.kind](name, event.amount && price(event.amount, event.currency));
}

function showAway({ events }) {
  const box = $("away");
  if (!events.length) return seen();
  const end = () => {
    box.hidden = true;
    document.body.classList.remove("telling");
    stopActing();
    close();
    seen();
  };
  const show = (...content) => {
    box.replaceChildren(make("div", {}, make("h2", { text: words.away }), ...content[0]), make("div", { className: "actions" }, ...content[1]));
    box.hidden = false;
    document.body.classList.add("telling");
  };
  const skip = () => make("button", { className: "main", text: words.skip, onclick: end });
  const step = (i) => {
    const event = events[i];
    const last = i === events.length - 1;
    const place = state.projects.find((project) => project.id === event.project)?.place;
    // What was lost isn't drawn any more, but its pot was in the greenhouse.
    const inGreenhouse = place === "pot" || (!place && event.kind === "lost");
    if (inGreenhouse !== inside) enter(inGreenhouse);
    show([make("p", { text: eventText(event) }), make("p", { className: "soft", text: `${i + 1} / ${events.length}` })], [
      !last && make("button", { text: words.skip, onclick: end }),
      make("button", { className: "main", text: last ? words.done : words.nextOne, onclick: () => (last ? end() : step(i + 1)) }),
    ].filter(Boolean));
    actOut(event);
    // Where it happens goes in the middle of what the box leaves free. The box already says it, so there is no card.
    const atMachine = event.kind === "contacts" || (buysSeed(event) && !still);
    const spot = atMachine ? scene.machine : (scene.places.find((other) => other.id === event.project)?.plant ?? (event.kind === "finished" ? scene.harvest : inGreenhouse && scene.at(...scene.land.door.spot)));
    if (spot) watch(spot);
    $("labels").querySelector(`[data-id="${CSS.escape(event.project ?? "")}"]`)?.classList.add("chosen");
  };
  // Many things are told all at once, in a list.
  const summary = () => show([make("ul", {}, ...events.map((event) => make("li", { text: eventText(event) })))], [make("button", { className: "main", text: words.done, onclick: end })]);
  const one = events.length === 1;
  show([make("p", { text: one ? eventText(events[0]) : `${words.things(events.length)} ${eventText(events[0])}` })], [
    make("button", { text: words.watch, onclick: () => (events.length > TOO_MANY ? summary() : step(0)) }),
    skip(),
  ]);
}

// ---------- The sky ----------

const CLOUD = ["......####......", "...########.....", "..###########...", ".##############.", "################", ".++++++++++++++."];

function clouds() {
  $("sky").replaceChildren(
    ...[[8, 12, 3, 90], [66, 8, 4, 130], [36, 24, 2, 110]].map(([left, top, size, seconds], i) => {
      const canvas = make("canvas", { width: 16, height: 6 });
      const brush = canvas.getContext("2d");
      CLOUD.forEach((row, y) => [...row].forEach((dot, x) => {
        if (dot === ".") return;
        brush.fillStyle = dot === "#" ? "#fbfeff" : "#d5e9ea";
        brush.fillRect(x, y, 1, 1);
      }));
      canvas.style.cssText = `left:${left}%;top:${top}%;width:${16 * size * 1.5}px;animation-duration:${seconds}s;animation-delay:-${i * 30}s`;
      return canvas;
    }),
  );
}

// ---------- Data ----------

function show(data) {
  state = data;
  if (!state.businesses.some((one) => one.id === business)) business = "";
  document.body.classList.add("ready");
  $("message").textContent = "";
  showFilter();
  enter(inside);
  if (state.projects.length) return;
  $("message").replaceChildren(make("span", { text: words.empty }), ...(inChat ? [] : [make("span", { text: words.emptyConnect }), make("code", { text: `${location.origin}/mcp` })]));
}

$("business").onchange = (event) => {
  business = event.target.value;
  enter(inside);
};

let seen = () => {};

async function openOnWeb() {
  const response = await fetch("/garden.json", { headers: { accept: "application/json" } });
  if (response.status === 401) {
    $("message").replaceChildren(make("span", { text: words.loggedOut }), make("a", { href: "/", text: words.login }));
    return;
  }
  if (!response.ok) throw new Error(`Error ${response.status}`);
  const data = await response.json();
  ask = async (id) => {
    const answer = await fetch(`/clients.json${id ? `?id=${encodeURIComponent(id)}` : ""}`, { headers: { accept: "application/json" } });
    if (!answer.ok) throw new Error(`Error ${answer.status}`);
    return answer.json();
  };
  const sizes = Object.fromEntries(data.projects.filter(({ place }) => place !== "finished").map(({ id, place, look }) => [id, `${place} ${place === "pot" ? look.step : look.size}`]));
  seen = () => void fetch("/seen", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ at: data.at, sizes }) }).catch(() => {});
  show(data);
  showAway(data.away);
  const logout = document.querySelector("footer form");
  logout.hidden = false;
  logout.firstElementChild.textContent = words.logout;
}

async function openInChat() {
  const { App } = await import("./app-sdk.js");
  const app = new App({ name: "Cozy CRM garden", version: "1.0.0" }, { availableDisplayModes: ["inline", "fullscreen"] });
  app.ontoolresult = ({ structuredContent }) => {
    business = structuredContent?.business ?? "";
    if (state) show(state);
  };
  const applyHost = () => {
    const context = app.getHostContext() ?? {};
    const full = context.displayMode === "fullscreen";
    const changed = full !== document.body.classList.contains("full");
    document.body.classList.toggle("full", full);
    $("expand").hidden = full || !context.availableDisplayModes?.includes("fullscreen");
    for (const side of ["top", "right", "bottom", "left"]) document.documentElement.style.setProperty(`--safe-${side}`, `${context.safeAreaInsets?.[side] ?? 0}px`);
    if (context.locale && context.locale !== language) speak(context.locale);
    if (changed) resize();
  };
  app.onhostcontextchanged = applyHost;
  $("expand").onclick = () => app.requestDisplayMode({ mode: "fullscreen" });
  await app.connect();
  applyHost();
  const call = async (name, args = {}) => {
    const result = await app.callServerTool({ name, arguments: args });
    const text = result.content?.find((part) => part.type === "text")?.text ?? "";
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };
  ask = (id) => call("garden_clients", id ? { id } : {});
  openLink = (url) => void app.openLink({ url }).catch(console.error);
  show(await call("garden_data"));
}

function speak(code) {
  language = code;
  words = wordsIn(code);
  document.documentElement.lang = code;
  $("expand").textContent = words.expand;
  if (state) show(state);
}

async function open() {
  $("message").textContent = words.loading;
  try {
    await (inChat ? openInChat() : openOnWeb());
  } catch (error) {
    console.error(error);
    $("message").replaceChildren(make("span", { text: words.failed }), make("button", { text: words.retry, onclick: open }));
  }
}

// The server chose the language. The browser knows the country, which changes how money is written.
const own = navigator.languages?.find((code) => code.startsWith(language)) ?? navigator.language;
speak(inChat || own.startsWith(language) ? own : language);
clouds();
if (!still) requestAnimationFrame(animate);
new ResizeObserver(resize).observe($("scroll"));
addEventListener("keydown", (event) => event.key === "Escape" && (!$("clients").hidden ? $("clients").close() : chosen || !$("card").hidden ? close() : inside && enter(false)));
document.documentElement.style.setProperty("--bed-wide", BED.wide);
document.documentElement.style.setProperty("--bed-high", BED.high);
document.documentElement.style.setProperty("--table-wide", TABLE.label);
open();
