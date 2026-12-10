#!/usr/bin/env node
// Agent Office server, one per project:
//  - POST /event      events from hooks, run.mjs and the watchers (one or an array)
//  - GET  /events     SSE stream for the browser
//  - GET  /           the built 3D office (ui/ folder)
//  - GET  /premium/   premium office (ui-premium/); /models/ = models built on the user's own computer
//  - GET  /health     status
//  - GET  /offices    every running office on this computer (one per project), this one first
//  - GET  /summary    a short status of this office, for the "All offices" overview
//  - GET/POST /prefs  preferences shared by every office on this computer (Day/Night, chime)
// Also watches Docker containers and log files.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { HERE, UI_DIR, PREMIUM_UI_DIR, MODELS_DIR, premiumReady, loadConfig, resolveAgent, makeClassifier } from './common.mjs';
import { settingsFrom } from './severity.mjs';
import { PORTS, probe, writeState, clearState, projectKey, findOffice, listOffices, baseOf, readState, alive } from './net.mjs';
import { startDocker } from './watch-docker.mjs';
import { startFiles } from './watch-files.mjs';
import { computeTeam, signature } from './team.mjs';
import { makeHistory, summarize } from './history.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';

// the project's real path: also the key of its state file, and what events are checked against
const project = projectKey(process.env.AGENT_OFFICE_PROJECT || process.cwd());
const VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(HERE, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version; } catch { return undefined; }
})();
const config = loadConfig(project); // updated in place when the file changes
let team = computeTeam(project, config);
const sev = makeClassifier(config); // severity rules and repeat counting
const clients = new Set();
// Pages in Simulation mode: they show no events, but they count as an open browser for the idle stop.
const watchers = new Set();
const history = makeHistory();
let lastActivity = Date.now(); // last hook event or browser connection (see the idle stop below)
const services = new Map(); // id -> last Service event

function broadcast(ev) {
  history.add(ev); // stamps ts and seq
  if (ev.hook === 'Service') services.set(ev.id, ev);
  const data = `id: ${history.boot}.${ev.seq}\ndata: ${JSON.stringify(ev)}\n\n`;
  for (const c of clients) c.write(data);
}

const status = { docker: 'off', logs: 0 };
let listening = { port: null, host: null, urls: [], tried: [] };
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg', '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream',
};
// Only this computer may talk to the office. Browsers send an Origin on cross-site requests, so a
// web page on another site cannot read /events (prompts, commands, paths) or post fake events, and
// checking Host defeats DNS rebinding. Hooks and watchers (Node, no Origin header) are unaffected.
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const hostnameOf = (h) => { try { return new URL(`http://${h}`).hostname; } catch { return null; } };
const originHost = (o) => { try { return new URL(o).hostname; } catch { return null; } };
function allowed(req) {
  if (!LOOPBACK.has(hostnameOf(req.headers.host || ''))) return false;
  const origin = req.headers.origin;
  return !origin || LOOPBACK.has(originHost(origin));
}
function corsFor(req) {
  const origin = req.headers.origin;
  if (!origin) return {};
  return {
    'access-control-allow-origin': origin, // already checked to be a loopback origin
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    vary: 'origin',
  };
}

// inside dir itself, not just a sibling whose name starts the same (ui vs ui-premium, models vs models-old)
const within = (dir, file) => file === dir || file.startsWith(dir + path.sep);

