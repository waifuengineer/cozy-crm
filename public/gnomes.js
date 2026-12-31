// The gnomes that look after the garden. They only move and draw themselves: public/garden.js says which plants
// there are and what each one needs. Each thing they do is a generator, and each "yield" is one frame.
import { darker, hex } from "./pixels.js";

export const FRAME = 90; // milliseconds

// ---------- How they look ----------

const HAT = ["....r....", "....R....", "...RR....", "...RRR...", "..RRRR...", "..RRRRR..", ".RRRRRRr."];
const FACE = ["..SSSES..", "..SSSSNN.", "..WWWWW.."];
const BODY = [".BWWWWWB.", ".BBWWWBB.", ".BbYYYbB.", "..BBbBB.."];
const ARMS_UP = ["SBWWWWWBS", ".BBWWWBB.", "..bYYYb..", "..BBbBB.."];
const LEGS = { stand: ["..KK.KK.."], open: [".KK...KK."], shut: ["...KKK..."], sit: ["..BBBBKK."] };

const COLORS = {
  R: "#d8322c", r: "#a81f22", S: "#f3bd93", N: "#e08a72", E: "#2a1a20", Y: "#e9b949", K: "#4b2e22",
  h: "#8a5a34", H: "#b87a42", g: "#8d949e", G: "#c9d0d6", c: "#3f7f93", C: "#6db3c2", d: "#5fb8ea",
  l: "#3f8f3f", L: "#6cb743", P: "#c9633c", p: "#b04f2e", y: "#ffd257", o: "#ee7fa4", w: "#ffffff",
};
// The coat and the beard of each one
const CLOTHES = [["#3f6fb0", "#f4f1ea"], ["#3d8a5a", "#e2924a"], ["#8a55a8", "#d9d3cc"], ["#c98a2b", "#8a5a3c"], ["#2f8f96", "#f4e3b0"]];
const PALETTES = CLOTHES.map(([coat, beard]) =>
  Object.fromEntries(Object.entries({ ...COLORS, B: coat, W: beard }).map(([key, color]) => [key, hex(color)]).concat([["b", darker(hex(coat), 0.7)]])));

// What they hold. "at" is where the bottom left corner goes, from the middle of the gnome, as if it looked to the right.
const HELD = {
  can: { at: [4, 4], rows: [".hh....c", "hCCC..c.", "hCCCcc..", ".ccc...."] },
  rake: { at: [2, 0], rows: ["h.......", ".h......", "..h.....", "...h....", "....h...", ".....h..", "....gggg", "....g.g."] },
  shovel: { at: [2, 0], rows: ["h.......", ".h......", "..h.....", "...h....", "....h...", ".....hgg", "......gg"] },
  snow: { at: [3, 5], rows: [".....www", "hhhhhggw"] },
  axe: { at: [3, 8], rows: ["..GGg", "..GGg", "..h..", ".h...", "h...."] },
  chop: { at: [3, 3], rows: ["hhhhhgG", "....GGG"] },
  pot: { at: [-3, 15], rows: [".l.L.l.", ".LlLlL.", "..lLl..", ".PPPPP.", "..ppp..", "..ppp.."] },
  crate: { at: [-4, 15], rows: [".o.y.o.y.", "oyoLoyoyo", "HHHHHHHHH", "hhhhhhhhh", "HHHHHHHHH"] },
  seeds: { at: [-2, 16], rows: ["wwwww", "ooooo", "oLLLo", "ooloo", "ooooo"] },
  sack: { at: [-4, 15], rows: ["...h.h...", "...HhH...", "..HHHHH..", ".HHHLHHH.", ".HHLLLHH.", ".hHHHHHh."] },
  coin: { at: [-2, 17], rows: [".yyy.", "yYyyy", "yYyyy", ".yyy."] },
};
const SLEEP = ["www", "..w", ".w.", "www"];
const LIFTED = ["pot", "crate", "coin", "seeds", "sack"];

