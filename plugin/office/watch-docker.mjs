// Docker watcher: checks container state every 3 seconds and streams the logs of running
// containers. startDocker() returns { update(config), stop() } so settings changes apply live.
import { spawn, execFile } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { trim } from './common.mjs';
import { serviceSeverity, RestartTracker } from './severity.mjs';
import { RateLimit } from './rate.mjs';

const POLL_MS = 3000;

function dockerPs() {
  return new Promise((resolve, reject) => {
    execFile('docker', ['ps', '-a', '--no-trunc', '--format', '{{json .}}'], { timeout: 5000, maxBuffer: 4_000_000, windowsHide: true }, (err, out) => {
      if (err) return reject(err);
      resolve(out.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean));
    });
  });
}

// Docker state in office terms: up | down | unhealthy | restarting | stopped
const exitCodeOf = (c) => { const m = (c.Status || '').match(/Exited \((-?\d+)\)/); return m ? Number(m[1]) : null; };
function stateOf(c) {
  const st = (c.State || '').toLowerCase();
  const status = c.Status || '';
  if (st === 'running') return /unhealthy/i.test(status) ? 'unhealthy' : 'up';
  if (st === 'restarting') return 'restarting';
  if (st === 'paused') return 'stopped';
  const code = Number((status.match(/Exited \((\d+)\)/) || [])[1] ?? 1);
  return code === 0 || code === 143 || code === 130 ? 'stopped' : 'down';
}

export function startDocker(initialConfig, emit, status, resolve, sev) {
  let config = initialConfig;
  const tracked = new Map(); // name -> { state, agent, logs }
  let ignore = new Set(config.ignoreContainers || []);
  const agentFor = (name) => resolve(name);
  const limit = new RateLimit();
  const restarts = new RestartTracker();
  let firstPoll = true;
  let warned = false;
  let stopped = false;
  let timer = null;
  const later = (ms) => { if (!stopped) timer = setTimeout(poll, ms); };

  function follow(name, agent) {
    const p = spawn('docker', ['logs', '-f', '--since', '1s', name], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const line = (raw) => {
      const text = raw.trim();
      if (!text) return;
      const c = sev.line(name, text);
      if (!c) return; // an 'ignore' rule
      if (!limit.allow(name, c.level)) return;
      emit({ hook: 'Log', source: name, kind: 'docker', agent, level: c.level, severity: c.severity, key: c.key, count: c.count, escalated: c.escalated || undefined, text: trim(text, 280) });
    };
    // Each stream keeps its unfinished last line until the rest arrives in the next chunk.
    const reader = (stream) => {
      const decoder = new StringDecoder('utf8');
      let rest = '';
      stream.on('data', (buf) => {
        const lines = (rest + decoder.write(buf)).split('\n');
        rest = lines.pop();
        if (rest.length > 64_000) { line(rest); rest = ''; }
        for (const l of lines) line(l);
      });
      stream.on('end', () => { const tail = rest + decoder.end(); rest = ''; if (tail) line(tail); });
    };
    reader(p.stdout);
    reader(p.stderr);
    p.on('error', () => {});
    return p;
  }

  async function poll() {
    if (stopped) return;
    let list;
    try {
      list = await dockerPs();
      if (status.docker !== 'on') { status.docker = 'on'; warned = false; }
    } catch (e) {
      if (!warned) {
        status.docker = /ENOENT/.test(String(e?.code ?? e)) ? 'not installed' : 'not reachable';
        warned = true;
      }
      later(15_000);
      return;
    }
    if (stopped) return;

    const seen = new Set();
    for (const c of list) {
      const name = (c.Names || '').split(',')[0];
      if (!name || ignore.has(name)) continue;
      seen.add(name);
      const state = stateOf(c);
      let t = tracked.get(name);
      // Start tracking: running, named in the settings, or allContainers
      if (!t) {
        const wanted = state === 'up' || state === 'unhealthy' || state === 'restarting' || config.containers?.[name] || config.allContainers;
        if (!wanted || (firstPoll && state === 'stopped' && !config.containers?.[name])) continue;
        t = { state: null, agent: agentFor(name), logs: null };
        tracked.set(name, t);
      }
      if (t.state !== state) {
        // one restart = a move to 'restarting', or 'up' again after 'down'
        if (state === 'restarting' || (state === 'up' && t.state === 'down')) restarts.note(name);
        const n = restarts.count(name);
        const exitCode = exitCodeOf(c);
        const severity = serviceSeverity(state, { restarts: n, exitCode });
        emit({
          hook: 'Service', id: `docker:${name}`, name, kind: 'docker', agent: t.agent, state,
          prev: t.state, detail: c.Status, image: c.Image, severity, restarts: n, exitCode: exitCode ?? undefined,
        });
        t.state = state;
      }
      const running = state === 'up' || state === 'unhealthy';
      if (running && !t.logs) { t.logs = follow(name, t.agent); t.logs.on('exit', () => { t.logs = null; }); }
      if (!running && t.logs) { t.logs.kill(); t.logs = null; }
    }
    // Containers that were removed
    for (const [name, t] of tracked) {
      if (!seen.has(name) && t.state !== 'removed') {
        emit({ hook: 'Service', id: `docker:${name}`, name, kind: 'docker', agent: t.agent, state: 'removed', prev: t.state, detail: 'Container removed' });
        t.state = 'removed';
        t.logs?.kill();
      }
    }
    firstPoll = false;
    later(POLL_MS);
  }
  poll();

  const forget = (name, t, detail) => {
    t.logs?.kill();
    t.logs = null;
    if (t.state && t.state !== 'removed') emit({ hook: 'Service', id: `docker:${name}`, name, kind: 'docker', agent: t.agent, state: 'removed', prev: t.state, detail });
    tracked.delete(name);
  };

  return {
    // New settings: drop containers that are now ignored; containers whose agent changed are
    // forgotten, so the next poll shows them again with the new agent and a fresh log stream.
    update(next) {
      config = next;
      ignore = new Set(next.ignoreContainers || []);
      for (const [name, t] of [...tracked]) {
        if (ignore.has(name)) { forget(name, t, 'Ignored in .agent-office.json'); continue; }
        const agent = agentFor(name);
        if (agent !== t.agent) { t.logs?.kill(); t.logs = null; tracked.delete(name); }
      }
      // the next poll (within 3 s) applies the rest; no extra poll, so two never run at once
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      for (const [name, t] of [...tracked]) forget(name, t, 'Docker watching turned off');
      status.docker = 'off';
    },
  };
}
