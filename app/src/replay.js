// Replays a recorded session: feeds events from a { events: [{ t, ev }] } recording to
// handleEvent with their timing. At the end it waits a little and starts over.
// A recording comes from ?replay=<url> (or window.__AO_REPLAY), or from a file you open.
import { useOffice } from './store.js';
import { handleEvent } from './live.js';

let token = 0;

export function replayUrl() {
  try {
    return new URLSearchParams(location.search).get('replay') || window.__AO_REPLAY || null;
  } catch {
    return window.__AO_REPLAY || null;
  }
}

export async function startReplay(url) {
  const my = ++token;
  const S = useOffice.getState;
  S().setConn('connecting');
  let data;
  try {
    data = await (await fetch(url)).json();
  } catch {
    if (my === token) S().setConn('error');
    return;
  }
  if (my === token) await play(data, my);
}

// Plays a recording already loaded (a file the user opened)
export function playRecording(data) {
  const my = ++token;
  return play(data, my);
}

async function play(data, my) {
  const S = useOffice.getState;
  const events = data.events ?? data;
  const info = { title: data.title || 'Recording', recordedAt: data.recordedAt, total: events.length, at: 0 };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  while (my === token) {
    S().setMode('live');
    // a recording that starts with its team plays with exactly those people
    const first = events[0]?.ev;
    if (first?.hook === 'Team' && Array.isArray(first.team)) S().setTeam(first.team, { replace: true });
    S().setConn('replay');
    useOffice.setState({ replayInfo: { ...info, at: 0 } });
    if (data.project) useOffice.setState({ project: data.project });
    await wait(800);
    let prev = 0;
    for (let i = 0; i < events.length && my === token; i++) {
      const { t, ev } = events[i];
      // real gaps are very short: stretch them so agents have time to walk
      const gap = Math.min(3200, Math.max(450, (t - prev) * 1.6));
      prev = t;
      await wait(gap);
      if (my !== token) return;
      try { handleEvent(ev); } catch (err) { console.warn(err); }
      useOffice.setState({ replayInfo: { ...S().replayInfo, at: i + 1 } });
    }
    await wait(9000);
  }
}

export function stopReplay() { token++; }
