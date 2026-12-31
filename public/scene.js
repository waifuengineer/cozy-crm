// The garden and the greenhouse, drawn from the list of projects. It only draws: what each plant is comes
// already decided from src/worth.ts.
import { darker, hex, Picture, random, speckled } from "./pixels.js";

const colors = (...list) => list.map(hex);

const LEAVES = {
  tree: colors("#1d4a33", "#27693a", "#3f8f3f", "#6cb743", "#a3da58"),
  bush: colors("#12482f", "#1b7040", "#2f9a4c", "#5cc25a", "#a6ea80"),
  autumn: colors("#7d2c14", "#b84a15", "#e0701b", "#f49f2b", "#ffd05c"),
  dry: colors("#54431f", "#7a6830", "#a08e46", "#beac62", "#d9cb88"),
};
const SNOW = colors("#a9bfd4", "#c9dae8", "#e4eef6", "#f8fcff", "#ffffff");
const BARK = hex("#6a4230");
const DEAD = hex("#8c7f78");

const grass = speckled(hex("#7cb552"), [hex("#69a146"), 0.16], [hex("#93c766"), 0.1]);
const sand = speckled(hex("#d2b98d"), [hex("#bfa474"), 0.18], [hex("#e2cda6"), 0.14]);
const soil = speckled(hex("#65452f"), [hex("#523624"), 0.2], [hex("#7b573c"), 0.12]);
const snowySoil = speckled(hex("#e9f1f8"), [hex("#cfdde9"), 0.2], [hex("#65452f"), 0.1]);
const land = speckled(hex("#b98463"), [hex("#a87353"), 0.2], [hex("#cb9a78"), 0.12]);
const floor = speckled(hex("#c57a59"), [hex("#b46a4a"), 0.18], [hex("#d6906e"), 0.12]);
const flat = (color) => () => color;
const wood = (color) => ({ top: speckled(color, [darker(color, 0.9), 0.15]), left: speckled(darker(color, 0.78), [darker(color, 0.7), 0.15]), right: flat(darker(color, 0.58)) });

const PLANK = hex("#a8703f");
const POST = hex("#93592f");
const FRAME = { top: flat(hex("#f4f2fa")), left: flat(hex("#dcd9e8")), right: flat(hex("#b9b5ca")) };
const WALL = { top: flat(hex("#b9bdca")), left: flat(hex("#969bad")), right: flat(hex("#6f7488")) };
const GLASS = hex("#d6f1f4");
const CLAY = hex("#b04f2e");

// Sizes, in pixels.
export const BED = { wide: 58, deep: 28, high: 15 };
const STEP = { x: 68, y: 58 };
const ROW = 4; // beds in a row, with the path in the middle
const PATH = 20;
const EDGE = 16;
const BACK = 112; // the greenhouse and the harvest
const WIDE = EDGE * 2 + STEP.x * ROW + PATH - (STEP.x - BED.wide);

const bedAt = (i) => {
  const column = i % ROW;
  return [EDGE + column * STEP.x + (column >= ROW / 2 ? PATH : 0), BACK + Math.floor(i / ROW) * STEP.y + 18];
};

// Where the gnomes walk: the path at the back, and the grass in front of each row of beds.
const laneOf = (row) => BACK + 61 + row * STEP.y;

// Numbers for "what was drawn here". Projects start at 100.
const GROUND = 1;
const THINGS = 2;
export const GREENHOUSE = 3;
export const HARVEST = 4;
export const MACHINE = 5;
const FIRST = 100;

// ---------- Plants ----------

const TREES = [
  { trunk: 9, ball: 8, thick: 3 },
  { trunk: 13, ball: 12, thick: 4 },
  { trunk: 18, ball: 17, thick: 5 },
  { trunk: 24, ball: 22, thick: 7 },
];
const BUSHES = [6, 9, 12.5, 16];