// Everything a gnome shows now, as [x, up, color]: pixels from the point where it stands.
function pixelsOf({ coat, turn, pose, hold, blink, frame, wet, worry, asleep }) {
  const colors = PALETTES[coat % PALETTES.length];
  const pixels = new Map();
  const put = (x, up, key) => pixels.set(`${x * turn} ${up}`, [x * turn, up, colors[key]]);
  const stamp = (rows, left, bottom) =>
    rows.forEach((row, i) => [...row].forEach((key, x) => key !== "." && put(left + x, bottom + rows.length - 1 - i, key)));

  const body = LIFTED.includes(hold) ? ARMS_UP : BODY;
  const face = asleep || blink ? FACE.map((row) => row.replace("E", "N")) : FACE;
  stamp([...HAT, ...face, ...body, ...LEGS[pose]], -4, 0);
  if (hold) stamp(HELD[hold].rows, ...HELD[hold].at);
  // A dark line around it, like everything else in the garden
  for (const [x, up] of [...pixels.values()]) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const key = `${x + dx} ${up + dy}`;
      if (!pixels.has(key)) pixels.set(key, [x + dx, up + dy, colors.E]);
    }
  }
  if (wet) for (let i = 0; i < 4; i++) put(12 + (i % 2), 7 - ((frame + i * 2) % 8), "d");
  if (worry) for (const up of [13, 12]) put(-6, up - (frame % 6 < 3 ? 0 : 1), "d");
  if (asleep) stamp(SLEEP, 5 + (frame % 16 < 8 ? 0 : 1), 13 + (frame % 16 < 8 ? 0 : 2));
  return pixels.values();
}

// ---------- What they do ----------

const pause = function* (frames) {
  for (let i = 0; i < frames; i++) yield;
};

// In a straight line. They look to the side they go.
function* go(gnome, [x, y, z = 0], speed) {
  const from = [gnome.x, gnome.y, gnome.z];
  const frames = Math.ceil(Math.hypot(x - from[0], y - from[1], z - from[2]) / speed);
  const side = x - y - (from[0] - from[1]);
  if (side) gnome.turn = Math.sign(side);
  for (let i = 1; i <= frames; i++) {
    const along = i / frames;
    gnome.x = from[0] + (x - from[0]) * along;
    gnome.y = from[1] + (y - from[1]) * along;
    // Up to a bed, or down from it, in one jump
    gnome.z = from[2] + (z - from[2]) * along + (z === from[2] ? 0 : Math.sin(along * Math.PI) * 9);
    gnome.pose = i % 4 < 2 ? "open" : "shut";
    yield;
  }
  gnome.pose = "stand";
}

// By the paths: along the lane, by the path that crosses them, and along the other lane.
function* walk(gnome, { spot, lane }, { cross }, speed = 2.5) {
  if (gnome.y !== gnome.lane) yield* go(gnome, [gnome.x, gnome.lane], speed);
  if (lane !== gnome.lane) {
    yield* go(gnome, [cross, gnome.lane], speed);
    yield* go(gnome, [cross, lane], speed);
  }
  gnome.lane = lane;
  yield* go(gnome, [spot[0], lane], speed);
  if (spot[1] !== lane) yield* go(gnome, spot, speed);
}

function* work(gnome, frames, each) {
  gnome.turn = 1; // the plant is always on that side
  for (let i = 0; i < frames; i++) {
    each(i);
    yield;
  }
  Object.assign(gnome, { hold: null, wet: false, worry: false, asleep: false, pose: "stand" });
}

const DOING = {
  water: (gnome) => () => Object.assign(gnome, { hold: "can", wet: true }),
  rake: (gnome) => (i) => Object.assign(gnome, { hold: "rake", pose: i % 8 < 4 ? "open" : "stand" }),
  shovel: (gnome) => (i) => Object.assign(gnome, { hold: i % 10 < 5 ? "shovel" : "snow" }),
  chop: (gnome) => (i) => Object.assign(gnome, { hold: i % 6 < 4 ? "axe" : "chop" }),
  worry: (gnome) => (i) => Object.assign(gnome, { worry: true, turn: i % 24 < 14 ? 1 : -1 }),
  rest: (gnome) => () => Object.assign(gnome, { pose: "sit" }),
  sleep: (gnome) => () => Object.assign(gnome, { pose: "sit", asleep: true }),
};
const doing = (gnome, what, frames) => work(gnome, frames, DOING[what](gnome));

