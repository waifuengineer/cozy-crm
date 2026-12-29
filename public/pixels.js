// A tiny pixel art renderer. It draws boxes and rough balls in isometric view into a plain array of pixels,
// so the same code runs in the browser and in the tests.
//
// X goes down to the right, Y goes down to the left, Z goes up, and one unit is one pixel.

export const hex = (text) => [parseInt(text.slice(1, 3), 16), parseInt(text.slice(3, 5), 16), parseInt(text.slice(5, 7), 16)];

// Random numbers that are always the same for the same words, so a plant looks the same every day.
export function random(seed) {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

// Between 0 and 1, always the same for the same pixel.
function grain(x, y) {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

const OUTLINE = hex("#2a1a20");
const LIGHT = [0.28, 0.5, 0.82];

export class Picture {
  // The world goes from 0 to "wide" in X and from 0 to "deep" in Y. "sky" is the room above for tall things.
  constructor(wide, deep, sky, below = 24, margin = 6) {
    this.width = Math.ceil(wide + deep + margin * 2);
    this.height = Math.ceil((wide + deep) / 2 + sky + below);
    this.left = deep + margin;
    this.top = sky;
    this.colors = new Uint8ClampedArray(this.width * this.height * 4);
    this.depth = new Float32Array(this.width * this.height).fill(-Infinity);
    this.owner = new Uint16Array(this.width * this.height); // what was drawn on each pixel
    this.outlined = new Set();
    this.current = 0;
  }

  // Everything drawn after this belongs to that number. With an outline, it gets a dark line around it.
  draw(owner, outline = true) {
    this.current = owner;
    if (outline) this.outlined.add(owner);
  }

  // Where a point of the world falls in the picture.
  at(x, y, z = 0) {
    return [this.left + x - y, this.top + (x + y) / 2 - z];
  }

  dot(x, y, z, color, alpha = 1) {
    const [left, top] = this.at(x, y, z);
    this.pixel(Math.round(left), Math.round(top), x + y + z, color, alpha);
  }

  pixel(left, top, depth, color, alpha = 1) {
    if (left < 0 || top < 0 || left >= this.width || top >= this.height) return;
    const i = top * this.width + left;
    if (depth < this.depth[i]) return;
    const c = i * 4;
    if (alpha < 1) {
      // Glass: what is behind shows through, and whatever is in front of it still covers it.
      for (let k = 0; k < 3; k++) this.colors[c + k] += (color[k] - this.colors[c + k]) * alpha;
      this.colors[c + 3] = Math.max(this.colors[c + 3], alpha * 255);
      return;
    }
    this.depth[i] = depth;
    this.owner[i] = this.current;
    this.colors[c] = color[0];
    this.colors[c + 1] = color[1];
    this.colors[c + 2] = color[2];
    this.colors[c + 3] = 255;
  }

  // A flat shape with three or more corners. "paint" says the color of each pixel.
  shape(corners, paint, alpha = 1, nearer = 0) {
    const points = corners.map(([x, y, z]) => [...this.at(x, y, z), x + y + z + nearer]);
    for (let i = 1; i < points.length - 1; i++) this.#triangle(points[0], points[i], points[i + 1], paint, alpha);
  }

  #triangle([ax, ay, az], [bx, by, bz], [cx, cy, cz], paint, alpha) {
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-6) return;
    const right = Math.min(this.width - 1, Math.ceil(Math.max(ax, bx, cx)));
    const bottom = Math.min(this.height - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= bottom; y++) {
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x <= right; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const b = ((px - ax) * (cy - ay) - (py - ay) * (cx - ax)) / area;
        const c = ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) / area;
        // The shared side of two triangles belongs to only one of them, or glass would show a line.
        if (b < 0 || c < 0 || b + c > 1) continue;
        this.pixel(x, y, az + (bz - az) * b + (cz - az) * c, paint(x, y), alpha);
      }
    }
  }

  // Only the three sides that can be seen: the top, the left one (towards Y) and the right one (towards X).
  box(x, y, z, wide, deep, high, { top, left, right }) {
    const [x2, y2, z2] = [x + wide, y + deep, z + high];
    if (left) this.shape([[x, y2, z2], [x2, y2, z2], [x2, y2, z], [x, y2, z]], left);
    if (right) this.shape([[x2, y2, z2], [x2, y, z2], [x2, y, z], [x2, y2, z]], right);
    if (top) this.shape([[x, y, z2], [x2, y, z2], [x2, y2, z2], [x, y2, z2]], top);
  }

  // A line of thick pixels between two points.
  line(from, to, color, thick = 1) {
    const steps = Math.ceil(Math.max(...from.map((value, i) => Math.abs(to[i] - value))) * 1.5) + 1;
    for (let i = 0; i <= steps; i++) {
      const [left, top] = this.at(...from.map((value, k) => value + ((to[k] - value) * i) / steps));
      const depth = from.reduce((sum, value, k) => sum + value + ((to[k] - value) * i) / steps, 0);
      for (let dx = 0; dx < thick; dx++) this.pixel(Math.round(left - thick / 2 + dx), Math.round(top), depth + 1, dx < thick / 2 ? color : darker(color));
    }
  }

  // A rough ball made of flat faces: leaves. "shades" go from dark to light.
  ball(x, y, z, radius, high, shades, next, rough = 0.16) {
    const bumps = BALL.points.map(() => 1 - rough + next() * rough * 2);
    const points = BALL.points.map(([px, py, pz], i) => [x + px * radius * bumps[i], y + py * radius * bumps[i], z + pz * high * bumps[i]]);
    for (const face of BALL.faces) {
      const [a, b, c] = face.map((i) => points[i]);
      const u = b.map((value, k) => value - a[k]);
      const v = c.map((value, k) => value - a[k]);
      const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (normal[0] + normal[1] + normal[2] <= 0) continue; // it looks away
      const length = Math.hypot(...normal) || 1;
      const light = (normal[0] * LIGHT[0] + normal[1] * LIGHT[1] + normal[2] * LIGHT[2]) / length;
      const shade = (light * 0.95 - 0.06) * shades.length + (next() - 0.5) * 1.5;
      this.shape([a, b, c], (px, py) => shades[Math.max(0, Math.min(shades.length - 1, Math.floor(shade + (grain(px, py) - 0.5) * 0.7)))]);
    }
  }

  // Dark lines around the things that have one, and around the whole picture.
  finish() {
    const { width, height, owner, depth } = this;
    const lines = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const empty = depth[i] === -Infinity;
        for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1]) {
          if (j < 0 || depth[j] === -Infinity) continue;
          if (empty || (owner[j] !== owner[i] && this.outlined.has(owner[j]) && depth[j] > depth[i])) {
            lines.push(i);
            break;
          }
        }
      }
    }
    for (const i of lines) {
      if (depth[i] === -Infinity && this.colors[i * 4 + 3]) continue; // glass against the sky
      this.colors.set([...OUTLINE, 255], i * 4);
    }
    return this;
  }
}

export const darker = (color, by = 0.8) => color.map((value) => Math.round(value * by));

// Mostly one color, with specks of others.
export function speckled(base, ...specks) {
  return (x, y) => {
    let left = grain(x, y);
    for (const [color, share] of specks) {
      if (left < share) return color;
      left -= share;
    }
    return base;
  };
}

// A ball of 80 faces: an icosahedron with each face cut in four.
const BALL = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  const points = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  const faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  const middles = new Map();
  const middle = (a, b) => {
    const key = a < b ? `${a} ${b}` : `${b} ${a}`;
    if (!middles.has(key)) middles.set(key, points.push(points[a].map((value, k) => (value + points[b][k]) / 2)) - 1);
    return middles.get(key);
  };
  const cut = faces.flatMap(([a, b, c]) => {
    const [ab, bc, ca] = [middle(a, b), middle(b, c), middle(c, a)];
    return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]];
  });
  return { faces: cut, points: points.map((point) => point.map((value) => value / Math.hypot(...point))) };
})();
