// Grid A* over the floor plan, plus circle-vs-box collision for the player.
import { FLOOR, OBSTACLES, type Box } from './layout';

const CELL = 0.25;
const AGENT_R = 0.3;
const COLS = Math.round((FLOOR.maxX - FLOOR.minX) / CELL);
const ROWS = Math.round((FLOOR.maxZ - FLOOR.minZ) / CELL);
const blocked = new Uint8Array(COLS * ROWS);

for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    const x = FLOOR.minX + (c + 0.5) * CELL;
    const z = FLOOR.minZ + (r + 0.5) * CELL;
    if (OBSTACLES.some((b) => x > b.minX - AGENT_R && x < b.maxX + AGENT_R && z > b.minZ - AGENT_R && z < b.maxZ + AGENT_R)) blocked[r * COLS + c] = 1;
  }
}

export interface P { x: number; z: number; }

/** A walkable grid: 1 = blocked. */
export interface Grid { cols: number; rows: number; blocked: Uint8Array }

/** Min-heap of cell indices keyed by f; stale entries are skipped when popped (lazy deletion). */
class Heap {
  private idx: Int32Array;
  private key: Float64Array;
  size = 0;
  constructor(cap: number) { this.idx = new Int32Array(cap); this.key = new Float64Array(cap); }
  push(i: number, k: number) {
    if (this.size === this.idx.length) {
      const idx = new Int32Array(this.size * 2); idx.set(this.idx); this.idx = idx;
      const key = new Float64Array(this.size * 2); key.set(this.key); this.key = key;
    }
    let n = this.size++;
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (this.key[p]! <= k) break;
      this.idx[n] = this.idx[p]!; this.key[n] = this.key[p]!; n = p;
    }
    this.idx[n] = i; this.key[n] = k;
  }
  pop(): number {
    const top = this.idx[0]!;
    const li = this.idx[--this.size]!, lk = this.key[this.size]!;
    let n = 0;
    for (;;) {
      let c = 2 * n + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.key[c + 1]! < this.key[c]!) c++;
      if (this.key[c]! >= lk) break;
      this.idx[n] = this.idx[c]!; this.key[n] = this.key[c]!; n = c;
    }
    this.idx[n] = li; this.key[n] = lk;
    return top;
  }
}

/**
 * A* over a grid (8 directions, no corner cutting). Returns the cells from start to goal, or — when the goal
 * can't be reached — to the reachable cell closest to it. Never walks through a blocked cell.
 */
export function gridPath(grid: Grid, start: number, goal: number): number[] {
  const { cols, rows, blocked } = grid;
  const n = cols * rows;
  const free = (c: number, r: number) => c >= 0 && r >= 0 && c < cols && r < rows && !blocked[r * cols + c];
  const gc = goal % cols, gr = Math.floor(goal / cols);
  const h = (i: number) => Math.hypot((i % cols) - gc, Math.floor(i / cols) - gr);
  const g = new Float32Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const open = new Heap(Math.min(n, 1024));
  g[start] = 0;
  open.push(start, h(start));
  let best = start, bestH = h(start);
  let reached = start === goal;
  while (open.size && !reached) {
    const cur = open.pop();
    if (closed[cur]) continue; // a stale entry
    closed[cur] = 1;
    const hc = h(cur);
    if (hc < bestH) { best = cur; bestH = hc; }
    if (cur === goal) { reached = true; break; }
    const cc = cur % cols, cr = Math.floor(cur / cols);
    for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) {
      if (!dc && !dr) continue;
      const nc = cc + dc, nr = cr + dr;
      if (!free(nc, nr) || (dc && dr && (!free(cc + dc, cr) || !free(cc, cr + dr)))) continue;
      const ni = nr * cols + nc;
      if (closed[ni]) continue;
      const ng = g[cur]! + (dc && dr ? Math.SQRT2 : 1);
      if (ng < g[ni]!) {
        g[ni] = ng;
        came[ni] = cur;
        open.push(ni, ng + h(ni));
      }
    }
  }
  const end = reached ? goal : best;
  const cells: number[] = [];
  for (let i = end; i !== -1; i = came[i]!) cells.push(i);
  return cells.reverse();
}

