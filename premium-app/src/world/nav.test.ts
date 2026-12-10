import { describe, expect, it } from 'vitest';
import { findPath, gridPath, nearestFreeCell, type Grid } from './nav';
import { AGENT_IDS } from '../core/types';
import { COFFEE_SPOTS, GUEST_SEATS, MEETING_SEATS, OBSTACLES, PLAYER_SPAWN, SOC_SPOTS, SOFA_SEATS, WHITEBOARD_SPOT, deskSeat, visitSpot } from './layout';

/** '#' blocked, '.' free. */
function grid(rows: string[]): Grid {
  const cols = rows[0]!.length;
  const blocked = new Uint8Array(cols * rows.length);
  rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch === '#') blocked[y * cols + x] = 1; }));
  return { cols, rows: rows.length, blocked };
}
const at = (g: Grid, c: number, r: number) => r * g.cols + c;

describe('gridPath', () => {
  it('finds a path around a wall without stepping on blocked cells or cutting corners', () => {
    const g = grid([
      '.....',
      '.###.',
      '.#...',
      '.#.#.',
      '.....',
    ]);
    const path = gridPath(g, at(g, 0, 2), at(g, 2, 2));
    expect(path[0]).toBe(at(g, 0, 2));
    expect(path.at(-1)).toBe(at(g, 2, 2));
    for (const i of path) expect(g.blocked[i]).toBe(0);
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1]!, b = path[k]!;
      const dc = (b % g.cols) - (a % g.cols), dr = Math.floor(b / g.cols) - Math.floor(a / g.cols);
      expect(Math.max(Math.abs(dc), Math.abs(dr))).toBe(1);
      if (dc && dr) { // diagonal: both side cells must be free
        expect(g.blocked[a + dc]).toBe(0);
        expect(g.blocked[a + dr * g.cols]).toBe(0);
      }
    }
  });

  it('stops at the reachable cell closest to an unreachable goal', () => {
    const g = grid([
      '...#...',
      '...#.x.',
      '...#...',
    ]);
    const goal = at(g, 5, 1);
    const path = gridPath(g, at(g, 0, 1), goal);
    expect(path.at(-1)).not.toBe(goal);
    expect(path.at(-1)).toBe(at(g, 2, 1));
    for (const i of path) expect(g.blocked[i]).toBe(0);
  });

  it('start === goal is a one-cell path', () => {
    const g = grid(['...']);
    expect(gridPath(g, 1, 1)).toEqual([1]);
  });

  it('nearestFreeCell steps off a blocked cell', () => {
    const g = grid(['###', '#..', '###']);
    expect(nearestFreeCell(g, 0, 0)).toEqual([1, 1]);
  });
});

describe('findPath on the office floor plan', () => {
  const inBox = (p: { x: number; z: number }) => OBSTACLES.some((b) => p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ);

  it('ends at the goal and its corners avoid furniture', () => {
    const a = { x: PLAYER_SPAWN.x, z: PLAYER_SPAWN.z }, b = { x: WHITEBOARD_SPOT.x, z: WHITEBOARD_SPOT.z };
    const path = findPath(a, b);
    expect(path.length).toBeGreaterThan(0);
    for (const p of path.slice(0, -1)) expect(inBox(p)).toBe(false);
    expect(path.at(-1)).toEqual(b);
  });

  it('never ends inside furniture, even for a goal it cannot reach', () => {
    const a = { x: PLAYER_SPAWN.x, z: PLAYER_SPAWN.z };
    for (const b of [{ x: -4.6, z: 13 }, { x: 29.5, z: 14.5 }]) {
      for (const p of findPath(a, b)) expect(inBox(p)).toBe(false);
    }
  });

  it('reaches every seat and spot agents are sent to (so nobody stops short of a chair)', () => {
    const spots = [
      ...AGENT_IDS.flatMap((id) => [deskSeat(id), visitSpot(id)]),
      ...MEETING_SEATS, ...GUEST_SEATS, ...COFFEE_SPOTS, ...SOC_SPOTS, ...SOFA_SEATS, WHITEBOARD_SPOT,
    ];
    for (const from of [PLAYER_SPAWN, deskSeat('developer')]) {
      for (const s of spots) expect(findPath(from, s).at(-1)).toEqual(s);
    }
  });
});
