#!/usr/bin/env node
// Control the offices. There is one office (server) per project; [dir] defaults to
// $CLAUDE_PROJECT_DIR or the current folder.
//   node ctl.mjs start [dir] [--open] [--free]   start the project's office if needed, print its address
//   node ctl.mjs stop [dir]                      stop the project's office
//   node ctl.mjs stop --all                      stop every office
//   node ctl.mjs status                          list every running office
//   node ctl.mjs open [dir] [--free]             open the project's office in the browser
//   node ctl.mjs doctor [dir]                    find out why the office does not open
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { HERE, premiumReady } from './common.mjs';
import {
  findOffice, confirmOffice, listOffices, readState, clearState, stateFile, logFile, ensureRunDir,
  projectKey, nearestProject, probe, baseOf, cleanLegacy, alive, RUN_DIR, DEFAULT_PORT,
} from './net.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Start the project's office unless it already runs. Returns { started, info, error }.
export async function ensureServer(projectDir, waitMs = 4000) {
  const key = projectKey(projectDir);
  const existing = findOffice(key);
  if (existing) return { started: false, info: (await confirmOffice(key)) ?? { ...existing, base: baseOf(existing) } };
  cleanLegacy();
  ensureRunDir();
  const out = fs.openSync(logFile(key), 'a', 0o600);
  const child = spawn(process.execPath, [path.join(HERE, 'server.mjs')], {
    cwd: key,
    detached: true,
    windowsHide: true, // no console window on Windows
    stdio: ['ignore', out, out],
    env: { ...process.env, AGENT_OFFICE_PROJECT: key },
  });
  fs.closeSync(out);
  // a spawn error (e.g. a bad folder) must not crash this process
  let spawnError = null;
  let exited = false;
  child.on('error', (e) => { spawnError = e; });
  child.on('exit', () => { exited = true; });
  child.unref();
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    await sleep(100);
    if (spawnError) return { started: false, info: null, error: spawnError };
    const s = findOffice(key); // the server writes its state file once it listens
    if (s) return { started: s.pid === child.pid, info: (await confirmOffice(key)) ?? { ...s, base: baseOf(s) } };
    if (exited) break;
  }
  const s = findOffice(key);
  return { started: !!s, info: s ? ((await confirmOffice(key)) ?? { ...s, base: baseOf(s) }) : null };
}

export function openBrowser(url) {
  const opts = { detached: true, stdio: 'ignore', windowsHide: true };
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '""', url], opts).unref();
    else if (process.platform === 'darwin') spawn('open', [url], opts).unref();
    else spawn('xdg-open', [url], opts).unref();
    return true;
  } catch { return false; }
}

const tail = (file, n = 15) => { try { return fs.readFileSync(file, 'utf8').trim().split('\n').slice(-n); } catch { return []; } };

// Is the port free: free | in-use | reserved (EACCES) | <error code>
function checkPort(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', (e) => resolve(e.code === 'EADDRINUSE' ? 'in-use' : e.code === 'EACCES' ? 'reserved' : e.code));
    s.listen(port, host, () => s.close(() => resolve('free')));
  });
}

// Is this pid really that project's office? /health must name the same pid and project, or
// (when it does not answer) the process must be our server.mjs. Never kill on the pid alone:
// a stale state file may name a pid the system has since given to another program.
async function isOurServer(s) {
  for (const base of s.urls?.length ? s.urls : [baseOf(s)]) {
    const h = await probe(base, 800);
    if (h) return h.pid === s.pid && h.key === s.project;
  }
  if (process.platform === 'win32') return false;
  return new Promise((resolve) => execFile('ps', ['-p', String(s.pid), '-o', 'command='], { timeout: 2000 }, (err, out) => {
    resolve(!err && out.includes(path.join(HERE, 'server.mjs')));
  }));
}

async function stopOffice(s) {
  if (!alive(s.pid)) { clearState(s.project); return 'was not running'; }
  if (!(await isOurServer(s))) { clearState(s.project, s.pid); return 'stale entry removed (its process is not an Agent Office server)'; }
  try { process.kill(s.pid, 'SIGTERM'); } catch { clearState(s.project, s.pid); return 'process was not found'; }
  for (let i = 0; i < 20 && alive(s.pid); i++) await sleep(100);
  clearState(s.project, s.pid);
  return 'stopped';
}

const pageFor = (flags) => (premiumReady() && !flags.has('--free') ? '/premium/' : '');

