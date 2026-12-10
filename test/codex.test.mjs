// Codex adapter tests: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fromCodex, patchFiles, bashTrouble, fileMemo } from '../plugin/office/codex.mjs';
import { computeTeam } from '../plugin/office/team.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OFFICE = path.join(ROOT, 'plugin', 'office');
const common = { session_id: 'thr_1', cwd: '/work', transcript_path: null, model: 'm', permission_mode: 'default' };

const PATCH = `*** Begin Patch
*** Update File: src/app.js
@@
-old
+new
*** Add File: src/new.js
+hello
*** End Patch`;

test('patchFiles reads every file in an apply_patch body', () => {
  assert.deepEqual(patchFiles(PATCH), [{ op: 'Update', path: 'src/app.js' }, { op: 'Add', path: 'src/new.js' }]);
  assert.deepEqual(patchFiles(undefined), []);
});

test('bashTrouble looks for an error in the last lines, but not in read-only output', () => {
  assert.match(bashTrouble('npm test', 'ok 1\nok 2\nTypeError: x is undefined\n    at main.js:3'), /TypeError/);
  assert.equal(bashTrouble('npm test', 'retry after error\nok 1\nok 2\n12 passed'), undefined, 'only the last 3 lines count');
  assert.equal(bashTrouble('grep -rn error src', 'src/a.js:3: throw new Error(x)'), undefined);
  assert.equal(bashTrouble('npm run build', ''), undefined);
});

test('apply_patch becomes Edit with the first file name', () => {
  const [ev] = fromCodex({ ...common, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_use_id: 'c1', tool_input: { command: PATCH } });
  assert.equal(ev.hook, 'PreToolUse');
  assert.equal(ev.tool, 'Edit');
  assert.equal(ev.input.file_path, 'src/app.js +1');
});

test('Bash keeps the command; an error at the end makes the agent panic', () => {
  const pre = fromCodex({ ...common, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'c2', tool_input: { command: 'npm test' } });
  assert.deepEqual(pre[0].input, { command: 'npm test' });
  assert.equal(pre[0].agent_type, undefined, 'main thread → manager');
  const ok = fromCodex({ ...common, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'c2', tool_input: { command: 'npm test' }, tool_response: '12 passed' });
  assert.equal(ok[0].stderr, undefined);
  const bad = fromCodex({ ...common, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'c2', tool_input: { command: 'npm test' }, tool_response: 'Error: Cannot find module x\nnpm ERR! Test failed.' });
  assert.equal(bad[0].hook, 'PostToolUse');
  assert.equal(bad[0].stderr_level, 'error');
  assert.match(bad[0].stderr, /Cannot find module/);
});

test('tool calls inside a sub-agent belong to that sub-agent', () => {
  const [ev] = fromCodex({ ...common, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'c3', agent_id: 'thr_9', agent_type: 'reviewer', tool_input: { command: 'cargo test' } });
  assert.equal(ev.agent_type, 'reviewer');
  const [anon] = fromCodex({ ...common, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'c4', agent_id: 'thr_8', agent_type: 'default', tool_input: { command: 'ls' } });
  assert.equal(anon.agent_type, 'helper');
});

test('sub-agents walk in on SubagentStart and leave on SubagentStop', () => {
  const [start] = fromCodex({ ...common, hook_event_name: 'SubagentStart', turn_id: 't', agent_id: 'a7', agent_type: 'explorer' });
  assert.equal(start.hook, 'PreToolUse');
  assert.equal(start.tool, 'Agent');
  assert.equal(start.input.subagent_type, 'explorer');
  const [stop] = fromCodex({ ...common, hook_event_name: 'SubagentStop', turn_id: 't', agent_id: 'a7', agent_type: 'explorer', stop_hook_active: false });
  assert.equal(stop.hook, 'PostToolUse');
  assert.equal(stop.tool_use_id, start.tool_use_id);
});

test('spawn_agent hands its task to the sub-agent that starts next; other agent tools are skipped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ao-memo-'));
  const memo = fileMemo(dir);
  assert.deepEqual(fromCodex({ ...common, hook_event_name: 'PreToolUse', tool_name: 'spawn_agent', tool_use_id: 'c5', tool_input: { message: 'Find the flaky test', agent_type: 'explorer' } }, memo), []);
  assert.deepEqual(fromCodex({ ...common, hook_event_name: 'PreToolUse', tool_name: 'spawn_agent', tool_use_id: 'c6', tool_input: { message: 'Write the changelog' } }, memo), []);
  const [a] = fromCodex({ ...common, hook_event_name: 'SubagentStart', agent_id: 'x1', agent_type: 'default' }, memo);
  assert.equal(a.input.subagent_type, 'helper');
  assert.equal(a.input.description, 'Write the changelog');
  const [b] = fromCodex({ ...common, hook_event_name: 'SubagentStart', agent_id: 'x2', agent_type: 'explorer' }, memo);
  assert.equal(b.input.description, 'Find the flaky test');
  const [c] = fromCodex({ ...common, hook_event_name: 'SubagentStart', agent_id: 'x3', agent_type: 'explorer' }, memo);
  assert.equal(c.input.description, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(fromCodex({ ...common, hook_event_name: 'PostToolUse', tool_name: 'spawn_agent', tool_input: {}, tool_response: '{}' }), []);
  assert.deepEqual(fromCodex({ ...common, hook_event_name: 'PreToolUse', tool_name: 'wait_agent', tool_input: {} }), []);
  assert.deepEqual(fromCodex({ ...common, hook_event_name: 'PreToolUse', tool_name: 'multi_agent_v1close_agent', tool_input: {} }), []);
  // Codex 0.17x names them with a "collaboration" namespace (seen in a real run)
  for (const name of ['collaborationwait_agent', 'collaborationsend_message', 'collaboration.wait_agent', 'collaborationclose_agent']) {
    assert.deepEqual(fromCodex({ ...common, hook_event_name: 'PreToolUse', tool_name: name, tool_input: {} }), [], name);
  }
  const memo2 = { list: [], put(s, a, t) { this.list.push({ s, a, t }); }, take() {} };
  assert.deepEqual(fromCodex({ ...common, hook_event_name: 'PreToolUse', tool_name: 'collaborationspawn_agent', tool_input: { message: 'Add the endpoint', agent_type: 'backend' } }, memo2), []);
  assert.deepEqual(memo2.list.map((x) => [x.a, x.t]), [['backend', 'Add the endpoint']]);
  // a normal tool that merely ends in "wait" is still shown
  assert.equal(fromCodex({ ...common, hook_event_name: 'PreToolUse', tool_name: 'mcp__timer__await', tool_input: {} }).length, 1);
  assert.deepEqual(fromCodex({ ...common, hook_event_name: 'SessionStart', source: 'compact' }), []);
  assert.equal(fromCodex({ ...common, hook_event_name: 'SessionStart', source: 'startup' })[0].hook, 'SessionStart');
  assert.equal(fromCodex({ ...common, hook_event_name: 'Interrupt', turn_id: 't' })[0].hook, 'Stop');
  assert.deepEqual(fromCodex({ ...common, hook_event_name: 'PreModelRequest' }), []);
});