// Draws a plant standing at a point. "look" is { kind, size, season, late }, or null when nothing is planted yet.
function plant(picture, x, y, z, look, seed) {
  if (!look) return;
  const next = random(seed);
  if (look.season === "dry") return trunk(picture, x, y, z, look, next);
  const shades = look.late ? LEAVES.dry : look.season === "autumn" ? LEAVES.autumn : LEAVES[look.kind];
  const droop = look.late ? 0.72 : 1;

  if (look.kind === "tree") {
    const { trunk, ball, thick } = TREES[look.size - 1];
    picture.line([x, y, z], [x, y, z + trunk + 2], BARK, thick);
    if (look.season === "winter" && !look.late) return branches(picture, x, y, z + trunk - 1, ball, next, BARK, true);
    const top = z + trunk + ball * 0.75 * droop;
    picture.ball(x, y, top, ball, ball * droop, shades, next);
    if (look.size > 1) {
      picture.ball(x + ball * 0.5, y - ball * 0.4, top - ball * 0.25, ball * 0.7, ball * 0.62 * droop, shades, next);
      picture.ball(x - ball * 0.45, y + ball * 0.5, top - ball * 0.3, ball * 0.66, ball * 0.6 * droop, shades, next);
    }
  } else {
    const ball = BUSHES[look.size - 1];
    if (look.season === "winter" && !look.late) return branches(picture, x, y, z, ball, next, BARK, true);
    const high = ball * 0.85 * droop;
    picture.ball(x, y, z + high * 0.75, ball, high, shades, next);
    if (look.size > 1) {
      picture.ball(x + ball * 0.6, y - ball * 0.1, z + high * 0.5, ball * 0.66, high * 0.66, shades, next);
      picture.ball(x - ball * 0.5, y + ball * 0.35, z + high * 0.45, ball * 0.62, high * 0.6, shades, next);
    }
    if (look.season === "green" && !look.late) flowers(picture, x, y, z + high * 0.75, ball, high, next);
  }
}

// White dots on the side of the ball that can be seen.
function flowers(picture, x, y, z, ball, high, next) {
  for (let i = 0; i < ball; i++) {
    const turn = next() * Math.PI * 0.9 - Math.PI * 0.2;
    const up = next() * 0.9;
    const around = Math.sqrt(1 - up * up) * 1.12;
    picture.dot(x + Math.cos(turn) * around * ball, y + Math.sin(turn) * around * ball, z + up * high * 1.12, hex(next() < 0.7 ? "#f6ffe9" : "#ffd9e4"));
  }
}

function branches(picture, x, y, z, size, next, color, snow) {
  const grow = (from, turn, length, depth) => {
    const to = [from[0] + Math.cos(turn) * length * 0.55, from[1] - Math.cos(turn) * length * 0.55, from[2] + Math.abs(Math.sin(turn)) * length];
    picture.line(from, to, color, depth > 1 ? 2 : 1);
    if (snow) for (let i = 2; i < length; i += 2) picture.dot(...from.map((value, k) => value + ((to[k] - value) * i) / length + (k === 2 ? 1.5 : 0.6)), SNOW[3]);
    if (depth) for (const side of [-0.55, 0.5]) grow(to, turn + side + (next() - 0.5) * 0.3, length * 0.66, depth - 1);
  };
  for (const turn of [0.5, 1.15, 1.75, 2.5]) grow([x, y, z], turn + (next() - 0.5) * 0.2, size * 0.85, size > 9 ? 2 : 1);
}

// What stays of a project that was cancelled.
function trunk(picture, x, y, z, { size }, next) {
  const high = 7 + size * 2;
  const thick = 5 + size;
  picture.line([x, y, z], [x, y, z + high], DEAD, thick);
  for (let i = 0; i < thick; i++) picture.dot(x + i / 2 - thick / 4, y - i / 2 + thick / 4, z + high + 1 + (i % 2), hex("#b8aaa0"));
  picture.line([x + 1, y - 1, z + high * 0.6], [x + 7, y - 6, z + high * 0.9], DEAD, 2);
  picture.line([x - 1, y + 3, z + 1], [x - 9, y + 5, z + 2 + next() * 2], darker(DEAD), 2);
  picture.line([x + 4, y + 5, z + 1], [x + 11, y + 2, z + 1], DEAD, 2);
}

