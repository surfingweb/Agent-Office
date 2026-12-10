#!/usr/bin/env node
// Claude Code runs this script on every hook event (JSON on stdin) and waits for it.
// It sends the event to this project's office. It never exits with an error and never waits
// long, so Claude is not slowed down. Only what every event needs is imported up front; the
// server starter (ctl.mjs) and the Codex adapter are loaded only when they are used.
import { post, projectOf, findOffice } from './net.mjs';

// With `--codex` (hooks/codex.json) it takes Codex CLI events.
// stdout always stays empty: Codex adds SessionStart / UserPromptSubmit output to the model (costs tokens).
const CODEX = process.argv.includes('--codex');

const trim = (v, n = 300) => (typeof v === 'string' && v.length > n ? v.slice(0, n) + '…' : v);

const slimInput = (input) => {
  if (!input || typeof input !== 'object') return undefined;
  const out = {};
  for (const k of ['file_path', 'command', 'pattern', 'url', 'query', 'description', 'subagent_type', 'path']) {
    if (input[k] !== undefined) out[k] = trim(input[k], 200);
  }
  if (input.prompt) out.prompt = trim(input.prompt, 160);
  return out;
};

// Did a Bash call print errors? (PostToolUse: the command ran, but stderr may hold an error)
const bashTrouble = (resp) => {
  if (!resp || typeof resp !== 'object') return undefined;
  const err = typeof resp.stderr === 'string' ? resp.stderr.trim() : '';
  return err ? trim(err.split('\n').slice(-3).join(' | '), 200) : undefined;
};

let raw = '';
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', async () => {
  try {
    const e = JSON.parse(raw);
    const hook = e.hook_event_name;
    // the project these events belong to; only that project's office receives them
    const project = projectOf(e.cwd);

    // a new session, or a prompt after the office stopped for being idle, starts the project's office
    if ((hook === 'SessionStart' || hook === 'UserPromptSubmit') && process.env.AGENT_OFFICE_AUTOSTART !== '0' && !findOffice(project)) {
      const { ensureServer } = await import('./ctl.mjs');
      await ensureServer(project, 1500);
    }

    if (CODEX) {
      // Codex CLI: events are turned into the same shape the office knows from Claude
      const [{ fromCodex, fileMemo }, { severityOf, legacyLevel }] = await Promise.all([import('./codex.mjs'), import('./severity.mjs')]);
      const evs = fromCodex(e, fileMemo());
      for (const ev of evs) {
        if (!ev.stderr) continue;
        const s = severityOf(ev.stderr) ?? 'moderate';
        ev.stderr_severity = s;
        ev.stderr_level = legacyLevel(s);
      }
      if (evs.length) await post(evs, { project });
      return process.exit(0);
    }

    const ev = {
      hook,
      tool: e.tool_name,
      input: slimInput(e.tool_input),
      tool_use_id: e.tool_use_id,
      prompt: trim(e.prompt, 200),
      session_id: e.session_id,
      agent_id: e.agent_id,
      agent_type: e.agent_type,
      error: trim(e.error, 300),
      is_interrupt: e.is_interrupt,
      // Notification: Claude is waiting for you (approval, a question, or your next message)
      message: hook === 'Notification' ? trim(e.message, 200) : undefined,
      title: hook === 'Notification' ? trim(e.title, 80) : undefined,
      notification_type: hook === 'Notification' && typeof e.notification_type === 'string' ? e.notification_type.slice(0, 40) : undefined,
      stderr: e.tool_name === 'Bash' ? bashTrouble(e.tool_response) : undefined,
      cwd: e.cwd,
      // a background sub-agent (Task/Agent tool) returns at once; it really ends later with SubagentStop
      async: hook === 'PostToolUse' && e.tool_response && typeof e.tool_response === 'object'
        && (e.tool_response.isAsync === true || e.tool_response.status === 'async_launched') ? true : undefined,
    };
    if (ev.stderr || hook === 'PostToolUseFailure') {
      const { severityOf, legacyLevel, maxSev } = await import('./severity.mjs');
      if (ev.stderr) {
        const s = severityOf(ev.stderr) ?? 'info';
        ev.stderr_severity = s;
        ev.stderr_level = legacyLevel(s);
      }
      if (hook === 'PostToolUseFailure') {
        // failed tool → moderate; a Bash command with a non-zero exit → major; higher if the error text says so
        const base = e.tool_name === 'Bash' && /^Exit code [1-9]/.test(String(e.error || '')) ? 'major' : 'moderate';
        const fromText = severityOf(String(e.error || '').split('\n').slice(1).join('\n')) ?? 'info';
        ev.severity = maxSev(base, fromText);
      }
    }
    if (hook === 'StopFailure') ev.severity = 'major';
    // awaited: the next hook (e.g. PostToolUse) starts only after this one has been delivered
    await post(ev, { project });
  } catch {} // office closed or bad input: Claude carries on
  process.exit(0);
});
