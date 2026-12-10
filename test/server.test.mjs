// Server tests: loopback-only access, one office per project, /offices, ctl stop, stale state.
// Every server here runs with its own run dir and ports 4920+, and is killed in teardown.
//   node --test plugin/office/severity.test.mjs test/*.test.mjs   (a bare directory does not work)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OFFICE = path.join(ROOT, 'plugin', 'office');
const PORT = 4920;

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ao-server-test-')));
const RUN = path.join(TMP, 'run');
const pids = new Set();

function makeProject(name) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.agent-office.json'), JSON.stringify({ docker: false }));
  return dir;
}

// A clean env: nothing inherited that could point at the user's real office.
function envFor(extra = {}) {
  const env = { ...process.env, AGENT_OFFICE_RUN_DIR: RUN, AGENT_OFFICE_PORT: String(PORT), AGENT_OFFICE_AUTOSTART: '0', TMPDIR: TMP, TEMP: TMP, TMP };
  delete env.CLAUDE_PROJECT_DIR;
  delete env.AGENT_OFFICE_PROJECT;
  delete env.AGENT_OFFICE_DEBUG;
  return { ...env, ...extra };
}

const stateFile = (dir) => path.join(RUN, 'servers', `${crypto.createHash('sha1').update(dir).digest('hex').slice(0, 12)}.json`);
const readState = (dir) => { try { return JSON.parse(fs.readFileSync(stateFile(dir), 'utf8')); } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms = 8000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await fn();
    if (v) return v;
    await sleep(50);
  }
  throw new Error('timed out');
}

async function startServer(project) {
  const p = spawn(process.execPath, [path.join(OFFICE, 'server.mjs')], { cwd: project, env: envFor({ AGENT_OFFICE_PROJECT: project }), stdio: 'ignore' });
  pids.add(p.pid);
  const st = await waitFor(() => { const s = readState(project); return s && s.pid === p.pid ? s : null; });
  return { proc: p, port: st.port, base: `http://127.0.0.1:${st.port}`, state: st };
}

// Raw request: lets us set Host and send paths that fetch would normalise.
function req(port, pathname, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: pathname, method, headers }, (res) => {
      if (res.headers['content-type'] === 'text/event-stream') { resolve({ status: res.statusCode, headers: res.headers, body: '' }); res.destroy(); return; }
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b }));
    });
    r.on('error', reject);
    r.end(body);
  });
}

function sse(port, pathname = '/events', headers = {}) {
  const got = [];
  const r = http.get({ host: '127.0.0.1', port, path: pathname, headers }, (res) => {
    let buf = '';
    res.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        // an event is `id: <boot>.<seq>` (optional) then `data: <json>`
        const data = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (data) got.push(JSON.parse(data.slice(6)));
      }
    });
  });
  r.on('error', () => {});
  return { got, close: () => r.destroy(), ready: () => waitFor(() => got.some((e) => e.hook === 'Snapshot')) };
}

function runNode(script, args, env, input) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(OFFICE, script), ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (c) => (out += c));
    p.stderr.on('data', (c) => (out += c));
    p.on('exit', (code) => resolve({ code, out }));
    p.stdin.end(input ?? '');
  });
}

let A, B, srvA, srvB;
before(async () => {
  A = makeProject('alpha');
  B = makeProject('beta');
  srvA = await startServer(A);
  srvB = await startServer(B);
});