function sprout(picture, x, y, z, next, leaves = LEAVES.bush) {
  for (let i = 0; i < 3; i++) picture.dot(x + i - 1, y - i + 1, z + 1 + (i % 2) + next(), leaves[3 + (i % 2)]);
}

// A pot with a plant that grows as the sale moves on: 1 is a lead, 4 is a negotiation.
function pot(picture, x, y, z, { step, late }, seed) {
  const next = random(seed);
  const shades = late ? LEAVES.dry : LEAVES.bush;
  const clay = { top: flat(hex("#5a3a28")), left: speckled(CLAY, [darker(CLAY, 0.9), 0.2]), right: flat(darker(CLAY, 0.7)) };
  picture.box(x - 4, y - 4, z, 8, 8, 6, clay);
  picture.box(x - 5, y - 5, z + 6, 10, 10, 3, { ...clay, left: flat(hex("#c9633c")) });
  const top = z + 9;
  const high = (4 + step * 2.5) * (late ? 0.7 : 1);
  picture.line([x, y, top], [x, y, top + high], shades[1], 1);
  for (let i = 0; i < 1 + step; i++) {
    const up = late ? 0.45 : 0.55 + (i / (1 + step)) * 0.5;
    const side = i % 2 ? 1 : -1;
    const reach = 2.4 + next() * 1.6;
    const lift = late ? 0.5 : 1;
    picture.ball(x + side * reach, y - side * reach, top + high * up + lift, 2 + step * 0.35, 1.7 + step * 0.3, shades, next, 0.2);
  }
  if (step === 4 && !late) picture.ball(x + 0.5, y + 0.5, top + high + 2, 2.4, 2.4, colors("#c24b7a", "#e0709a", "#f59dbb", "#ffd0df", "#fff0f5"), next, 0.1);
}

// ---------- The garden ----------