function sendFile(res, file) {
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

function serveStatic(req, res) {
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { res.writeHead(400).end(); return; } // malformed address: answer, never crash
  // the user's own converted models (premium); a missing file is a plain 404
  if (url.startsWith('/models/')) {
    const file = path.normalize(path.join(MODELS_DIR, url.slice('/models/'.length)));
    if (!within(MODELS_DIR, file) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
    sendFile(res, file);
    return;
  }
  if (url === '/premium' || url.startsWith('/premium/')) {
    if (!premiumReady()) {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
        .end('The premium office is not built yet. In Claude Code run: /agent-office:premium <folder of your Synty POLYGON Office pack>');
      return;
    }
    let file = path.normalize(path.join(PREMIUM_UI_DIR, url.slice('/premium'.length) || '/'));
    if (!within(PREMIUM_UI_DIR, file)) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PREMIUM_UI_DIR, 'index.html');
    sendFile(res, file);
    return;
  }
  let file = path.normalize(path.join(UI_DIR, url === '/' ? 'index.html' : url));
  if (!within(UI_DIR, file)) { res.writeHead(403).end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(UI_DIR, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      .end('UI is not built. Run: cd app && npm install && npm run build');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

function handler(req, res) {
  if (!allowed(req)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('Forbidden'); return; }
  const CORS = corsFor(req);
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS).end(); return; }

  if (req.method === 'POST' && req.url === '/event') {
    lastActivity = Date.now();
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 256_000) req.destroy(); });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body);
        for (const ev of Array.isArray(parsed) ? parsed : [parsed]) {
          if (!ev || typeof ev !== 'object' || !ev.hook) continue;
          // defence in depth: an event tagged for another project never shows in this office
          if (ev.project !== undefined && ev.project !== project) continue;
          delete ev.project;
          broadcast(ev);
        }
        if (process.env.AGENT_OFFICE_DEBUG) console.log(body);
      } catch {}
      res.writeHead(204, CORS).end();
    });
    return;
  }

  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/events') {
    res.writeHead(200, { ...CORS, 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    lastActivity = Date.now();
    if (u.searchParams.get('presence') === '1') {
      // a Simulation page: keeps the office alive, gets no events
      res.write(': presence\n\n');
      watchers.add(res);
      req.on('close', () => { watchers.delete(res); lastActivity = Date.now(); });
      return;
    }
    // Where this page left off: the browser's own reconnect sends Last-Event-ID, our reconnect
    // sends ?boot=&since=. Only a seq from this same server run counts.
    const [lastBoot, lastSeq] = String(req.headers['last-event-id'] || '').split('.');
    const boot = lastBoot || u.searchParams.get('boot');
    const since = boot === history.boot ? Number(lastSeq || u.searchParams.get('since')) || 0 : 0;
    // the Snapshot carries an id too: if the stream drops before any live event, the browser's
    // own reconnect still says where it left off (and gets only what it missed)
    res.write(`id: ${history.boot}.${history.seq}\ndata: ${JSON.stringify({
      hook: 'Snapshot', services: [...services.values()], project: path.basename(project), team, severity: settingsFrom(config),
      boot: history.boot, seq: history.seq, resume: since > 0, history: history.since(since), prefs: readPrefs(),
    })}\n\n`);
    clients.add(res);
    req.on('close', () => { clients.delete(res); lastActivity = Date.now(); });
    return;
  }

  if (u.pathname === '/summary') {
    // read by other offices' pages: it must not count as activity here
    const s = summarize(history.since(0), { services: [...services.values()] });
    res.writeHead(200, { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' })
      .end(JSON.stringify({ project: path.basename(project), version: VERSION, ...s }));
    return;
  }

  if (u.pathname === '/prefs') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 2000) req.destroy(); });
      req.on('end', () => {
        let saved;
        try { saved = writePrefs(JSON.parse(body)); } catch { res.writeHead(400, CORS).end(); return; }
        broadcast({ hook: 'Prefs', prefs: saved });
        res.writeHead(200, { ...CORS, 'content-type': 'application/json' }).end(JSON.stringify(saved));
      });
      return;
    }
    res.writeHead(200, { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(readPrefs()));
    return;
  }

  if (req.url === '/team') {
    res.writeHead(200, { ...CORS, 'content-type': 'application/json' }).end(JSON.stringify({ team, project: path.basename(project), severity: settingsFrom(config) }));
    return;
  }

  if (req.url === '/offices') {
    res.writeHead(200, { ...CORS, 'content-type': 'application/json' }).end(JSON.stringify(officesList()));
    return;
  }

  if (req.url === '/health') {
    res.writeHead(200, { ...CORS, 'content-type': 'application/json' }).end(JSON.stringify({
      name: 'agent-office', ok: true, pid: process.pid, project, key: project, version: VERSION,
      clients: clients.size, watchers: watchers.size, history: history.size, docker: status.docker, logs: status.logs,
      config: config.file, services: services.size, port: listening.port, urls: listening.urls, tried: listening.tried,
      premium: premiumReady(),
    }));
    return;
  }

  if (req.method === 'GET') { serveStatic(req, res); return; }
  res.writeHead(404, CORS).end();
}