/** The nearest free cell around (c, r), searching outwards up to `maxRad` rings. */
export function nearestFreeCell(grid: Grid, c: number, r: number, maxRad = 12): [number, number] {
  const free = (cc: number, rr: number) => cc >= 0 && rr >= 0 && cc < grid.cols && rr < grid.rows && !grid.blocked[rr * grid.cols + cc];
  if (free(c, r)) return [c, r];
  for (let rad = 1; rad < maxRad; rad++) {
    for (let dc = -rad; dc <= rad; dc++) for (let dr = -rad; dr <= rad; dr++) {
      if (Math.max(Math.abs(dc), Math.abs(dr)) === rad && free(c + dc, r + dr)) return [c + dc, r + dr];
    }
  }
  return [c, r];
}

const GRID: Grid = { cols: COLS, rows: ROWS, blocked };
const cellOf = (x: number, z: number) => [Math.min(COLS - 1, Math.max(0, Math.floor((x - FLOOR.minX) / CELL))), Math.min(ROWS - 1, Math.max(0, Math.floor((z - FLOOR.minZ) / CELL)))] as const;
const center = (c: number, r: number) => ({ x: FLOOR.minX + (c + 0.5) * CELL, z: FLOOR.minZ + (r + 0.5) * CELL });
const free = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS && !blocked[r * COLS + c];

function lineFree(a: P, b: P) {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (CELL * 0.5));
  for (let i = 0; i <= steps; i++) {
    const [c, r] = cellOf(a.x + ((b.x - a.x) * i) / steps, a.z + ((b.z - a.z) * i) / steps);
    if (!free(c, r)) return false;
  }
  return true;
}

/**
 * Walkable path from a to b (b itself is the last point, even if it sits next to furniture).
 * If b can't be reached, the path ends at the reachable spot closest to it instead of cutting through walls.
 */
export function findPath(a: P, b: P): P[] {
  const [sc, sr] = nearestFreeCell(GRID, ...cellOf(a.x, a.z));
  const [gc, gr] = nearestFreeCell(GRID, ...cellOf(b.x, b.z));
  const goal = gr * COLS + gc;
  const ids = gridPath(GRID, sr * COLS + sc, goal);
  const reached = ids.at(-1) === goal;
  const cells = ids.map((i) => center(i % COLS, Math.floor(i / COLS)));

  // String-pulling: keep only the corners we need.
  const path: P[] = [];
  let anchor: P = a;
  for (let i = 1; i < cells.length; i++) {
    if (!lineFree(anchor, cells[i]!)) {
      anchor = cells[i - 1]!;
      path.push(anchor);
    }
  }
  path.push(reached ? b : cells.at(-1) ?? a);
  return path;
}

/** Pushes a circle out of every box it overlaps. Returns the corrected position. */
export function collide(x: number, z: number, radius: number, boxes: Box[] = OBSTACLES): P {
  for (let pass = 0; pass < 2; pass++) {
    for (const b of boxes) {
      const nx = Math.max(b.minX, Math.min(x, b.maxX));
      const nz = Math.max(b.minZ, Math.min(z, b.maxZ));
      const dx = x - nx, dz = z - nz;
      const d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) {
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          x = nx + (dx / d) * radius;
          z = nz + (dz / d) * radius;
        } else {
          // Center is inside the box: push out along the shallowest axis.
          const pushes = [x - b.minX + radius, b.maxX - x + radius, z - b.minZ + radius, b.maxZ - z + radius];
          const m = Math.min(...pushes);
          if (m === pushes[0]) x = b.minX - radius;
          else if (m === pushes[1]) x = b.maxX + radius;
          else if (m === pushes[2]) z = b.minZ - radius;
          else z = b.maxZ + radius;
        }
      }
    }
  }
  return {
    x: Math.min(FLOOR.maxX - radius, Math.max(FLOOR.minX + radius, x)),
    z: Math.min(FLOOR.maxZ - radius, Math.max(FLOOR.minZ + radius, z)),
  };
}

/** True if the straight segment a→b crosses a full-height wall (used to keep the 3rd-person camera inside). */
export function segmentHitsBox(a: P, b: P, boxes: Box[]): number {
  let best = 1;
  for (const bx of boxes) {
    let t0 = 0, t1 = 1;
    const dx = b.x - a.x, dz = b.z - a.z;
    const clip = (p: number, q: number) => {
      if (p === 0) return q >= 0;
      const r = q / p;
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
      else { if (r < t0) return false; if (r < t1) t1 = r; }
      return true;
    };
    if (clip(-dx, a.x - bx.minX) && clip(dx, bx.maxX - a.x) && clip(-dz, a.z - bx.minZ) && clip(dz, bx.maxZ - a.z)) best = Math.min(best, t0);
  }
  return best;
}
