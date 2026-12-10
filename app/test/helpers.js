// Shared helpers: drive the store the way the 3D frame loop and the hook stream would.
import { useOffice, positions } from '../src/store.js';

export const S = () => useOffice.getState();

// finish every walk (what the 3D frame loop does), following any redirect
export function arriveAll() {
  for (let n = 0; n < 5; n++) {
    let moved = false;
    for (const [id, a] of Object.entries(S().agents)) {
      if (a.state === 'walking' && a.path.length) {
        const end = a.path.at(-1);
        positions[id].x = end[0]; positions[id].z = end[1];
        S().arrived(id);
        moved = true;
      }
    }
    if (!moved) return;
  }
}

export function where(id) {
  const a = S().agents[id];
  const p = positions[id];
  const seat = S().layout.desks[a.deskId]?.seat;
  return { state: a.state, atDesk: !!seat && p.x === seat[0] && p.z === seat[1] };
}