function* cheer(gnome, hold = null) {
  const floor = gnome.z;
  gnome.hold = hold;
  for (let i = 0; i < 18; i++) {
    gnome.z = floor + [0, 2, 4, 4, 2, 0][i % 6];
    yield;
  }
  gnome.z = floor;
  gnome.hold = null;
}

// What each plant needs, from what the garden already knows. "soon" goes first: it is about to be charged.
export function choresOf(projects, today) {
  const week = new Date(Date.parse(today) + 7 * 86_400_000).toISOString().slice(0, 10);
  const needs = ({ look }) => (look.season === "dry" ? null : look.late ? "worry" : { green: "water", autumn: "rake", winter: "shovel" }[look.season]);
  return projects
    .map((project) => ({ id: project.id, what: needs(project), soon: Boolean(project.next_charge && project.next_charge <= week) }))
    .filter((chore) => chore.what);
}

// ---------- What happened while you were away ----------

const RUN = 9;

// How a plant looked before that happened. Null: there was nothing there yet.
export function lookBefore({ kind, from }, { place, look }) {
  if (kind === "won" || kind === "new") return null;
  if (kind === "grew") return { ...look, [place === "pot" ? "step" : "size"]: from };
  if (kind === "late") return { ...look, late: false };
  if (kind === "autumn" || (kind === "cancelled" && look.season === "dry")) return { ...look, season: "green" };
  if (kind === "winter") return { ...look, season: "autumn" };
  return look;
}

// ---------- All of them ----------