// Live offices for the project switcher. Shape is a contract with the UI: keep it exactly.
function officesList() {
  const list = listOffices().map((s) => ({
    project: s.project, name: s.name || path.basename(s.project), url: baseOf(s), pid: s.pid, current: s.project === project,
  }));
  if (!list.some((o) => o.current) && listening.port) {
    list.push({ project, name: path.basename(project), url: listening.urls[0], pid: process.pid, current: true });
  }
  list.sort((a, b) => (b.current - a.current) || a.name.localeCompare(b.name));
  return { current: project, offices: list };
}

// ---------- Choosing a port and address ----------
// Listen on 127.0.0.1 (only this computer can connect). If the port is busy (EADDRINUSE) or
// reserved by Windows (EACCES), try the next one. If IPv4 does not work, IPv6 [::1].
// If nothing works, a free port the system picks.
function safeHandler(req, res) {
  try { handler(req, res); } catch (e) {
    console.error('Request failed:', req.url, e?.message);
    try { if (!res.headersSent) res.writeHead(500); res.end(); } catch {}
  }
}

function tryListen(port, host) {
  return new Promise((resolve) => {
    const srv = http.createServer(safeHandler);
    const onErr = (e) => resolve({ ok: false, code: e.code, message: e.message });
    srv.once('error', onErr);
    srv.listen(port, host, () => { srv.off('error', onErr); resolve({ ok: true, srv, port: srv.address().port }); });
  });
}

async function listen() {
  const tried = [];
  for (const port of [...PORTS, 0]) {
    for (const host of ['127.0.0.1', '::1']) {
      const r = await tryListen(port, host);
      if (r.ok) return { ...r, host, tried };
      tried.push(`${host}:${port} ${r.code}`);
      if (r.code === 'EADDRINUSE') {
        // Is it this project's office already? Then exit. Another project's office (or an
        // office from an older version, which has no key): try the next port.
        const other = await probe(`http://${host.includes(':') ? `[${host}]` : host}:${port}`);
        if (other && other.key === project) return { already: other, tried };
        break; // next port
      }
      if (r.code === 'EACCES') break; // reserved port (Windows Hyper-V/WSL): next port
      // EADDRNOTAVAIL / EAFNOSUPPORT and others: try the other host on this port
    }
  }
  return { failed: true, tried };
}

// This project's office may already run on any port: its state file says where.
{
  const mine = findOffice(project);
  if (mine && mine.pid !== process.pid) {
    const h = await probe(baseOf(mine), 800);
    if (h && h.pid === mine.pid && h.key === project) {
      console.log(`Agent Office for ${project} already running at ${h.base} (pid ${h.pid}). Exiting.`);
      process.exit(0);
    }
  }
}
const result = await listen();
if (result.already) {
  console.log(`Agent Office already running at ${result.already.base} (pid ${result.already.pid}). Exiting.`);
  process.exit(0);
}
if (result.failed) {
  console.error(`Agent Office could not listen on any port:\n  ${result.tried.join('\n  ')}`);
  process.exit(1);
}
const { port, host } = result;
const hostUrl = host.includes(':') ? `[${host}]` : host;
listening = {
  port, host, tried: result.tried,
  urls: [`http://${hostUrl}:${port}`, `http://localhost:${port}`],
};
// Also listen on the IPv6 loopback (so localhost works when it resolves to ::1)
if (host === '127.0.0.1') {
  const v6 = await tryListen(port, '::1');
  if (v6.ok) listening.urls.push(`http://[::1]:${port}`);
}
const startedAt = new Date().toISOString();
const myState = () => ({ pid: process.pid, port, host, urls: listening.urls, project, name: path.basename(project), startedAt, version: VERSION });
writeState(myState());
if (result.tried.length) console.log(`Skipped: ${result.tried.join(', ')}`);
console.log(`Agent Office: ${listening.urls[0]}  (also ${listening.urls.slice(1).join(', ')})  project: ${project}`);
const resolve = (name) => resolveAgent(name, config, team);
let docker = config.docker !== false ? startDocker(config, broadcast, status, resolve, sev) : null;
let files = startFiles(config, project, broadcast, status, resolve, sev);

