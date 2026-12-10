import { describe, it, expect } from 'vitest';
import { findPath } from '../src/pathfinding.js';
import { buildLayout } from '../src/layout.js';
import { normTeam, DEFAULT_TEAM } from '../src/store.js';

const grid = (W, H, blocked) => ({ W, H, isFree: (x, z) => x >= 0 && z >= 0 && x < W && z < H && !blocked(x, z) });
const adjacent = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) === 1;

describe('findPath', () => {
  it('finds a connected path of free cells in the real office', () => {
    const L = buildLayout(normTeam(DEFAULT_TEAM));
    const start = L.desks.backend.seat;
    const goal = L.lounge.spots[0];
    const path = findPath(L, start, goal);
    expect(path.at(-1)).toEqual(goal);
    let prev = start;
    for (const c of path) { expect(adjacent(prev, c)).toBe(true); prev = c; }
    for (const c of path.slice(0, -1)) expect(L.isFree(...c)).toBe(true);
  });

  it('goes around a wall and never cuts its corner', () => {
    const L = grid(5, 5, (x, z) => x === 2 && z < 4);
    const path = findPath(L, [0, 0], [4, 0]);
    expect(path.at(-1)).toEqual([4, 0]);
    expect(path.some(([x, z]) => z === 4)).toBe(true);
    let prev = [0, 0];
    for (const c of path) {
      const [dx, dz] = [c[0] - prev[0], c[1] - prev[1]];
      if (dx && dz) expect(L.isFree(prev[0] + dx, prev[1]) && L.isFree(prev[0], prev[1] + dz)).toBe(true);
      prev = c;
    }
  });

  it('an unreachable goal: walks to the closest point, then the goal', () => {
    const L = grid(7, 5, (x) => x === 3); // a full wall
    const path = findPath(L, [0, 2], [6, 2]);
    expect(path.at(-1)).toEqual([6, 2]);
    expect(path.at(-2)).toEqual([2, 2]);
  });

  it('start equals goal', () => {
    const L = grid(3, 3, () => false);
    expect(findPath(L, [1, 1], [1, 1])).toEqual([[1, 1]]);
  });
});