// "places" and "land" come from the scene. "next" gives numbers between 0 and 1.
export function gnomes({ count, places, chores, land, next = Math.random }) {
  const any = (list) => list[Math.floor(next() * list.length)];
  const placeOf = (id) => places.find((place) => place.id === id);
  const somewhere = () => {
    const lane = any(land.lanes);
    return { lane, spot: [land.from + next() * (land.to - land.from), lane, 0] };
  };
  const crew = Array.from({ length: count }, (_, coat) => {
    const { lane, spot } = somewhere();
    return { coat, x: spot[0], y: lane, z: 0, lane, turn: coat % 2 ? 1 : -1, pose: "stand", frame: Math.floor(next() * 40) };
  });
  const rested = { hold: null, wet: false, worry: false, asleep: false, hidden: false, pose: "stand", plant: null };

  // One thing after another, forever
  function* everyDay(gnome) {
    for (;;) {
      const open = chores.filter((chore) => !crew.some((other) => other.plant === chore.id));
      const soon = open.filter((chore) => chore.soon);
      const chore = next() < 0.75 && any(soon.length && next() < 0.6 ? soon : open);
      if (chore) {
        gnome.plant = chore.id;
        yield* walk(gnome, placeOf(chore.id), land);
        yield* doing(gnome, chore.what, 40 + Math.floor(next() * 40));
        yield* pause(4);
        gnome.plant = null;
      } else if (next() < 0.3) {
        yield* walk(gnome, land.door, land);
        gnome.hidden = true;
        yield* pause(30);
        gnome.hidden = false;
      } else {
        yield* walk(gnome, somewhere(), land);
        yield* doing(gnome, next() < 0.4 ? "sleep" : "rest", 60 + Math.floor(next() * 80));
      }
    }
  }

  // Acts one of the things that happened. "show" changes how its plant looks, "harvest" adds it to the crates,
  // and "machine" changes the seed machine: "full" goes from 0, as it was before, to 1, as it is now.
  function* act(gnome, { kind, clients }, place, look, { show, harvest, machine }) {
    const comeOut = (hold) => Object.assign(gnome, { x: land.door.spot[0], y: land.door.spot[1], z: 0, lane: land.door.lane, hold });
    if (kind === "finished") {
      gnome.hold = "crate";
      yield* walk(gnome, land.harvest, land, RUN);
      harvest();
      return yield* cheer(gnome);
    }
    if (kind === "contacts") {
      gnome.hold = "sack";
      yield* walk(gnome, land.machine, land, RUN);
      machine({ open: true, full: 0 });
      yield* pause(9);
      machine({ open: true, full: 0.5 });
      yield* pause(9);
      machine({ open: true, full: 1 });
      gnome.hold = null;
      yield* pause(6);
      machine({ open: false, full: 1 });
      return yield* cheer(gnome);
    }
    if (!place) {
      // It was lost: its pot goes out
      gnome.hold = "pot";
      yield* walk(gnome, land.door, land, RUN / 2);
      gnome.hidden = true;
      yield* pause(20);
      return;
    }
    if (kind === "new" && clients.length) {
      // Their seed was in the machine, since they were only a contact.
      gnome.hold = "coin";
      yield* walk(gnome, land.machine, land, RUN);
      yield* pause(8);
      gnome.hold = null;
      machine({ open: false, full: 1 });
      yield* pause(5);
      gnome.hold = "seeds";
      yield* pause(8);
    } else if (kind === "won" || kind === "new") comeOut("pot");
    yield* walk(gnome, place, land, RUN);
    gnome.hold = null;
    if (kind === "won" || kind === "new" || kind === "grew") {
      if (kind !== "grew") show({ ...look, season: "green", late: false, size: 1, step: Math.min(look.step, 1) });
      yield* doing(gnome, "water", 24);
      show(look);
      yield* cheer(gnome);
    } else if (kind === "payment") {
      yield* cheer(gnome, "coin");
    } else if (kind === "cancelled" && look.season === "dry") {
      yield* doing(gnome, "chop", 18);
      show(look);
    } else {
      yield* pause(3);
      show(look);
      yield* doing(gnome, { autumn: "rake", winter: "shovel" }[kind] ?? "worry", 50);
    }
  }

  for (const gnome of crew) gnome.task = everyDay(gnome);
  return {
    crew,
    telling: null, // the gnome that shows what happened. The page stops listening to it when it moves on
    step() {
      for (const gnome of crew) {
        gnome.frame++;
        gnome.blink = gnome.frame % 40 < 2;
        if (!gnome.task.next().done) continue;
        Object.assign(gnome, rested);
        gnome.task = everyDay(gnome);
      }
    },
    tell(event, look, changes) {
      const place = placeOf(event.project);
      const near = event.kind === "contacts" || (event.kind === "new" && event.clients.length) ? land.machine : place;
      const far = (gnome) => (gnome.plant && gnome.plant === event.project ? -1 : near ? Math.hypot(gnome.x - near.spot[0], gnome.y - near.spot[1]) : 0);
      const gnome = crew.reduce((best, other) => (far(other) < far(best) ? other : best));
      Object.assign(gnome, rested, { plant: event.project });
      gnome.task = act(gnome, event, place, look, changes);
      return (this.telling = gnome.task);
    },
    // For those who asked their device for less movement: each one at its chore, and still.
    settle() {
      crew.forEach((gnome, i) => {
        const chore = chores[Math.floor((i * chores.length) / crew.length)];
        if (!chore || i >= chores.length) return void (gnome.pose = "sit");
        [gnome.x, gnome.y, gnome.z] = placeOf(chore.id).spot;
        gnome.turn = 1;
        DOING[chore.what](gnome)(0);
      });
    },
    // "at" says where a point of the world is, and "depth" how near each pixel is, so the plants can cover them.
    paint(brush, { at, depth, width, height }) {
      for (const gnome of [...crew].sort((a, b) => a.x + a.y - b.x - b.y)) {
        if (gnome.hidden) continue;
        const [left, top] = at(gnome.x, gnome.y, gnome.z).map(Math.round);
        // On a bed they stand at its edge, so a big bush doesn't hide what they do.
        const near = gnome.x + gnome.y + gnome.z + (gnome.z ? 22 : 2);
        for (const [x, up, color] of pixelsOf(gnome)) {
          const [px, py] = [left + x, top - up];
          if (px < 0 || py < 0 || px >= width || py >= height || depth[py * width + px] > near + up) continue;
          brush.fillStyle = `rgb(${color})`;
          brush.fillRect(px, py, 1, 1);
        }
      }
    },
  };
}