after(() => {
  for (const pid of pids) { try { process.kill(pid, 'SIGTERM'); } catch {} }
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('foreign Origin, Origin: null and a foreign Host are refused', async () => {
  const port = srvA.port;
  assert.equal((await req(port, '/events', { headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await req(port, '/event', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{"hook":"Stop"}' })).status, 403);
  assert.equal((await req(port, '/events', { headers: { origin: 'null' } })).status, 403);
  assert.equal((await req(port, '/health', { headers: { host: 'attacker.example' } })).status, 403);
  assert.equal((await req(port, '/offices', { headers: { origin: 'https://evil.example' } })).status, 403);
});

test('a loopback Origin is allowed and echoed back', async () => {
  const r = await req(srvA.port, '/health', { headers: { origin: 'http://localhost:5173' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers['access-control-allow-origin'], 'http://localhost:5173');
  const o = await req(srvA.port, '/offices', { headers: { origin: 'http://127.0.0.1:5173' } });
  assert.equal(o.status, 200);
  assert.equal(o.headers['access-control-allow-origin'], 'http://127.0.0.1:5173');
});

test('a malformed URL gets 400 and the server keeps running', async () => {
  assert.equal((await req(srvA.port, '/%E0%A4%A')).status, 400);
  assert.equal((await req(srvA.port, '/health')).status, 200);
});

test('path tricks do not serve the premium UI from the free office', async () => {
  const file = path.join(ROOT, 'plugin', 'ui-premium', 'index.html');
  const premium = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '\0never';
  for (const p of ['/../ui-premium/index.html', '/..%2fui-premium%2findex.html', '/%2e%2e/ui-premium/index.html']) {
    const r = await req(srvA.port, p);
    assert.notEqual(r.body, premium, p);
  }
});

test('two projects get two offices, and each hook event lands only in its own office', async () => {
  assert.notEqual(srvA.port, srvB.port);
  const a = sse(srvA.port);
  const b = sse(srvB.port);
  try {
    await Promise.all([a.ready(), b.ready()]);
    const ev = (id) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'x' }, tool_use_id: id, session_id: 's', cwd: '/elsewhere' });
    const ha = await runNode('hook.mjs', [], envFor({ CLAUDE_PROJECT_DIR: A }), ev('from-alpha'));
    const hb = await runNode('hook.mjs', [], envFor({ CLAUDE_PROJECT_DIR: B }), ev('from-beta'));
    assert.equal(ha.code, 0);
    assert.equal(hb.code, 0);
    // without CLAUDE_PROJECT_DIR the payload's cwd decides
    await runNode('hook.mjs', [], envFor(), JSON.stringify({ hook_event_name: 'Stop', session_id: 's', cwd: B }));
    await waitFor(() => a.got.some((e) => e.tool_use_id === 'from-alpha') && b.got.some((e) => e.tool_use_id === 'from-beta') && b.got.some((e) => e.hook === 'Stop'));
    await sleep(200);
    assert.deepEqual(a.got.filter((e) => e.hook !== 'Snapshot').map((e) => e.tool_use_id ?? e.hook), ['from-alpha']);
    assert.deepEqual(b.got.filter((e) => e.hook !== 'Snapshot').map((e) => e.tool_use_id ?? e.hook), ['from-beta', 'Stop']);
    assert.equal(a.got[1].project, undefined, 'the project tag is not passed on to the browser');
  } finally { a.close(); b.close(); }
});

test('a Notification reaches the browser with its message and type', async () => {
  const a = sse(srvA.port);
  try {
    await a.ready();
    const payload = JSON.stringify({
      hook_event_name: 'Notification', session_id: 's', cwd: A,
      message: 'Claude needs your permission to use Bash', title: 'Permission', notification_type: 'permission_prompt', transcript_path: '/secret/path.jsonl',
    });
    const h = await runNode('hook.mjs', [], envFor({ CLAUDE_PROJECT_DIR: A }), payload);
    assert.equal(h.code, 0);
    assert.equal(h.out ?? '', '', 'the hook prints nothing (it must never answer the prompt)');
    await waitFor(() => a.got.some((e) => e.hook === 'Notification'));
    const n = a.got.find((e) => e.hook === 'Notification');
    assert.equal(n.message, 'Claude needs your permission to use Bash');
    assert.equal(n.notification_type, 'permission_prompt');
    assert.equal(n.title, 'Permission');
    assert.equal(n.transcript_path, undefined, 'only the listed fields are forwarded');
  } finally { a.close(); }
});

test('an event tagged with another project is dropped', async () => {
  const a = sse(srvA.port);
  try {
    await a.ready();
    const body = JSON.stringify([
      { hook: 'PreToolUse', tool_use_id: 'foreign', project: B },
      { hook: 'PreToolUse', tool_use_id: 'mine', project: A },
      { hook: 'PreToolUse', tool_use_id: 'untagged' },
    ]);
    assert.equal((await req(srvA.port, '/event', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 204);
    await waitFor(() => a.got.some((e) => e.tool_use_id === 'untagged'));
    assert.deepEqual(a.got.filter((e) => e.hook === 'PreToolUse').map((e) => e.tool_use_id), ['mine', 'untagged']);
  } finally { a.close(); }
});

test('/offices lists the live offices, current first, in the agreed shape', async () => {
  const r = await req(srvB.port, '/offices');
  assert.equal(r.status, 200);
  const j = JSON.parse(r.body);
  assert.deepEqual(Object.keys(j).sort(), ['current', 'offices']);
  assert.equal(j.current, B);
  assert.ok(j.offices.length >= 2);
  assert.deepEqual(j.offices[0], { project: B, name: 'beta', url: `http://127.0.0.1:${srvB.port}`, pid: srvB.proc.pid, current: true });
  const alpha = j.offices.find((o) => o.project === A);
  assert.deepEqual(alpha, { project: A, name: 'alpha', url: `http://127.0.0.1:${srvA.port}`, pid: srvA.proc.pid, current: false });
  for (const o of j.offices) assert.deepEqual(Object.keys(o).sort(), ['current', 'name', 'pid', 'project', 'url']);
});

test('a second server for the same project exits and leaves the first one serving', async () => {
  const p = spawn(process.execPath, [path.join(OFFICE, 'server.mjs')], { cwd: A, env: envFor({ AGENT_OFFICE_PROJECT: A }), stdio: 'ignore' });
  pids.add(p.pid);
  const code = await new Promise((r) => p.on('exit', r));
  assert.equal(code, 0);
  assert.equal(readState(A).pid, srvA.proc.pid);
});

test('ctl stop [dir] stops only that project, and stale state files are cleaned up', async () => {
  const C = makeProject('gamma');
  const D = makeProject('delta');
  const env = envFor();
  const startC = await runNode('ctl.mjs', ['start', C], env);
  const startD = await runNode('ctl.mjs', ['start', D], env);
  const c = readState(C);
  const d = readState(D);
  pids.add(c?.pid); pids.add(d?.pid);
  assert.match(startC.out, /Agent Office started/);
  assert.match(startD.out, /Agent Office started/);
  assert.ok(c && d && c.port !== d.port);
  assert.equal(c.name, 'gamma');
  assert.equal(c.project, C);

  const stop = await runNode('ctl.mjs', ['stop', C], env);
  assert.match(stop.out, /stopped/);
  await waitFor(() => !alive(c.pid));
  assert.equal(readState(C), null);
  assert.ok(alive(d.pid), 'the other project keeps its office');
  assert.ok(alive(srvA.proc.pid) && alive(srvB.proc.pid));

  // a state file whose pid is dead is removed by status, and never killed
  const dead = await new Promise((r) => execFile(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], (e, out) => r(Number(out))));
  const stale = path.join(RUN, 'servers', '0123456789ab.json');
  fs.writeFileSync(stale, JSON.stringify({ pid: dead, port: 1, host: '127.0.0.1', urls: ['http://127.0.0.1:1'], project: '/gone' }));
  const status = await runNode('ctl.mjs', ['status'], env);
  assert.ok(!fs.existsSync(stale), 'stale state file removed');
  assert.match(status.out, /delta/);
  assert.doesNotMatch(status.out, /gamma|\/gone/);

  const stopD = await runNode('ctl.mjs', ['stop', D], env);
  assert.match(stopD.out, /stopped/);
  await waitFor(() => !alive(d.pid));
});

test('an office with no browser and no events stops by itself after the idle time', async () => {
  const project = makeProject('idle');
  const p = spawn(process.execPath, [path.join(OFFICE, 'server.mjs')], {
    cwd: project, stdio: 'ignore',
    env: envFor({ AGENT_OFFICE_PROJECT: project, AGENT_OFFICE_PORT: String(PORT + 30), AGENT_OFFICE_IDLE_MINUTES: '0.03' }), // ~2 s
  });
  pids.add(p.pid);
  await waitFor(() => readState(project));
  await waitFor(() => !alive(p.pid), 10_000);
  assert.equal(alive(p.pid), false);
  assert.equal(readState(project), null, 'state file removed on idle stop');
});

const post = (port, body) => req(port, '/event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('a page that opens later gets the history; a reconnect gets only what it missed', async () => {
  const project = makeProject('history');
  const srv = await startServer(project);
  await post(srv.port, [
    { hook: 'UserPromptSubmit', session_id: 'h', prompt: 'ship it' },
    { hook: 'PreToolUse', session_id: 'h', tool: 'Bash', tool_use_id: 'b1' },
    { hook: 'Notification', session_id: 'h', notification_type: 'permission_prompt', message: 'needs permission to use Bash' },
  ]);
  const a = sse(srv.port);
  try {
    await a.ready();
    const snap = a.got.find((e) => e.hook === 'Snapshot');
    assert.deepEqual(snap.history.map((e) => e.hook), ['UserPromptSubmit', 'PreToolUse', 'Notification']);
    assert.ok(snap.history.every((e) => typeof e.ts === 'number' && typeof e.seq === 'number'), 'events are stamped');
    assert.equal(snap.resume, false);
    const { boot, seq } = snap;
    await post(srv.port, { hook: 'PostToolUse', session_id: 'h', tool: 'Bash', tool_use_id: 'b1' });
    // our own reconnect: ?boot=&since=
    const b = sse(srv.port, `/events?boot=${boot}&since=${seq}`);
    await b.ready();
    const again = b.got.find((e) => e.hook === 'Snapshot');
    assert.equal(again.resume, true);
    assert.deepEqual(again.history.map((e) => e.hook), ['PostToolUse']);
    b.close();
    // the browser's own reconnect: Last-Event-ID
    const c = sse(srv.port, '/events', { 'last-event-id': `${boot}.${seq + 1}` });
    await c.ready();
    assert.deepEqual(c.got.find((e) => e.hook === 'Snapshot').history, []);
    c.close();
    // a seq from another server run is ignored: everything again
    const d = sse(srv.port, `/events?boot=nope&since=${seq}`);
    await d.ready();
    assert.equal(d.got.find((e) => e.hook === 'Snapshot').history.length, 4);
    d.close();
  } finally { a.close(); }
});

test('/summary says who is waiting and what is going on, without counting as activity', async () => {
  const project = makeProject('summary');
  const srv = await startServer(project);
  await post(srv.port, [
    { hook: 'UserPromptSubmit', session_id: 'x', prompt: 'fix the login page' },
    { hook: 'PreToolUse', session_id: 'x', tool: 'Agent', input: { subagent_type: 'frontend' } },
    { hook: 'PostToolUseFailure', session_id: 'x', tool: 'Bash', error: 'exit 1' },
    { hook: 'Notification', session_id: 'x', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' },
  ]);
  const r = await req(srv.port, '/summary');
  assert.equal(r.status, 200);
  const s = JSON.parse(r.body);
  assert.equal(s.project, 'summary');
  assert.equal(s.waiting.length, 1);
  assert.equal(s.waiting[0].kind, 'approval');
  assert.equal(s.errors, 1);
  assert.deepEqual(s.active, ['frontend', 'manager']);
  assert.equal(typeof s.lastEventAt, 'number');
});

test('a Simulation page keeps the office alive, and gets no events', async () => {
  const project = makeProject('presence');
  const p = spawn(process.execPath, [path.join(OFFICE, 'server.mjs')], {
    cwd: project, stdio: 'ignore',
    env: envFor({ AGENT_OFFICE_PROJECT: project, AGENT_OFFICE_PORT: String(PORT + 40), AGENT_OFFICE_IDLE_MINUTES: '0.03' }), // ~2 s
  });
  pids.add(p.pid);
  const st = await waitFor(() => readState(project));
  const w = sse(st.port, '/events?presence=1');
  try {
    await sleep(4500);
    assert.equal(alive(p.pid), true, 'still running past the idle time while a Simulation page is open');
    assert.equal(w.got.length, 0, 'no snapshot or events for a presence connection');
  } finally { w.close(); }
  await waitFor(() => !alive(p.pid), 10_000);
});

test('preferences are shared through the run folder, and only known values are kept', async () => {
  const project = makeProject('prefs');
  const srv = await startServer(project);
  const body = JSON.stringify({ theme: 'night', chime: false, evil: '<script>', extra: 1 });
  const w = await req(srv.port, '/prefs', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  assert.equal(w.status, 200);
  assert.deepEqual(JSON.parse(w.body), { theme: 'night', chime: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(RUN, 'prefs.json'), 'utf8')), { theme: 'night', chime: false });
  // another office reads the same prefs
  assert.deepEqual(JSON.parse((await req(srvA.port, '/prefs')).body), { theme: 'night', chime: false });
  const bad = await req(srv.port, '/prefs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ theme: 'purple' }) });
  assert.deepEqual(JSON.parse(bad.body), { theme: 'night', chime: false });
  // a foreign page cannot change them
  const foreign = await req(srv.port, '/prefs', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ theme: 'day' }) });
  assert.equal(foreign.status, 403);
});