// "beds" are { id, look }. Returns the picture and where everything is, for the labels, the taps and the gnomes.
// "machine" is { seeds, open }: how many packets it shows, and if someone is refilling it.
export function drawGarden({ beds, pots = 0, finished = 0, machine = {} }) {
  const rows = Math.max(2, Math.ceil(beds.length / ROW));
  const free = beds.length >= rows * ROW ? 2 : 0; // when it is full, there is new land next to it
  const deep = BACK + rows * STEP.y + 14;
  const strip = free ? 50 : 0;
  const picture = new Picture(WIDE, deep + strip, 74, 26);
  const next = random("garden");

  // Ground
  picture.draw(GROUND, false);
  picture.box(0, 0, -14, WIDE, deep, 14, {
    top: grass,
    left: speckled(hex("#4c8a3f"), [hex("#3d7436"), 0.25]),
    right: speckled(hex("#3a6f38"), [hex("#2f5d30"), 0.25]),
  });
  const across = EDGE + STEP.x * 2 - 6;
  const strips = [[0, BACK - 6, WIDE, 13], [across, BACK - 6, PATH - 4, deep - BACK + 6]];
  for (const [x, y, wide, long] of strips) picture.shape([[x, y, 0.2], [x + wide, y, 0.2], [x + wide, y + long, 0.2], [x, y + long, 0.2]], sand);
  if (strip) {
    const from = across + PATH - 4;
    picture.box(from - 4, deep, -14, WIDE - from + 4, strip, 14, { top: land, left: speckled(hex("#8f5b3f"), [hex("#7d4c33"), 0.25]), right: speckled(hex("#744630"), [hex("#643a27"), 0.25]) });
  }
  // Tufts, stones and little flowers, where there is only grass
  for (let i = 0; i < (WIDE * deep) / 420; i++) {
    const [x, y] = [6 + next() * (WIDE - 12), 6 + next() * (deep - 12)];
    if ([...strips, [HOUSE.x + HOUSE.wide + 10, HOUSE.y + 40, 34, 30]].some(([left, top, wide, long]) => x > left - 3 && x < left + wide + 3 && y > top - 3 && y < top + long + 3)) continue;
    const kind = next();
    if (kind < 0.7) for (let k = 0; k < 3; k++) picture.dot(x + k, y - k, 1 + (k % 2) * 2, hex("#4f8a3a"));
    else if (kind < 0.92) {
      picture.dot(x, y, 1, hex("#4f8a3a"));
      picture.dot(x, y, 2.5, hex(["#fff3b0", "#ffffff", "#ffb3c7", "#ffd257"][Math.floor(next() * 4)]));
    } else picture.box(x, y, 0, 4, 3, 3, { top: flat(hex("#c3c8cf")), left: flat(hex("#9aa1ab")), right: flat(hex("#7b828d")) });
  }

  picture.draw(THINGS);
  fence(picture, 2, 2, WIDE - 2, 2);
  fence(picture, 2, 2, 2, deep - 2);
  fence(picture, 2, deep - 3, across - 4, deep - 3);
  if (!free) fence(picture, across + PATH, deep - 3, WIDE - 2, deep - 3);
  fence(picture, WIDE - 3, 2, WIDE - 3, BACK - 12);
  fence(picture, WIDE - 3, BACK + 12, WIDE - 3, deep - 2);

  // Beds, from the back to the front
  const places = beds.map(({ id, look }, i) => {
    const [x, y] = bedAt(i);
    const owner = FIRST + i;
    picture.draw(THINGS);
    bed(picture, x, y, look, random(id));
    picture.draw(owner);
    const [px, py] = [x + BED.wide / 2, y + BED.deep / 2 - 1];
    plant(picture, px, py, BED.high, look, id);
    return {
      id, owner, label: picture.at(x, y + BED.deep, BED.high), plant: picture.at(px, py, BED.high),
      spot: [x + 8, y + BED.deep - 4, BED.high], lane: laneOf(Math.floor(i / ROW)),
    };
  });
  // The rest of the last row
  const spots = [];
  for (let i = beds.length; i < rows * ROW; i++) spots.push(bedAt(i));
  if (free) for (const column of [2, 3]) spots.push([EDGE + column * STEP.x + PATH, deep + 10]);
  picture.draw(GROUND, false);
  for (const [x, y] of spots) dashes(picture, x, y);

  picture.draw(HARVEST);
  const harvest = harvestCorner(picture, finished);
  greenhouse(picture, pots);
  const shop = seedMachine(picture, HOUSE.x + HOUSE.wide + 14, HOUSE.y + HOUSE.deep - SHOP.deep, machine);
  // What belongs to a bed is also the bed, so tapping the wood works too.
  picture.finish();
  return {
    ...result(picture),
    places: places.map((place) => ({ ...place, top: topOf(picture, place.owner) })),
    free: spots.map(([x, y]) => picture.at(x + BED.wide / 2, y + BED.deep / 2)),
    greenhouse: picture.at(HOUSE.x + HOUSE.wide / 2, HOUSE.y + HOUSE.deep / 2, HOUSE.wall + HOUSE.roof),
    harvest,
    machine: shop.label,
    land: {
      lanes: [BACK, ...Array.from({ length: rows }, (_, row) => laneOf(row))],
      cross: across + 8,
      from: 14,
      to: WIDE - 14,
      door: { spot: [HOUSE.x + 55, HOUSE.y + HOUSE.deep + 5, 0], lane: BACK },
      harvest: { spot: [WIDE - 84, 62, 0], lane: BACK },
      machine: { spot: shop.spot, lane: BACK },
    },
  };
}