setInterval(() => { for (const c of [...clients, ...watchers]) c.write(': ping\n\n'); }, 15_000);

// Settings that decide what the watchers follow; when they change, the watchers are restarted.
const watchKey = (c) => JSON.stringify([c.logs, c.docker !== false, c.ignoreContainers, c.containers, c.allContainers, team.map((r) => r.id)]);
function reapplyWatchers(before) {
  if (watchKey(config) === before) return;
  const next = startFiles(config, project, broadcast, status, resolve, sev);
  files.stop({ keep: new Set(next.ids()) });
  files = next;
  if (config.docker === false) { docker?.stop(); docker = null; }
  else if (docker) docker.update(config);
  else docker = startDocker(config, broadcast, status, resolve, sev);
  console.log(`Watchers updated: ${status.logs} log file(s), docker ${config.docker === false ? 'off' : 'on'}`);
}

// When .agent-office.json or .claude/agents change: re-read the team and send it (the building grows)
let sig = signature(project);
setInterval(() => {
  // Our state file is how hooks find us: rewrite it if it vanished. If another live server
  // took this project's file (two started at once), leave: that one serves the project.
  const st = readState(project);
  if (!st) { try { writeState(myState()); } catch {} }
  else if (st.pid !== process.pid && alive(st.pid)) { console.log(`Another office (pid ${st.pid}) serves this project. Exiting.`); process.exit(0); }
  else if (st.pid !== process.pid) { try { writeState(myState()); } catch {} }

  const now = signature(project);
  if (now === sig) return;
  sig = now;
  const before = watchKey(config);
  const fresh = loadConfig(project);
  for (const k of Object.keys(config)) if (!(k in fresh)) delete config[k]; // keys removed from the file
  Object.assign(config, fresh);
  sev.reload(config);
  broadcast({ hook: 'Settings', severity: settingsFrom(config) });
  const next = computeTeam(project, config);
  if (JSON.stringify(next) !== JSON.stringify(team)) {
    team = next;
    broadcast({ hook: 'Team', team });
    console.log(`Team changed: ${team.map((r) => r.id).join(', ')}`);
  }
  reapplyWatchers(before);
}, 2000);
const bye = () => {
  try { docker?.stop(); files.stop(); } catch {} // also ends the `docker logs -f` children
  clearState(project, process.pid);
  process.exit(0);
};
process.on('SIGTERM', bye);
process.on('SIGINT', bye);

// One office runs per project, so an office nobody uses must not run (and poll Docker) forever:
// with no browser open and no events for AGENT_OFFICE_IDLE_MINUTES (default 120; 0 = never),
// it stops. The project's next session or prompt starts it again.
const IDLE_MS = Number(process.env.AGENT_OFFICE_IDLE_MINUTES ?? 120) * 60_000;
if (IDLE_MS > 0) {
  setInterval(() => {
    if (clients.size === 0 && watchers.size === 0 && Date.now() - lastActivity > IDLE_MS) {
      console.log(`Idle for ${Math.round(IDLE_MS / 60_000)} min with no browser open. Stopping.`);
      bye();
    }
  }, Math.min(60_000, Math.max(1000, IDLE_MS / 4))).unref?.();
}
