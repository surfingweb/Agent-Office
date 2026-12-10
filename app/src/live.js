// Live mode: turns events from Claude Code hooks, Docker, terminals and log files into
// agent actions.
import { useOffice, applySharedPrefs, setPrefsBase } from './store.js';
import { at, now } from './clock.js';
import { fromLegacy, isLevel, severityOf } from './severity.js';
import { tr } from './i18n.js';
import { personName } from './crew.js';
import { str, obj, num } from './safe.js';

// Served by the office server itself: use that address. Opened from the Vite dev server (5173)
// or from a file: look for the server on 127.0.0.1 / localhost, ports 4777…4790.
const served = !(location.port === '5173' || location.protocol === 'file:');
export let SERVER = served ? location.origin : 'http://127.0.0.1:4777';
let resolving = null;
export function resolveServer() {
  if (served) return Promise.resolve(SERVER);
  resolving ??= (async () => {
    const bases = [];
    for (let p = 4777; p <= 4790; p++) for (const h of ['127.0.0.1', 'localhost']) bases.push(`http://${h}:${p}`);
    const found = await new Promise((resolve) => {
      let left = bases.length;
      for (const b of bases) {
        fetch(`${b}/health`, { signal: AbortSignal.timeout(1200) })
          .then((r) => r.json()).then((j) => (j?.name === 'agent-office' ? resolve(b) : --left || resolve(null)))
          .catch(() => --left || resolve(null));
      }
    });
    resolving = null;
    if (found) SERVER = found;
    return SERVER;
  })();
  return resolving;
}
// Forget an in-flight scan, so the next resolveServer() looks again (the server may have moved).
export function resetServer() { resolving = null; }
const S = () => useOffice.getState();
const SPAWN_TOOLS = new Set(['Task', 'Agent']);
const short = (s, n = 60) => { s = str(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const base = (p) => (p ? p.split(/[\\/]/).pop() : '');
const firstLine = (s) => str(s).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2).join(' · ');

function describe(tool, input = {}) {
  const f = (k) => str(input[k]);
  if (f('file_path')) return `${tool} ${base(f('file_path'))}`;
  if (f('command')) return `${tool} ${short(f('command'), 48)}`;
  if (f('pattern')) return `${tool} "${short(f('pattern'), 30)}"`;
  if (f('url')) return `${tool} ${short(f('url'), 40)}`;
  if (f('query')) return `${tool} "${short(f('query'), 36)}"`;
  return tool || tr('action');
}

// Plugin agents arrive as "agent-office:backend"; in the office they are "backend"
const norm = (n) => { n = str(n); return n ? n.split(':').pop() : ''; };

// Hook events come from outside: give the fields the handlers read a safe type, so one odd
// event (a number as a prompt, an object as a name) cannot break a render later.
const TEXT_FIELDS = ['hook', 'hook_event_name', 'tool', 'tool_name', 'prompt', 'text', 'name', 'detail', 'error', 'stderr',
  'agent', 'agent_type', 'session_id', 'tool_use_id', 'source', 'key', 'project', 'message', 'title', 'notification_type'];
function cleanEvent(raw) {
  const e = { ...raw };
  for (const k of TEXT_FIELDS) if (k in e) e[k] = str(e[k]);
  if ('input' in e) e.input = obj(e.input);
  if ('tool_input' in e) e.tool_input = obj(e.tool_input);
  if ('count' in e) e.count = num(e.count);
  return e;
}

// Tool calls that started and have not finished: { id, agent, tool, session }. When Claude asks for
// permission, the agent with the matching open call is the one waiting (the Notification itself
// does not say which agent it is).
let openCalls = [];
let openSeq = 0;
function openCall(e, agent, tool) {
  openCalls.push({ id: e.tool_use_id || `#${++openSeq}`, agent, tool, session: e.session_id });
  if (openCalls.length > 200) openCalls.shift();
}
function closeCall(e, agent, tool) {
  let i = e.tool_use_id ? openCalls.findIndex((c) => c.id === e.tool_use_id) : -1;
  if (i < 0) i = openCalls.findIndex((c) => c.agent === agent && c.tool === tool && sameSession(e)(c));
  if (i >= 0) openCalls.splice(i, 1);
}
// Which agent a Notification is about. { who, unsure } — unsure = how many agents it could be.
export function waiterFor(e, fallback) {
  const mine = openCalls.filter(sameSession(e));
  const text = str(e.message);
  const named = mine.filter((c) => c.tool && new RegExp(`\\b${c.tool.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text));
  const pool = named.length ? named : mine;
  const agents = [...new Set(pool.map((c) => c.agent))];
  if (!agents.length) return { who: fallback, unsure: 0 };
  // the newest open call is the most likely one to be blocked
  return { who: pool.at(-1).agent, unsure: agents.length > 1 ? agents.length : 0 };
}
export const _resetOpenCalls = () => { openCalls = []; };

// This agent did something just now (see activity.js)
const touch = (id) => { const a = id && S().agents[id]; if (a && a.seenAt !== now()) S().patch(id, { seenAt: now() }); };

let running = []; // started sub-agents (fallback when agent_type is missing): { id, agent, session, async }
// Several sessions (e.g. Claude Code and Codex) write to one office: the fallback stays within a session.
const sameSession = (e) => (r) => !e.session_id || !r.session || r.session === e.session_id;
const lastOf = (e, list = running) => list.filter(sameSession(e)).at(-1);
// a background sub-agent always sends agent_type; the fallback is only for foreground ones
const actorOf = (e) => norm(e.agent_type) || lastOf(e, running.filter((r) => !r.async))?.agent || 'manager';

// Claude's Notification types that mean "a person must act now". idle_prompt is the quiet
// "your turn" (about a minute after an answer); every other type is only logged.
export const NEEDS_KIND = {
  permission_prompt: 'approval',
  elicitation_dialog: 'question',
  elicitation_url_dialog: 'question',
  agent_needs_input: 'question',
  idle_prompt: 'input',
};
const NEEDS_DONE = new Set(['elicitation_complete', 'elicitation_response']);
// events that end any wait in their session, whoever was waiting
const SESSION_RESET = new Set(['UserPromptSubmit', 'Stop', 'StopFailure', 'SessionStart', 'SessionEnd']);
// events that show one agent is moving again (its own wait is over)
const ACTOR_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'SubagentStop']);

function clearWaits(e, hook) {
  const agents = S().agents;
  const sameSess = (a) => !e.session_id || !a.needs.session || a.needs.session === e.session_id;
  if (SESSION_RESET.has(hook)) {
    for (const a of Object.values(agents)) if (a.needs && sameSess(a)) S().clearNeeds(a.id);
    return;
  }
  if (!ACTOR_EVENTS.has(hook)) return;
  // the agent this event belongs to (a sub-agent spawn is the caller's own tool call)
  const who = hook === 'SubagentStop' ? (norm(e.agent_type) || lastOf(e)?.agent) : actorOf(e);
  const a = who && agents[who];
  if (a?.needs && sameSess(a)) S().clearNeeds(who);
}

function startSub(agent, task) {
  const s = S();
  s.ensureAgent(agent);
  const a = S().agents[agent];
  S().patch(agent, { activeAt: now(), seenAt: now() });
  if (a.dest === 'desk' && (a.state === 'working' || (a.state === 'walking' && a.after?.state === 'working'))) return;
  S().patch(agent, { task });
  S().goToDesk(agent, { state: 'working' });
  S().log(agent, tr('Took a task: {task}', { task }));
}

function finishSub(agent) {
  const s = S();
  if (!s.agents[agent]) return;
  s.log(agent, tr('✓ Task done'));
  s.say(agent, tr('Done!'), 2500, 'ok');
  s.patch(agent, { task: '' });
  s.mark(agent, 'done', tr('Task done'));
  const finishedAt = now();
  // go rest, unless the agent was given new work in the meantime
  setTimeout(() => { const a = S().agents[agent]; if (a && a.activeAt <= finishedAt) S().goToLounge(agent); }, 1200);
}

export function handleEvent(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const e = cleanEvent(raw);
  const s = S();
  const hook = e.hook ?? e.hook_event_name;
  const tool = e.tool ?? e.tool_name;
  const input = e.input ?? e.tool_input ?? {};
  // Which tool the event came from. The CLAUDE / CODEX tag appears only once Codex has been seen,
  // so a Claude-only office looks exactly as before.
  const src = e.source === 'codex' ? 'codex' : 'claude';
  if (src === 'codex' && !useOffice.getState().codexSeen) useOffice.setState({ codexSeen: true });
  const mark = (id) => { const a = id && S().agents[id]; if (a && a.source !== src) S().patch(id, { source: src }); };

  if (hook !== 'Notification') clearWaits(e, hook);

  switch (hook) {
    case 'Notification': {
      const type = e.notification_type;
      const { who, unsure } = waiterFor(e, actorOf(e));
      const text = short(e.message || e.title, 120);
      if (NEEDS_DONE.has(type)) { const a = S().agents[who]; if (a?.needs?.kind === 'question') s.clearNeeds(who); break; }
      const kind = NEEDS_KIND[type]
        // older Claude versions send no type: a permission message still counts
        ?? (!type && /permission/i.test(text) ? 'approval' : null);
      if (!kind) { if (text) { s.ensureAgent(who); s.log(who, text, 'info', 'Claude'); } break; }
      mark(who);
      s.setNeeds(who, { kind, text, session: e.session_id, unsure: kind === 'approval' ? unsure : 0 });
      touch(who);
      break;
    }
    case 'Team': {
      if (Array.isArray(e.team)) s.setTeam(e.team);
      break;
    }
    case 'Settings': {
      if (e.severity && typeof e.severity === 'object') s.setServerSeverity(e.severity);
      break;
    }
    case 'Snapshot': {
      // Sent on every (re)connect. The first one of a session sets the team up exactly as the
      // project has it; later ones (after a reconnect) only merge, so nobody is reset.
      if (e.severity && typeof e.severity === 'object') s.setServerSeverity(e.severity);
      if (e.project) useOffice.setState({ project: e.project });
      const key = `${SERVER}|${e.project}`;
      const first = snapKey !== key;
      snapKey = key;
      if (Array.isArray(e.team)) s.setTeam(e.team, first ? { replace: true } : {});
      if (Array.isArray(e.services)) for (const sv of e.services) S().setService(sv);
      replayLogs(e.logs); // servers before 1.9 send recent logs instead of a history
      if (e.prefs) applySharedPrefs(e.prefs);
      // History this page has already handled (same server run, seq not newer) is skipped: a
      // reconnect must never replay events twice
      const sameRun = typeof e.boot === 'string' && e.boot === lastBoot;
      const seenUpTo = sameRun ? lastSeq : 0;
      if (typeof e.boot === 'string') { lastBoot = e.boot; lastSeq = Math.max(seenUpTo, num(e.seq) ?? 0); }
      if (Array.isArray(e.history)) catchUp(seenUpTo ? e.history.filter((h) => !(typeof h?.seq === 'number' && h.seq <= seenUpTo)) : e.history);
      break;
    }
    case 'Prefs': applySharedPrefs(e.prefs); break;
    case 'Service': s.setService(e); break;
    case 'Log': {
      const id = norm(e.agent) || 'devops';
      s.ensureAgent(id);
      // newer servers send `severity`; older ones only `level`
      const sev = isLevel(e.severity) ? e.severity : fromLegacy(e.level);
      if (sev === 'info') S().log(id, e.text, 'info', e.source, { key: e.key || null, count: e.count });
      else S().alert(id, sev, short(e.text, 110), e.source, { key: e.key || null, count: e.count });
      break;
    }
    case 'SessionStart': {
      // forget only this session's sub-agents; another session may still be running
      running = running.filter((r) => !sameSession(e)(r));
      openCalls = openCalls.filter((c) => !sameSession(e)(c));
      s.goToDesk('manager', { state: 'idle' });
      mark('manager');
      s.say('manager', tr('Session started'));
      s.log('manager', tr('Session started'));
      break;
    }
    case 'SessionEnd': {
      s.setState('manager', 'idle');
      s.say('manager', tr('Session closed 👋'));
      s.log('manager', tr('Session closed'));
      break;
    }
    case 'UserPromptSubmit': {
      // a background sub-agent reporting back arrives as a prompt; it is not a new request
      if (/^\s*<(task-notification|agent-message)\b/.test(e.prompt || '')) break;
      const p = short(e.prompt, 80) || tr('New request');
      s.goToDesk('manager', { state: 'thinking' });
      mark('manager');
      s.patch('manager', { task: p });
      touch('manager');
      s.mark('manager', 'prompt', p);
      s.say('manager', p, 5000);
      s.log('manager', tr('Request: {p}', { p }));
      break;
    }
    case 'SubagentStart': {
      if (e.agent_type) { startSub(norm(e.agent_type), S().agents[norm(e.agent_type)]?.task || tr('Task')); mark(norm(e.agent_type)); }
      break;
    }
    case 'PreToolUse': {
      if (SPAWN_TOOLS.has(tool)) {
        const agent = norm(input.subagent_type) || 'general-purpose';
        running.push({ id: e.tool_use_id, agent, session: e.session_id });
        const task = short(str(input.description) || str(input.prompt), 50) || tr('Task');
        s.say(norm(e.agent_type) || 'manager', `${personName(agent)}, ${task}`, 4000);
        s.log(norm(e.agent_type) || 'manager', tr('→ handed to {agent}: {task}', { agent: personName(agent), task }));
        startSub(agent, task);
        mark(agent);
        mark(norm(e.agent_type) || 'manager');
        break;
      }
      const who = actorOf(e);
      s.ensureAgent(who);
      mark(who);
      const what = describe(tool, input);
      S().noteTool(who, tool, input);
      openCall(e, who, tool);
      const a = S().agents[who];
      S().patch(who, { activeAt: now(), seenAt: now() });
      if (a.state === 'idle' && !a.down) S().goToDesk(who, { state: 'working' });
      else S().setState(who, 'working');
      if (!S().isPanicking(who)) S().say(who, what, 2500);
      S().log(who, what);
      break;
    }
    case 'PostToolUse': {
      if (!SPAWN_TOOLS.has(tool)) { const who = actorOf(e); closeCall(e, who, tool); touch(who); }
      if (SPAWN_TOOLS.has(tool)) {
        const idx = running.findIndex((r) => r.id && r.id === e.tool_use_id);
        if (e.async) {
          // launched in the background: it keeps working and ends with SubagentStop
          if (idx >= 0) running[idx].async = true;
          break;
        }
        const last = idx >= 0 ? null : lastOf(e);
        const r = idx >= 0 ? running.splice(idx, 1)[0] : last ? running.splice(running.indexOf(last), 1)[0] : null;
        if (r) finishSub(r.agent);
        s.setState(norm(e.agent_type) || 'manager', 'thinking');
      } else if (e.stderr) {
        const who = actorOf(e);
        const sev = isLevel(e.stderr_severity) ? e.stderr_severity : fromLegacy(e.stderr_level ?? 'warn');
        if (sev === 'info') s.log(who, `stderr: ${short(e.stderr, 120)}`, 'info', 'stderr');
        else s.alert(who, sev, short(e.stderr, 90), 'stderr');
      }
      break;
    }
    case 'PostToolUseFailure': {
      // a sub-agent that failed or was interrupted (Esc) is no longer running: forget it first,
      // or later main-thread tool calls would be credited to it
      const idx = SPAWN_TOOLS.has(tool) ? running.findIndex((r) => r.id && r.id === e.tool_use_id) : -1;
      const r = idx >= 0 ? running.splice(idx, 1)[0] : null;
      if (!SPAWN_TOOLS.has(tool)) { const w = actorOf(e); closeCall(e, w, tool); touch(w); }
      if (e.is_interrupt) { if (r) finishSub(r.agent); break; }
      const who = actorOf(e);
      const sev = isLevel(e.severity) ? e.severity : (tool === 'Bash' ? 'major' : 'moderate');
      s.alert(who, sev, tr('{tool} failed: {err}', { tool, err: short(firstLine(e.error), 80) }), tool);
      if (r) S().alert(r.agent, 'major', tr('Sub-agent ended with an error'), tool);
      break;
    }
    case 'SubagentStop': {
      const who = norm(e.agent_type) || lastOf(e)?.agent;
      // a background sub-agent finishes here (a foreground one finishes at its PostToolUse)
      const idx = running.findIndex((r) => r.async && r.agent === who && sameSession(e)(r));
      if (idx >= 0) { running.splice(idx, 1); finishSub(who); }
      else if (who) s.log(who, tr('Sub-agent stopped'));
      break;
    }
    case 'Stop': {
      openCalls = openCalls.filter((c) => !sameSession(e)(c));
      touch('manager');
      s.mark('manager', 'done', tr('Answer ready'));
      s.setState('manager', 'idle');
      s.patch('manager', { task: '' });
      s.say('manager', tr('Answer ready ✓'), 3000, 'ok');
      s.log('manager', tr('Answer ready'));
      break;
    }
    case 'StopFailure': {
      s.alert('manager', isLevel(e.severity) ? e.severity : 'major', tr('Answer failed: {err}', { err: short(firstLine(e.error), 70) || tr('API error') }), 'Claude');
      break;
    }
    default: break;
  }
}

// What happened before this page opened (or while it was away), from the server's history:
// handled in order, each at its own time, quietly. Agents still end up where the events put them.
export function catchUp(events) {
  for (const ev of events) {
    if (!ev || typeof ev !== 'object' || ev.hook === 'Snapshot') continue;
    keep(ev);
    try { at(ev.ts, () => handleEvent(ev), true); } catch (err) { console.warn(err); }
  }
}

// Every event this page has seen, for "Save recording": { ts, ev }
const RAW_MAX = 6000;
let raw = [];
function keep(ev) {
  raw.push({ ts: typeof ev.ts === 'number' ? ev.ts : Date.now(), ev });
  if (raw.length > RAW_MAX) raw = raw.slice(-RAW_MAX + 500);
}
export const seenEvents = () => raw;

// Recent log lines sent with a Snapshot: show them in the feed, unless they are there already
// (after a reconnect most of them are). Shown as log lines only: an old error does not panic again.
function replayLogs(logs) {
  if (!Array.isArray(logs)) return;
  for (const l of logs.slice(-15)) {
    if (!l || typeof l !== 'object') continue;
    const id = norm(l.agent) || 'devops';
    const sev = isLevel(l.severity) ? l.severity : fromLegacy(l.level);
    const text = sev === 'info' ? str(l.text) : short(l.text, 110);
    if (!text) continue;
    const key = str(l.key) || null;
    const count = num(l.count);
    const source = str(l.source);
    const feed = S().feed;
    const seen = key
      ? feed.some((f) => f.key === key && (f.count ?? 1) >= (count ?? 1))
      : feed.some((f) => f.agent === id && f.text === text && f.source === source);
    if (seen) continue;
    S().ensureAgent(id);
    S().log(id, text, sev, source, { key, count });
  }
}

// ---------- connection ----------
let es = null;
let gen = 0; // bumped by stopLive: a pending connect or retry of an older session gives up
let retryTimer = null;
let retries = 0;
let opened = false; // connected at least once in this session → errors mean "reconnecting"
let snapKey = null; // server|project of the first Snapshot in this session
let lastBoot = null; // the server run and the last event seen, so a reconnect gets only what it missed
let lastSeq = 0;

// Has a Snapshot arrived in this live session? (then the team must only be merged, not replaced)
export const hadSnapshot = () => snapKey !== null;

export async function startLive() {
  stopLive();
  const my = ++gen;
  S().setConn('connecting');
  await connect(my);
}

async function connect(my) {
  const url = await resolveServer();
  if (my !== gen || S().mode !== 'live') return;
  setPrefsBase(url);
  const q = lastBoot ? `?boot=${encodeURIComponent(lastBoot)}&since=${lastSeq}` : '';
  const src = new EventSource(`${url}/events${q}`);
  es = src;
  src.onopen = () => { if (my !== gen) return; opened = true; retries = 0; S().setConn('on'); };
  src.onerror = () => {
    if (my !== gen) return;
    S().setConn(opened ? 'reconnecting' : 'error');
    // CONNECTING: the browser retries by itself. CLOSED (2): it gave up, so retry here with a
    // growing delay, looking for the server again (it may have restarted on another port).
    if (src.readyState !== 2) return;
    src.close();
    if (es === src) es = null;
    const delay = Math.min(30_000, 1000 * 2 ** retries++);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => { if (my === gen) { resetServer(); connect(my); } }, delay);
  };
  src.onmessage = (m) => {
    if (my !== gen) return;
    try {
      const ev = JSON.parse(m.data);
      // a live event moves the mark; the Snapshot moves it itself, after skipping what was seen
      if (ev && ev.hook !== 'Snapshot' && typeof ev.seq === 'number') lastSeq = Math.max(lastSeq, ev.seq);
      if (ev && ev.hook !== 'Snapshot') keep(ev);
      at(ev?.ts, () => handleEvent(ev), false);
    } catch (err) { console.warn(err); }
  };
}

export function stopLive() {
  gen++;
  clearTimeout(retryTimer);
  retryTimer = null;
  if (es) { es.close(); es = null; }
  running = [];
  openCalls = [];
  raw = [];
  opened = false;
  retries = 0;
  snapKey = null;
  lastBoot = null;
  lastSeq = 0;
  S().setConn('off');
}

// ---------- Simulation pages and shared preferences ----------
// A page in Simulation mode shows no events, but it is still an open office: a quiet connection
// tells the server so, or the server would stop itself after the idle time.
let presence = null;
export function startPresence() {
  stopPresence();
  if (!served || typeof EventSource === 'undefined') return;
  try { presence = new EventSource(`${SERVER}/events?presence=1`); } catch { presence = null; }
}
export function stopPresence() { if (presence) { presence.close(); presence = null; } }

// Day/Night and the chime are shared by all offices on this computer: read them when the page
// opens and whenever it comes back to the front (another office may have changed them).
export function watchSharedPrefs() {
  if (!served || typeof window === 'undefined') return () => {};
  setPrefsBase(SERVER);
  const sync = () => fetch(`${SERVER}/prefs`, { cache: 'no-store', signal: AbortSignal.timeout(1500) })
    .then((r) => (r.ok ? r.json() : null)).then((p) => applySharedPrefs(p)).catch(() => {});
  sync();
  window.addEventListener('focus', sync);
  return () => window.removeEventListener('focus', sync);
}