const result = (picture) => {
  const { width, height, colors, owner, depth } = picture;
  return { width, height, pixels: colors, owner, depth, at: (...point) => picture.at(...point) };
};

// The highest pixel of a plant, to put the "!" on it.
function topOf({ owner, width, height }, wanted) {
  for (let i = 0; i < width * height; i++) if (owner[i] === wanted) return Math.floor(i / width);
  return 0;
}

function fence(picture, x1, y1, x2, y2) {
  const length = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
  if (length < 8) return;
  const count = Math.max(1, Math.round(length / 24));
  const along = (i) => [x1 + ((x2 - x1) * i) / count, y1 + ((y2 - y1) * i) / count];
  const rail = wood(PLANK);
  for (const z of [5, 10]) picture.box(Math.min(x1, x2), Math.min(y1, y2), z, Math.abs(x2 - x1) || 1.5, Math.abs(y2 - y1) || 1.5, 2, rail);
  for (let i = 0; i <= count; i++) {
    const [x, y] = along(i);
    picture.box(x - 1.5, y - 1.5, 0, 4, 4, 14, wood(POST));
  }
}

function bed(picture, x, y, look, next) {
  const { wide, deep, high } = BED;
  picture.box(x, y, 0, wide, deep, high, wood(PLANK));
  const inside = look?.season === "winter" && !look.late ? snowySoil : soil;
  picture.shape([[x + 3, y + 3, high + 0.1], [x + wide - 3, y + 3, high + 0.1], [x + wide - 3, y + deep - 3, high + 0.1], [x + 3, y + deep - 3, high + 0.1]], inside);
  if (!look) return;
  if (look.season === "green" && !look.late) {
    for (const [dx, dy] of [[8, 8], [12, 19], [46, 9], [50, 18]]) if (next() < 0.7) sprout(picture, x + dx, y + dy, high, next);
  }
  if (look.season === "autumn" || (look.late && look.season !== "dry")) {
    const fallen = look.late ? LEAVES.dry : LEAVES.autumn;
    for (let i = 0; i < 10 + look.size * 5; i++) {
      const [px, py, color] = [x + 5 + next() * (wide - 10), y + 5 + next() * (deep - 10), fallen[1 + Math.floor(next() * 4)]];
      picture.dot(px, py, high + 0.5, color);
      picture.dot(px + 1, py, high + 0.5, color);
    }
  }
}

function dashes(picture, x, y) {
  const white = hex("#fff6e6");
  const corners = [[x, y], [x + BED.wide, y], [x + BED.wide, y + BED.deep], [x, y + BED.deep]];
  corners.forEach(([x1, y1], i) => {
    const [x2, y2] = corners[(i + 1) % 4];
    const length = Math.abs(x2 - x1) + Math.abs(y2 - y1);
    for (let step = 0; step < length; step += 0.5) if (step % 8 < 4.5) picture.dot(x1 + ((x2 - x1) * step) / length, y1 + ((y2 - y1) * step) / length, 0.6, white);
  });
}

// One crate of flowers for each finished project, up to six, and a sign.
function harvestCorner(picture, finished) {
  const [x, y] = [WIDE - 92, 34];
  const next = random("harvest");
  const spots = [[24, 0, 0], [44, 4, 0], [30, 22, 0], [52, 26, 0], [40, 12, 11], [14, 30, 0]];
  for (const [dx, dy, z] of spots.slice(0, finished)) {
    picture.box(x + dx, y + dy, z, 16, 14, 11, wood(PLANK));
    const petals = [colors("#a8325f", "#d2527f", "#ee7fa4", "#ffb3c9", "#ffe1ea"), colors("#a35a10", "#cf7d15", "#f0a421", "#ffc94d", "#ffe89a"), colors("#99350f", "#c9521a", "#ea7a2e", "#ff9f55", "#ffcf9e")][Math.floor(next() * 3)];
    for (let i = 0; i < 5; i++) picture.ball(x + dx + 3 + next() * 10, y + dy + 3 + next() * 8, z + 12 + next() * 2, 2.6, 2.4, petals, next, 0.1);
    for (let i = 0; i < 4; i++) picture.dot(x + dx + 2 + next() * 12, y + dy + 12, z + 12, LEAVES.bush[2 + Math.floor(next() * 2)]);
  }
  return sign(picture, x + 2, y + 14);
}

