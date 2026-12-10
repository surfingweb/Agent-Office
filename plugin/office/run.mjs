#!/usr/bin/env node
// Runs a terminal command and also sends its output to an agent in this project's office.
//   node run.mjs --agent backend -- npm run dev
//   node run.mjs --agent frontend --name web -- pnpm dev
//   node run.mjs --project ../shop -- docker compose logs -f
// Output shows in the terminal as usual. If the command fails the agent goes to the lounge;
// on error lines it panics.
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { trim, resolveAgent, loadConfig, makeClassifier } from './common.mjs';
import { post, findOffice, getJson, baseOf, projectOf, projectKey, nearestProject } from './net.mjs';

const USAGE = 'Usage: run.mjs [--agent <name>] [--name <label>] [--project <dir>] -- <command> [args...]';
const VALUED = new Set(['agent', 'name', 'project']);

// Options before `--`. Known options take the next word as their value (or --opt=value);
// an unknown or valueless flag is skipped on its own and never shifts the rest.
function parseArgs(argv) {
  const sep = argv.indexOf('--');
  if (sep < 0 || sep === argv.length - 1) return null;
  const opts = {};
  const warnings = [];
  for (let i = 0; i < sep; i++) {
    const a = argv[i];
    const m = a.match(/^--?([^=]+)(?:=(.*))?$/);
    if (!m) { warnings.push(`ignored argument: ${a}`); continue; }
    const [, k, inline] = m;
    if (!VALUED.has(k)) { warnings.push(`unknown option: ${a}`); continue; }
    if (inline !== undefined) { opts[k] = inline; continue; }
    const v = argv[i + 1];
    if (i + 1 < sep && !v.startsWith('-')) { opts[k] = v; i++; }
    else warnings.push(`option ${a} needs a value`);
  }
  return { opts, cmd: argv.slice(sep + 1), warnings };
}

const parsed = parseArgs(process.argv.slice(2));
if (!parsed) { console.error(USAGE); process.exit(2); }
const { opts, cmd, warnings } = parsed;
for (const w of warnings) console.error(`run.mjs: ${w}`);

const project = opts.project ? projectKey(opts.project)
  : process.env.AGENT_OFFICE_PROJECT || process.env.CLAUDE_PROJECT_DIR ? projectOf()
  : nearestProject(process.cwd()); // run from a subfolder: the parent project's office
const name = opts.name || `$ ${cmd.join(' ')}`.slice(0, 40);
// Without --agent: map the command to a role of the office's team
let team = [];
{
  const s = findOffice(project);
  if (s) team = (await getJson(baseOf(s), '/team', 400))?.team ?? [];
}
const agent = opts.agent || resolveAgent(cmd.join(' '), {}, team.length ? team : [{ id: 'backend' }, { id: 'frontend' }, { id: 'devops' }]);
const id = `term:${process.pid}`;
const send = (events, timeout = 800) => post(events, { project, timeout });

let queue = [];
let sending = Promise.resolve();
const flush = () => {
  if (!queue.length) return sending;
  const q = queue;
  queue = [];
  sending = sending.then(() => send(q)); // in order, one batch at a time
  return sending;
};
setInterval(flush, 250).unref();

const sev = makeClassifier(loadConfig(project));
let perSec = 0;
setInterval(() => { perSec = 0; }, 1000).unref();

sending = send({ hook: 'Service', id, name, kind: 'terminal', agent, state: 'up', severity: 'info', detail: cmd.join(' ') });

const child = spawn(cmd[0], cmd.slice(1), { stdio: ['inherit', 'pipe', 'pipe'], shell: process.platform === 'win32', windowsHide: true });

const handleLine = (line) => {
  // eslint-disable-next-line no-control-regex
  const text = line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
  if (!text) return;
  const c = sev.line(name, text);
  if (!c) return;
  if (c.level !== 'error' && ++perSec > 4) return;
  queue.push({ hook: 'Log', source: name, kind: 'terminal', agent, level: c.level, severity: c.severity, key: c.key, count: c.count, text: trim(text, 280) });
};
// stdout and stderr each keep their own unfinished last line
const streams = [];
const pipe = (from, to) => {
  const decoder = new StringDecoder('utf8');
  const st = { rest: '', end() { const t = this.rest + decoder.end(); this.rest = ''; if (t) handleLine(t); } };
  streams.push(st);
  from.on('data', (buf) => {
    to.write(buf);
    const lines = (st.rest + decoder.write(buf)).split('\n');
    st.rest = lines.pop();
    if (st.rest.length > 64_000) { handleLine(st.rest); st.rest = ''; }
    for (const line of lines) handleLine(line);
  });
};
pipe(child.stdout, process.stdout);
pipe(child.stderr, process.stderr);

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));

let failed = false;
child.on('error', async (e) => {
  failed = true; // e.g. command not found; 'close' may follow, this handler ends the process
  console.error(e.message);
  await flush();
  await send({ hook: 'Service', id, name, kind: 'terminal', agent, state: 'down', severity: 'major', detail: e.message });
  process.exit(127);
});
// 'close' (not 'exit'): fires once both output streams are drained, so no last line is lost
child.on('close', async (code, signal) => {
  if (failed) return;
  for (const st of streams) st.end();
  await flush();
  const ok = code === 0 || signal === 'SIGINT' || signal === 'SIGTERM';
  await send({
    hook: 'Service', id, name, kind: 'terminal', agent, state: ok ? 'stopped' : 'down',
    severity: ok ? 'info' : 'major', // command exited non-zero → major
    detail: signal ? `signal ${signal}` : `exit code ${code}`,
  });
  process.exit(code ?? 1);
});
