// Save what this office has seen as a recording that the office (and the premium office) can
// play back: { title, recordedAt, project, events: [{ t, ev }] } with t in ms from the start.
// A recording holds your prompts, commands and file paths: share it only with people who may see them.
export function buildRecording(seen, { since = 0, project = '', team = null, t = Date.now() } = {}) {
  const picked = seen.filter((x) => x.ts >= since);
  const start = picked[0]?.ts ?? t;
  const when = new Date(start);
  return {
    title: `${project || 'Agent Office'} · ${when.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${when.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}`,
    recordedAt: when.toISOString(),
    project,
    events: [
      // the team first, so the recording plays with the same people and rooms anywhere
      ...(Array.isArray(team) && team.length ? [{ t: 0, ev: { hook: 'Team', team } }] : []),
      ...picked.map(({ ts, ev }) => {
        const { seq, ts: _ts, ...rest } = ev; // server bookkeeping, not part of the event
        return { t: ts - start, ev: rest };
      }),
    ],
  };
}

export function fileName(rec) {
  const d = new Date(rec.recordedAt);
  const pad = (n) => String(n).padStart(2, '0');
  const slug = (rec.project || 'office').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'office';
  return `agent-office-${slug}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
}

// A file picked by the user: is it a recording? Returns the recording or null.
export function parseRecording(text) {
  try {
    const d = JSON.parse(text);
    const events = Array.isArray(d) ? d : d?.events;
    if (!Array.isArray(events) || !events.length) return null;
    if (!events.every((x) => x && typeof x === 'object' && typeof x.t === 'number' && x.ev && typeof x.ev === 'object')) return null;
    return Array.isArray(d) ? { title: 'Recording', events } : d;
  } catch { return null; }
}

export function download(rec) {
  const blob = new Blob([JSON.stringify(rec)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(rec);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