function sign(picture, x, y) {
  picture.box(x + 6, y, 0, 3, 3, 12, wood(POST));
  picture.box(x, y + 1, 11, 16, 3, 11, wood(PLANK));
  return picture.at(x + 8, y + 4, 17);
}

// ---------- The seed machine ----------

const SHOP = { wide: 21, deep: 13, high: 33 };
const PACKETS = ["#ee7fa4", "#6cb743", "#ffc94d", "#8fc7f2", "#ff9f55", "#c79be8"].map(hex);
export const MOST_SEEDS = 12; // the packets that fit behind the glass

// Every client that isn't planted yet is a packet of seeds. It looks to the front, towards Y.
function seedMachine(picture, x, y, { seeds = 0, open = false }) {
  const front = y + SHOP.deep;
  // A flat piece on the front: from one side to the other, and from the floor up.
  const piece = (left, right, low, high, color, out = 0.3) =>
    picture.shape([[x + left, front, high], [x + right, front, high], [x + right, front, low], [x + left, front, low]], flat(color), 1, out);
  const yellow = hex("#f0b53a");
  picture.draw(MACHINE);
  picture.box(x, y, 0, SHOP.wide, SHOP.deep, SHOP.high, { top: flat(hex("#ffd879")), left: speckled(yellow, [darker(yellow, 0.92), 0.15]), right: flat(darker(yellow, 0.66)) });
  piece(2, 16, 12, 30, open ? hex("#1d2a33") : hex("#35505c"));
  for (let i = 0; i < Math.min(seeds, MOST_SEEDS); i++) {
    const [left, low] = [3 + (i % 4) * 3.2, 25 - Math.floor(i / 4) * 5.6];
    piece(left, left + 2.4, low, low + 4, PACKETS[(i * 5 + Math.floor(i / 4)) % PACKETS.length], 0.6);
    piece(left, left + 2.4, low + 3, low + 4, hex("#fff5dc"), 0.7);
  }
  for (const low of [18.6, 24.2]) piece(2, 16, low, low + 0.8, hex("#93592f"), 0.5);
  // The slot for the coins, its light, and where the seeds come out
  piece(17, 20, 20, 27, hex("#fff5dc"));
  piece(18, 19, 22, 26, hex("#2a1a20"), 0.6);
  piece(17.4, 19.6, 14, 16.5, hex(open ? "#d8322c" : "#6cb743"), 0.6);
  piece(4, 14, 3, 8, hex("#2a1a20"));
  piece(4, 14, 7, 8, darker(yellow, 0.7), 0.6);
  // The door, open towards whoever refills it
  if (open) picture.shape([[x + 1, front, 31], [x + 1, front + 11, 31], [x + 1, front + 11, 11], [x + 1, front, 11]], (px, py) => ((px + py * 2) % 9 < 2 ? hex("#ffffff") : GLASS), 1, 0.4);
  else for (let i = 0; i < 9; i++) picture.dot(x + 4 + i * 0.6, front, 28 - i, hex("#a9d4dc"));
  // A sprout on top, so it is clear what it sells
  const [sx, sy] = [x + SHOP.wide / 2, y + SHOP.deep / 2];
  picture.line([sx, sy, SHOP.high], [sx, sy, SHOP.high + 6], LEAVES.bush[1], 2);
  const next = random("machine");
  for (const side of [1, -1]) picture.ball(sx + side * 3, sy - side * 3, SHOP.high + 7, 3.4, 2.6, LEAVES.bush, next, 0.12);
  return { label: picture.at(sx, sy, SHOP.high + 10), spot: [x + 12, front + 8, 0] };
}

