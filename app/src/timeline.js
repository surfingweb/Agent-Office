// The timeline and the per-agent stats, from the store's marks: { agent, ts, kind, text }.
// kind: 'tool' | 'prompt' | 'error' | 'needs' | 'done'

// Two pieces of work closer than this are one stretch of work
export const GAP_MS = 2 * 60_000;
// A stretch with a single event still shows (and counts) as a short one
const MIN_SPAN = 20_000;

// Stretches of work of one agent, oldest first: [{ start, end, n }]
export function segments(marks, agent, { gap = GAP_MS, from = -Infinity } = {}) {
  const out = [];
  for (const m of marks) {
    if (m.agent !== agent || m.ts < from || m.kind === 'needs') continue;
    const last = out.at(-1);
    if (last && m.ts - last.end <= gap) { last.end = Math.max(last.end, m.ts); last.n++; }
    else out.push({ start: m.ts, end: m.ts, n: 1 });
  }
  return out;
}

export const startOfDay = (t) => new Date(t).setHours(0, 0, 0, 0);

// The range the timeline shows: the last `span` ms, or since midnight for 'today'
export function rangeFor(span, t = Date.now()) {
  if (span === 'today') return [Math.min(startOfDay(t), t - 3600_000), t];
  return [t - span, t];
}

// Agents with something on the timeline in [from, to], most recently active first
export function timelineRows(marks, from, to) {
  const last = new Map();
  for (const m of marks) if (m.ts >= from && m.ts <= to) last.set(m.agent, Math.max(last.get(m.agent) ?? 0, m.ts));
  return [...last.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

// What an agent did since `from` (default: midnight)
export function statsFor(marks, a, { from, t = Date.now() } = {}) {
  from ??= startOfDay(t);
  let tools = 0, errors = 0, done = 0, asked = 0;
  for (const m of marks) {
    if (m.agent !== a.id || m.ts < from) continue;
    if (m.kind === 'tool') tools++;
    else if (m.kind === 'error') errors++;
    else if (m.kind === 'done') done++;
    else if (m.kind === 'needs') asked++;
  }
  const activeMs = segments(marks, a.id, { from }).reduce((n, s) => n + Math.max(MIN_SPAN, s.end - s.start), 0);
  return { activeMs, tools, errors, done, asked, files: Object.keys(a.changed ?? {}).length };
}

export function duration(ms) {
  const m = Math.round(ms / 60_000);
  if (m < 1) return '<1m';
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

// The feed entry closest in time to ts (feed is newest first). Returns its index or -1.
export function nearestEntry(rows, ts) {
  let best = -1, bestD = Infinity;
  rows.forEach((r, i) => {
    if (typeof r.ts !== 'number') return;
    const d = Math.abs(r.ts - ts);
    if (d < bestD) { best = i; bestD = d; }
  });
  return best;
}