async function doctor(key) {
  const ok = (m) => console.log(`  ✔ ${m}`);
  const bad = (m) => console.log(`  ✖ ${m}`);
  const info = (m) => console.log(`    ${m}`);
  console.log('Agent Office doctor\n');

  const major = Number(process.versions.node.split('.')[0]);
  (major >= 18 ? ok : bad)(`Node.js ${process.versions.node}${major >= 18 ? '' : ' — 18 or newer is required'}`);
  console.log(`  • ${process.platform} · project ${key}`);
  console.log(`  • run folder ${RUN_DIR}`);
  if (process.env.CLAUDE_CODE_REMOTE === 'true') {
    bad('This Claude Code session runs in the cloud. The office server runs there too, so a browser on your computer cannot reach it. Run `claude` on your own computer.');
  }

  const st = readState(key);
  if (st && alive(st.pid)) ok(`State file: pid ${st.pid}, port ${st.port}, ${(st.urls ?? []).join(' , ')}`);
  else if (st) bad(`State file names pid ${st.pid}, which is not running (the office crashed or was killed)`);
  else info(`No state file at ${stateFile(key)} (this project's office was never started or stopped cleanly)`);

  const srv = st && alive(st.pid) ? await confirmOffice(key, 800) : null;
  if (srv) {
    ok(`Server answers at ${srv.base}`);
    for (const u of srv.urls ?? []) if (u !== srv.base) info(`also try: ${u}`);
    if (srv.tried?.length) info(`ports skipped at start: ${srv.tried.join(', ')}`);
  } else {
    if (st && alive(st.pid)) bad(`pid ${st.pid} is running but does not answer as this project's office at ${(st.urls ?? []).join(', ')}`);
    else bad('This project\'s office is not running');
    const p = await checkPort(DEFAULT_PORT);
    if (p === 'free') info(`port ${DEFAULT_PORT} is free. Start the office with: node "${path.join(HERE, 'ctl.mjs')}" start "${key}"`);
    else if (p === 'in-use') info(`port ${DEFAULT_PORT} is used (another project's office or another program); the server picks the next free port on start`);
    else if (p === 'reserved') {
      info(`port ${DEFAULT_PORT} is reserved by Windows (Hyper-V / WSL / Docker); the server picks the next free port on start`);
      info('see reserved ranges: netsh interface ipv4 show excludedportrange protocol=tcp');
    } else info(`port ${DEFAULT_PORT}: ${p}`);
  }

  const others = listOffices().filter((o) => o.project !== key);
  if (others.length) {
    console.log('\n  Offices of other projects:');
    for (const o of others) info(`${o.project}  ${baseOf(o)}  (pid ${o.pid})`);
  }

  const lf = logFile(key);
  const log = tail(lf);
  if (log.length) { console.log(`\n  Last lines of ${lf}:`); for (const l of log) info(l); }

  await new Promise((r) => execFile('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 4000, windowsHide: true }, (err, out) => {
    if (err) info(`Docker: not available (${/ENOENT/.test(String(err.code)) ? 'not installed' : 'daemon not reachable'}) — optional`);
    else ok(`Docker ${out.trim()}`);
    r();
  }));
  return srv;
}

async function main() {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const [cmd = 'status', dir] = args.filter((a) => !a.startsWith('--'));
  const projectDir = path.resolve(dir || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  // no folder given: a running office of a parent folder counts (the shell may be in a subfolder)
  const key = dir || process.env.CLAUDE_PROJECT_DIR ? projectKey(projectDir) : nearestProject(projectDir);
  cleanLegacy();

  if ((cmd === 'start' || cmd === 'doctor') && !(fs.existsSync(projectDir) && fs.statSync(projectDir).isDirectory())) {
    console.log(`Project folder not found: ${projectDir}`);
    console.log('Open a terminal in your project folder and run the command without a folder argument.');
    process.exit(1);
  }

  if (cmd === 'start') {
    const { started, info } = await ensureServer(key);
    if (!info) {
      console.log('Agent Office could not start. Diagnosis:\n');
      await doctor(key);
      process.exit(1);
    }
    // once the premium office is built (/agent-office:premium), open that one
    const page = pageFor(flags);
    const [main, ...alt] = (info.urls?.length ? info.urls : [info.base]).map((u) => u + page);
    console.log(`Agent Office ${started ? 'started' : 'is already running'}: ${main}${page ? '  (premium office; the free one is at the same address without /premium)' : ''}`);
    if (alt.length) console.log(`If that does not open, try: ${alt.join('  or  ')}`);
    if (info.port && info.port !== DEFAULT_PORT) console.log(`Port ${DEFAULT_PORT} was not usable (${(info.tried ?? []).join(', ') || 'busy'}), so port ${info.port} is used.`);
    console.log(`Project: ${info.project}`);
    if (info.docker !== undefined) console.log(`Docker: ${info.docker}. Log files watched: ${info.logs}. Config: ${info.config ?? 'none (.agent-office.json)'}`);
    const others = listOffices().filter((o) => o.project !== key);
    if (others.length) console.log(`Other projects' offices: ${others.map((o) => `${o.name || path.basename(o.project)} ${baseOf(o)}`).join(', ')}`);
    if (flags.has('--open') && openBrowser(main)) console.log('Opened in your browser.');
  } else if (cmd === 'open') {
    const s = findOffice(key);
    if (!s) {
      console.log(`The office for ${key} is not running. Start it with: ctl.mjs start --open`);
      const others = listOffices();
      if (others.length) console.log(`Running offices: ${others.map((o) => `${o.project} ${baseOf(o)}`).join(', ')}`);
      process.exit(1);
    }
    const url = baseOf(s) + pageFor(flags);
    openBrowser(url);
    console.log(`Opened ${url}`);
  } else if (cmd === 'stop') {
    const targets = flags.has('--all') ? listOffices() : [readState(key)].filter(Boolean);
    if (!targets.length) { console.log(flags.has('--all') ? 'No Agent Office is running.' : `Agent Office is not running for ${key}.`); return; }
    for (const s of targets) {
      const r = await stopOffice(s);
      console.log(r === 'stopped' ? `Agent Office stopped (${s.project}).` : `Agent Office for ${s.project}: ${r}.`);
    }
  } else if (cmd === 'doctor') {
    await doctor(key);
  } else {
    const list = listOffices();
    if (!list.length) { console.log('No Agent Office is running.'); return; }
    console.log(`${list.length} office${list.length > 1 ? 's' : ''} running:`);
    for (const s of list) console.log(`  ${s.project === key ? '*' : ' '} ${s.project}  ${baseOf(s)}  pid ${s.pid}`);
  }
}

if (process.argv[1] && path.basename(process.argv[1]) === 'ctl.mjs') main();