// ---------- The greenhouse, from outside ----------

const HOUSE = { x: 26, y: 20, wide: 118, deep: 62, wall: 26, roof: 22 };

function greenhouse(picture, pots) {
  const { x, y, wide, deep, wall, roof } = HOUSE;
  const [x2, y2] = [x + wide, y + deep];
  const ridge = y + deep / 2;
  picture.draw(GREENHOUSE);
  picture.shape([[x, y, 0.3], [x2, y, 0.3], [x2, y2, 0.3], [x, y2, 0.3]], floor);
  // Tables with pots inside. Only some: the real ones are in the greenhouse view.
  let left = Math.min(pots, 12);
  for (let row = 0; row < 3; row++) {
    const ty = y + 9 + row * 18;
    picture.box(x + 8, ty, 5, wide - 18, 9, 3, wood(PLANK));
    for (let i = 0; i < 4 && left > 0; i++, left--) smallPot(picture, x + 18 + i * 27, ty + 4, 8, `pot ${row} ${i}`);
  }
  // Low wall, posts and beams
  for (const [bx, by, bw, bd] of [[x, y2 - 2, wide, 2], [x2 - 2, y, 2, deep]]) picture.box(bx, by, 0, bw, bd, 8, WALL);
  const pane = 23.6;
  const beam = (from, to) => picture.line(from, to, hex("#efedf7"), 2);
  for (let i = 0; i <= 5; i++) {
    const px = x + i * pane;
    picture.box(px - 1, y2 - 2, 8, 2, 2, wall - 8, FRAME);
    beam([px, y2, wall], [px, ridge, wall + roof]);
    beam([px, y, wall], [px, ridge, wall + roof]);
  }
  for (const py of [y, y + deep / 3, y + (deep * 2) / 3, y2 - 2]) picture.box(x2 - 2, py, 8, 2, 2, wall - 8 + (py > y && py < y2 - 2 ? roof * 0.64 : 0), FRAME);
  picture.box(x, y2 - 2, wall, wide, 2, 2, FRAME);
  picture.box(x2 - 2, y, wall, 2, deep, 2, FRAME);
  beam([x, ridge, wall + roof], [x2, ridge, wall + roof]);
  beam([x2, y2, wall], [x2, ridge, wall + roof]);
  beam([x2, y, wall], [x2, ridge, wall + roof]);
  // Glass, last, because everything else shows through
  const tint = (alpha, corners) => picture.shape(corners, (px, py) => ((px - py * 2) % 46 < 5 ? hex("#ffffff") : GLASS), alpha, 0.5);
  tint(0.2, [[x, y2, wall], [x2, y2, wall], [x2, y2, 8], [x, y2, 8]]);
  tint(0.32, [[x2, y2, wall], [x2, y, wall], [x2, y, 8], [x2, y2, 8]]);
  tint(0.32, [[x2, y2, wall], [x2, ridge, wall + roof], [x2, y, wall]]);
  tint(0.26, [[x, y2, wall], [x2, y2, wall], [x2, ridge, wall + roof], [x, ridge, wall + roof]]);
  // The door
  picture.box(x + 48, y2 - 1, 0, 14, 2, 21, { top: flat(hex("#c98a4d")), left: speckled(hex("#b87a42"), [hex("#a66c38"), 0.2]), right: flat(hex("#7d5029")) });
  picture.dot(x + 59, y2 + 1.4, 10, hex("#ffe08a"));
}

function smallPot(picture, x, y, z, seed) {
  const next = random(seed);
  picture.box(x - 3, y - 3, z, 6, 6, 5, { top: flat(hex("#5a3a28")), left: flat(CLAY), right: flat(darker(CLAY, 0.7)) });
  picture.ball(x, y, z + 8, 3.4, 3.6, LEAVES.bush, next, 0.2);
}

// ---------- The greenhouse, from inside ----------