test('Codex custom agents in .codex/agents/*.toml get rooms', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ao-team-'));
  fs.mkdirSync(path.join(dir, '.codex', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.codex', 'agents', 'reviewer.toml'), 'name = "reviewer"\ndescription = "Reviews diffs"\ndeveloper_instructions = """\nBe strict.\n"""\n');
  assert.deepEqual(computeTeam(dir, {}), [{ id: 'reviewer', description: 'Reviews diffs' }]);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- End to end: real server, real hook process ----------
const PORT = 4960;

function runHook(env, payload) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(OFFICE, 'hook.mjs'), '--codex'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (c) => (out += c));
    p.on('exit', (code) => resolve({ code, out }));
    p.stdin.end(JSON.stringify(payload));
  });
}

test('hook --codex posts to the office and prints nothing', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ao-e2e-'));
  const project = path.join(tmp, 'project');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, '.agent-office.json'), JSON.stringify({ docker: false }));
  const env = { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp, AGENT_OFFICE_RUN_DIR: path.join(tmp, 'run'), AGENT_OFFICE_PORT: String(PORT), AGENT_OFFICE_AUTOSTART: '0', AGENT_OFFICE_PROJECT: project };
  const server = spawn(process.execPath, [path.join(OFFICE, 'server.mjs')], { cwd: project, env, stdio: 'ignore' });
  t.after(() => { server.kill(); fs.rmSync(tmp, { recursive: true, force: true }); });

  // wait for the server
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/health`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }

  const got = [];
  const req = http.get(`http://127.0.0.1:${PORT}/events`, (res) => {
    let buf = '';
    res.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = chunk.split('\n').find((l) => l.startsWith('data: ')); // after an optional `id:` line
        if (data) got.push(JSON.parse(data.slice(6)));
      }
    });
  });
  t.after(() => req.destroy());
  await new Promise((r) => setTimeout(r, 300));

  const prompt = await runHook(env, { ...common, hook_event_name: 'UserPromptSubmit', turn_id: 't', prompt: 'fix the tests' });
  assert.equal(prompt.code, 0);
  assert.equal(prompt.out, '', 'UserPromptSubmit must print nothing (stdout becomes model context)');

  const edit = await runHook(env, { ...common, hook_event_name: 'PreToolUse', turn_id: 't', tool_name: 'apply_patch', tool_use_id: 'c1', tool_input: { command: PATCH } });
  assert.equal(edit.out, '');

  const stop = await runHook(env, { ...common, hook_event_name: 'Stop', turn_id: 't', stop_hook_active: false, last_assistant_message: 'done' });
  assert.equal(stop.code, 0);
  assert.equal(stop.out, '', 'Stop prints nothing (empty stdout is success in Codex)');

  await new Promise((r) => setTimeout(r, 300));
  const hooks = got.map((e) => e.hook);
  assert.deepEqual(hooks, ['Snapshot', 'UserPromptSubmit', 'PreToolUse', 'Stop']);
  assert.equal(got[2].tool, 'Edit');
  assert.equal(got[2].input.file_path, 'src/app.js +1');
});

test('hook --codex never fails when the office is closed', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ao-off-'));
  const env = { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp, AGENT_OFFICE_RUN_DIR: path.join(tmp, 'run'), AGENT_OFFICE_PORT: '4965', AGENT_OFFICE_AUTOSTART: '0' };
  const r = await runHook(env, { ...common, hook_event_name: 'SubagentStop', agent_id: 'a', agent_type: 'worker' });
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
  const bad = await new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(OFFICE, 'hook.mjs'), '--codex'], { env });
    let out = '';
    p.stdout.on('data', (c) => (out += c));
    p.on('exit', (code) => resolve({ code, out }));
    p.stdin.end('not json');
  });
  assert.equal(bad.code, 0);
  assert.equal(bad.out, '');
  fs.rmSync(tmp, { recursive: true, force: true });
});
