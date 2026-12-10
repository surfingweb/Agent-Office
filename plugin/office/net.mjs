// Finding a project's office and talking to it. One server runs per project.
// Each server writes <runDir>/servers/<hash>.json (hash = sha1 of the project's real path), so a
// hook reads that one file, checks the pid is alive and posts straight to it: no port scanning,
// and events from one project can never land in another project's office.
//   run dir: $AGENT_OFFICE_RUN_DIR or ~/.agent-office/run (mode 0700)
// Kept light on purpose: hook.mjs imports this on every tool call.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';

export const DEFAULT_PORT = Number(process.env.AGENT_OFFICE_PORT || 4777);
export const PORTS = [DEFAULT_PORT, ...Array.from({ length: 13 }, (_, i) => DEFAULT_PORT + 1 + i)];
export const HOSTS = ['127.0.0.1', 'localhost', '[::1]'];
export const RUN_DIR = process.env.AGENT_OFFICE_RUN_DIR
  ? path.resolve(process.env.AGENT_OFFICE_RUN_DIR)
  : path.join(os.homedir(), '.agent-office', 'run');
export const SERVERS_DIR = path.join(RUN_DIR, 'servers');
// the single shared server of versions before 1.7 (ignored now; removed once its pid is dead)
export const LEGACY_STATE_FILE = path.join(os.tmpdir(), 'agent-office', 'server.json');

export function ensureRunDir() {
  fs.mkdirSync(SERVERS_DIR, { recursive: true, mode: 0o700 });
  for (const d of [RUN_DIR, SERVERS_DIR]) { try { fs.chmodSync(d, 0o700); } catch {} }
}

// The project an event or server belongs to: the real path of the folder (symlinks resolved).
// AGENT_OFFICE_PROJECT wins (the server gets it from ctl; tests and wrappers can set it), then
// CLAUDE_PROJECT_DIR, then the hook payload's cwd, then this process's cwd.
export function projectKey(dir) {
  const d = path.resolve(dir || process.cwd());
  try { return fs.realpathSync(d); } catch { return d; }
}
export function projectOf(cwd) {
  return projectKey(process.env.AGENT_OFFICE_PROJECT || process.env.CLAUDE_PROJECT_DIR || cwd || process.cwd());
}
export const hashOf = (key) => crypto.createHash('sha1').update(key).digest('hex').slice(0, 12);
export const stateFile = (key) => path.join(SERVERS_DIR, `${hashOf(key)}.json`);
export const logFile = (key) => path.join(SERVERS_DIR, `${hashOf(key)}.log`);

export function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

export const readState = (key) => readJson(stateFile(key));

// Atomic write (tmp file + rename), so a hook never reads half a file.
export function writeState(state) {
  ensureRunDir();
  const file = stateFile(state.project);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// Remove the project's state file; with a pid, only if it still names that pid.
export function clearState(key, pid) {
  const s = readState(key);
  if (!s || !pid || s.pid === pid) { try { fs.unlinkSync(stateFile(key)); } catch {} }
}

// The project's running office (state file + live pid), or null. No network.
export function findOffice(key) {
  const s = readState(key);
  return s && s.project === key && alive(s.pid) ? s : null;
}

// For commands typed without a folder (ctl, run.mjs): Claude's shell may have cd'ed into a
// subfolder, so the nearest folder at or above `dir` that has a running office wins; else `dir`.
// Hooks never use this: they always match their project exactly.
export function nearestProject(dir) {
  const start = projectKey(dir);
  for (let d = start; ; d = path.dirname(d)) {
    if (findOffice(d)) return d;
    if (path.dirname(d) === d) return start;
  }
}

// Every running office. State files whose pid is dead are deleted on the way.
export function listOffices() {
  let files = [];
  try { files = fs.readdirSync(SERVERS_DIR).filter((f) => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files) {
    const file = path.join(SERVERS_DIR, f);
    const s = readJson(file);
    if (s && alive(s.pid)) { out.push(s); continue; }
    // dead pid, or a broken file (state files are written atomically, so not one being written)
    try { fs.unlinkSync(file); } catch {}
  }
  return out;
}

// Old shared state file in the temp folder: delete it only if its server is gone. Never kill it.
export function cleanLegacy() {
  const s = readJson(LEGACY_STATE_FILE);
  if (s && !alive(s.pid)) { try { fs.unlinkSync(LEGACY_STATE_FILE); } catch {} }
}

export const baseOf = (s) => s.urls?.[0] ?? `http://${s.host?.includes(':') ? `[${s.host}]` : s.host || '127.0.0.1'}:${s.port}`;

// One small HTTP GET with node:http (loaded only when needed: ctl, run.mjs, server).
export async function request(base, pathname, { timeout = 500 } = {}) {
  const http = await import('node:http');
  return new Promise((resolve) => {
    let u;
    try { u = new URL(pathname, base); } catch { resolve(null); return; }
    const req = http.request({ host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port, path: u.pathname, timeout }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', () => resolve(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end();
  });
}

// POST JSON and resolve the status code (0 on failure). A raw socket instead of node:http or
// fetch: hooks run on every tool call and node:http alone costs ~14 ms to load.
export function postJson(host, port, pathname, body, timeout = 500) {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(body));
    const h = String(host || '127.0.0.1').replace(/^\[|\]$/g, '');
    const sock = net.connect({ host: h, port });
    let head = '';
    let done = false;
    const finish = (code) => { if (done) return; done = true; clearTimeout(timer); sock.destroy(); resolve(code); };
    const timer = setTimeout(() => finish(0), timeout);
    sock.on('connect', () => {
      sock.write(`POST ${pathname} HTTP/1.1\r\nHost: ${h.includes(':') ? `[${h}]` : h}:${port}\r\n`
        + `Content-Type: application/json\r\nContent-Length: ${data.length}\r\nConnection: close\r\n\r\n`);
      sock.write(data);
    });
    sock.on('data', (c) => {
      head += c.toString('latin1');
      const m = head.match(/^HTTP\/1\.[01] (\d{3})/);
      if (m) finish(Number(m[1]));
    });
    sock.on('error', () => finish(0));
    sock.on('close', () => finish(0));
  });
}

export async function getJson(base, pathname, timeout = 500) {
  const r = await request(base, pathname, { timeout });
  if (!r || r.status !== 200) return null;
  try { return JSON.parse(r.text); } catch { return null; }
}

// Is Agent Office answering here? Returns its /health plus base, or null.
export async function probe(base, timeout = 400) {
  const j = await getJson(base, '/health', timeout);
  return j && j.name === 'agent-office' ? { ...j, base } : null;
}

// The project's office, confirmed over HTTP (its /health names the same pid and project).
export async function confirmOffice(key, timeout = 600) {
  const s = findOffice(key);
  if (!s) return null;
  for (const base of s.urls?.length ? s.urls : [baseOf(s)]) {
    const h = await probe(base, timeout);
    if (h && h.pid === s.pid && h.key === key) return { ...s, ...h, base };
  }
  return null;
}

// Send events to the project's own office. Every event is tagged with the project, and the
// server drops events tagged for another project. Resolves false when the office is closed.
export async function post(events, { project, timeout = 500 } = {}) {
  const key = project || projectOf();
  const s = findOffice(key);
  if (!s) return false;
  const list = (Array.isArray(events) ? events : [events]).map((e) => ({ ...e, project: key }));
  const code = await postJson(s.host, s.port, '/event', list, timeout);
  return code >= 200 && code < 300;
}
