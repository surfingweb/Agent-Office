// Recent events of one office, kept in memory only (nothing is written to disk).
//  - A page that loads or reconnects gets them, so it shows what happened before it opened:
//    who is waiting for you, today's timeline, stats.
//  - /summary condenses them for the "All offices" overview.
import crypto from 'node:crypto';

// hooks that are state, not history: the Snapshot already carries them
const NOT_HISTORY = new Set(['Snapshot', 'Team', 'Settings', 'Service', 'Prefs']);

export function makeHistory({ max = 3000, maxBytes = 3_000_000, maxAgeMs = 12 * 3600_000, now = () => Date.now() } = {}) {
  const boot = crypto.randomBytes(6).toString('hex'); // a restarted server has a new one
  let seq = 0;
  let bytes = 0;
  const items = []; // { seq, ts, ev, size }

  function trim() {
    const oldest = now() - maxAgeMs;
    while (items.length && (items.length > max || bytes > maxBytes || items[0].ts < oldest)) bytes -= items.shift().size;
  }

  return {
    boot,
    get seq() { return seq; },
    // Stamps the event (ts, seq) in place. Returns true when it was kept.
    add(ev) {
      if (typeof ev.ts !== 'number' || !Number.isFinite(ev.ts)) ev.ts = now();
      ev.seq = ++seq;
      if (NOT_HISTORY.has(ev.hook)) return false;
      const size = JSON.stringify(ev).length;
      items.push({ seq: ev.seq, ts: ev.ts, ev, size });
      bytes += size;
      trim();
      return true;
    },
    // Events after `after` (a seq from this boot), or all of them.
    since(after) {
      trim();
      const n = Number(after);
      return items.filter((it) => !(Number.isFinite(n) && n > 0) || it.seq > n).map((it) => it.ev);
    },
    get size() { return items.length; },
  };
}

const WAIT_TYPES = { permission_prompt: 'approval', elicitation_dialog: 'question', elicitation_url_dialog: 'question', agent_needs_input: 'question' };
const BAD_SEV = new Set(['moderate', 'major', 'critical']);
const BAD_LEVEL = new Set(['error']);
const short = (s, n) => { s = typeof s === 'string' ? s.trim() : ''; return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// What the "All offices" card of one office shows. Pure: events in, summary out.
export function summarize(events, { now = Date.now(), services = [] } = {}) {
  const sessions = new Map(); // session -> { busy, waiting, prompt, at }
  const recent = new Set();
  let lastEventAt = 0;
  let errors = 0;
  for (const e of events) {
    const at = e.ts ?? 0;
    lastEventAt = Math.max(lastEventAt, at);
    const sid = e.session_id || '-';
    const s = sessions.get(sid) ?? { busy: false, waiting: null, prompt: '', at: 0 };
    sessions.set(sid, s);
    s.at = at;
    const hook = e.hook;
    if (hook === 'Notification') {
      const kind = WAIT_TYPES[e.notification_type] ?? (!e.notification_type && /permission/i.test(e.message || '') ? 'approval' : null);
      if (kind) s.waiting = { kind, text: short(e.message || e.title, 120), at };
      continue;
    }
    if (hook === 'UserPromptSubmit' && /^\s*<(task-notification|agent-message)\b/.test(e.prompt || '')) continue;
    if (['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'UserPromptSubmit', 'Stop', 'StopFailure', 'SessionStart', 'SessionEnd', 'SubagentStop'].includes(hook)) {
      s.waiting = null;
    }
    if (hook === 'UserPromptSubmit') { s.busy = true; s.prompt = short(e.prompt, 90); }
    if (hook === 'Stop' || hook === 'StopFailure' || hook === 'SessionEnd') s.busy = false;
    if (hook === 'PreToolUse' || hook === 'SubagentStart') s.busy = true;
    if (now - at < 10 * 60_000 && (hook === 'PreToolUse' || hook === 'SubagentStart')) {
      const who = typeof e.agent_type === 'string' && e.agent_type ? e.agent_type.split(':').pop() : 'manager';
      recent.add(who);
      if (hook === 'PreToolUse' && (e.tool === 'Task' || e.tool === 'Agent' || e.tool_name === 'Task' || e.tool_name === 'Agent')) {
        const sub = (e.input ?? e.tool_input)?.subagent_type;
        if (typeof sub === 'string' && sub) recent.add(sub.split(':').pop());
      }
    }
    if (now - at < 3600_000) {
      if (hook === 'PostToolUseFailure' && !e.is_interrupt) errors++;
      else if (hook === 'StopFailure') errors++;
      else if (hook === 'Log' && (BAD_SEV.has(e.severity) || BAD_LEVEL.has(e.level))) errors++;
    }
  }
  const list = [...sessions.values()];
  const waiting = list.filter((s) => s.waiting).map((s) => s.waiting).sort((a, b) => b.at - a.at);
  const busy = list.filter((s) => s.busy && !s.waiting);
  const prompt = busy.sort((a, b) => b.at - a.at)[0]?.prompt || '';
  const down = services.filter((s) => ['down', 'unhealthy', 'restarting'].includes(s?.state)).length;
  return { lastEventAt: lastEventAt || null, busy: busy.length, waiting, errors, active: [...recent].sort(), prompt, servicesDown: down };
}
