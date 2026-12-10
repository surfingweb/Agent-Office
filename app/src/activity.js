// "No activity for 6 min": an agent that should be busy (working or thinking) but has sent no
// event for a while. It may be a long build, or a hung command or a lost session: the label stays
// muted, and an agent waiting for you is never flagged.
export const STUCK_MS = 4 * 60_000;

const BUSY = new Set(['working', 'thinking']);
const busyState = (a) => (a.state === 'walking' ? a.after?.state : a.state);

// minutes without activity, or 0 when the agent is fine
export function quietMinutes(a, agents, t = Date.now(), mode = 'live') {
  if (mode !== 'live' || !a || !a.seenAt || a.needs || a.down || !BUSY.has(busyState(a))) return 0;
  const quiet = t - a.seenAt;
  if (quiet < STUCK_MS) return 0;
  // the main session waits while its sub-agents work, or while one of them waits for you
  if (a.id === 'manager' && Object.values(agents).some((o) => o.id !== 'manager' && ((o.needs && o.needs.kind !== 'input') || (o.seenAt && t - o.seenAt < STUCK_MS)))) return 0;
  return Math.floor(quiet / 60_000);
}