export const TABLE = { long: 3, gap: 64, label: 58, step: 50, deep: 17, high: 13 };
const aisleOf = (row) => 16 + row * TABLE.step + TABLE.deep + 15;

// "pots" are { id, look: { step, late } }.
export function drawGreenhouse(pots, machine = {}) {
  const rows = Math.max(3, Math.ceil(pots.length / TABLE.long));
  const tables = TABLE.long * TABLE.gap + 10; // how long they are
  const wide = tables + 56; // with room for the seed machine at the end
  const deep = rows * TABLE.step + 26;
  const wall = 46;
  const picture = new Picture(wide, deep, wall + 8, 20);
  picture.draw(GROUND, false);
  picture.box(0, 0, -10, wide, deep, 10, { top: floor, left: speckled(hex("#8f4d35"), [hex("#7f4029"), 0.25]), right: speckled(hex("#743a26"), [hex("#66301e"), 0.25]) });
  // The two walls at the back
  picture.shape([[0, 0, 0.1], [wide, 0, 0.1], [wide, 0, 11], [0, 0, 11]], WALL.left);
  picture.shape([[0, 0, 0.1], [0, deep, 0.1], [0, deep, 11], [0, 0, 11]], WALL.right);
  const sky = (light) => (x, y) => ((x + y * 2) % 58 < 7 ? hex("#e4f7f6") : light);
  picture.shape([[0, 0, 11], [wide, 0, 11], [wide, 0, wall], [0, 0, wall]], sky(hex("#a9dbd8")));
  picture.shape([[0, 0, 11], [0, deep, 11], [0, deep, wall], [0, 0, wall]], sky(hex("#8ec9c9")));
  for (const z of [11, 28, wall - 2]) {
    picture.box(0, 0, z, wide, 1.5, 2, FRAME);
    picture.box(0, 0, z, 1.5, deep, 2, FRAME);
  }
  for (let x = 0; x <= wide; x += wide / 5) picture.box(Math.min(x, wide - 2), 0, 11, 2, 2, wall - 9, FRAME);
  for (let y = 0; y <= deep; y += deep / Math.round(deep / 38)) picture.box(0, Math.min(y, deep - 2), 11, 2, 2, wall - 9, FRAME);

  const places = [];
  for (let row = 0; row < rows; row++) {
    const y = 16 + row * TABLE.step;
    picture.draw(THINGS);
    for (const x of [16, tables + 2]) for (const back of [0, TABLE.deep - 3]) picture.box(x, y + back, 0, 3, 3, TABLE.high - 7, wood(POST));
    picture.box(12, y, TABLE.high - 7, tables, TABLE.deep, 7, wood(PLANK));
    for (let column = 0; column < TABLE.long; column++) {
      const i = row * TABLE.long + column;
      if (i >= pots.length) break;
      const x = 12 + (column + 0.5) * TABLE.gap;
      picture.draw(FIRST + i);
      if (pots[i].look) pot(picture, x, y + TABLE.deep / 2 - 1, TABLE.high, pots[i].look, pots[i].id);
      places.push({
        id: pots[i].id, owner: FIRST + i, label: picture.at(x - TABLE.label / 2, y + TABLE.deep, TABLE.high), plant: picture.at(x, y + TABLE.deep / 2, TABLE.high),
        spot: [x - 14, y + TABLE.deep - 4, TABLE.high], lane: aisleOf(row),
      });
    }
  }
  const shop = seedMachine(picture, tables + 25, 4, machine);
  picture.finish();
  return {
    ...result(picture),
    places: places.map((place) => ({ ...place, top: topOf(picture, place.owner) })),
    machine: shop.label,
    land: {
      lanes: Array.from({ length: rows }, (_, row) => aisleOf(row)),
      cross: tables + 24,
      from: 14,
      to: wide - 10,
      door: { spot: [tables + 24, deep - 4, 0], lane: aisleOf(rows - 1) },
      machine: { spot: shop.spot, lane: aisleOf(0) },
    },
  };
}
