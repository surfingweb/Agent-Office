// Converts Codex CLI events into the shape the office understands (same as Claude Code).
// hook.mjs --codex uses this. Node built-ins only.
//   Codex: apply_patch              → office: Edit / Write <file>
//   Codex: Bash, error line at end → office: agent panics
//   Codex: SubagentStart / Stop     → office: walks to the sub-agent desk and back
//   Codex: spawn_agent              → task text is remembered and shown at the agent desk on SubagentStart
//   Codex: wait_agent, close_agent … → skipped
//   Codex: Interrupt                → office: Stop
// Per the Codex source (openai/codex): Bash tool_response is only the output text (no exit code),
// no PostToolUse arrives for a failed apply_patch, and tools inside a sub-agent carry agent_type.
import fs from 'node:fs';
import path from 'node:path';
import { trim, levelOf, RUN_DIR } from './common.mjs';

// The spawn_agent task is kept in a file until SubagentStart arrives (each hook is a separate process)
export function fileMemo(dir = RUN_DIR) {
  const file = path.join(dir, 'codex-tasks.json');
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } };
  const write = (list) => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(list)); } catch {} };
  return {
    put(session, agent, task) {
      const now = Date.now();
      write([...read().filter((t) => now - t.at < 120_000), { session, agent, task, at: now }].slice(-20));
    },
    take(session, agent) {
      const list = read();
      let i = list.findIndex((t) => t.session === session && t.agent === agent);
      if (i < 0) i = list.findIndex((t) => t.session === session);
      if (i < 0) return undefined;
      const [t] = list.splice(i, 1);
      write(list);
      return t.task;
    },
  };
}
const noMemo = { put() {}, take() {} };

// Tools that manage sub-agents. The name may have a namespace prefix:
// "multi_agent_v1spawn_agent" (old), "collaborationwait_agent" (Codex 0.17x), or with a separator.
const NS = '(?:(?:multi_agent_v\\d+|collaboration)[_.:]?)?';
const AGENT_TOOL = new RegExp(`^${NS}(spawn_agent|send_input|send_message|followup_task|resume_agent|wait_agent|wait|list_agents|close_agent|interrupt_agent)$`);
const SPAWN = new RegExp(`^${NS}spawn_agent$`);

// Codex calls a sub-agent with no role "default"; in the office the room name is "helper"
export const role = (t) => (t && t !== 'default' ? String(t) : 'helper');

// Files from the apply_patch text: "*** Add File: a.js", "*** Update File: b.js", "*** Delete File: c.js"
export function patchFiles(patch) {
  if (typeof patch !== 'string') return [];
  const out = [];
  for (const m of patch.matchAll(/^\*\*\* (Add|Update|Delete) File: (.+)$/gm)) out.push({ op: m[1], path: m[2].trim() });
  return out;
}

const asText = (v) => (typeof v === 'string' ? v : v == null ? '' : (() => { try { return JSON.stringify(v); } catch { return ''; } })());

// Commands whose output is just data: the word "error" inside is not a failure (grep error, cat log …)
const READS = /^\s*(sudo\s+)?(cat|less|more|head|tail|grep|egrep|rg|ag|ack|sed\s+-n|awk|ls|find|fd|tree|wc|sort|uniq|diff|jq|echo|printf|which|type|man|git\s+(log|diff|show|status|grep|blame))\b/;

// In addition to levelOf: TypeError: / ModuleNotFoundError: / FAILED / npm ERR!
const ERR_LIKE = /\b\w+(Error|Exception):|\bFAIL(ED)?\b|npm ERR!/;

// Is there an error in the last 3 meaningful lines of Bash output → short text
export function bashTrouble(command, response) {
  if (typeof command === 'string' && READS.test(command)) return undefined;
  const lines = asText(response).split('\n').map((l) => l.trim()).filter(Boolean).slice(-3);
  if (!lines.some((l) => levelOf(l) === 'error' || ERR_LIKE.test(l))) return undefined;
  return trim(lines.join(' | '), 200);
}

// Tool name and input for the office: Bash → Bash, apply_patch → Edit/Write + file_path
function tool(e) {
  const name = e.tool_name;
  const input = e.tool_input && typeof e.tool_input === 'object' ? e.tool_input : {};
  if (name === 'apply_patch') {
    const files = patchFiles(input.command);
    const first = files[0];
    const more = files.length > 1 ? ` +${files.length - 1}` : '';
    return { tool: first?.op === 'Add' ? 'Write' : 'Edit', input: first ? { file_path: first.path + more } : {} };
  }
  if (name === 'Bash') return { tool: 'Bash', input: { command: trim(asText(input.command), 200) } };
  const slim = {};
  for (const k of ['file_path', 'path', 'pattern', 'url', 'query']) if (typeof input[k] === 'string') slim[k] = trim(input[k], 200);
  return { tool: name, input: slim };
}

// One Codex event → 0 or more office events
export function fromCodex(e, memo = noMemo) {
  const hook = e.hook_event_name;
  const base = { session_id: e.session_id, cwd: e.cwd, source: 'codex' };
  // event inside a sub-agent: who is running it (absent in the main flow → manager)
  const who = e.agent_id || e.agent_type ? { agent_type: role(e.agent_type) } : {};

  switch (hook) {
    case 'SessionStart':
      // compact happens mid-session — do not restart the office
      return e.source === 'compact' ? [] : [{ ...base, hook }];
    case 'SessionEnd':
      return [{ ...base, hook }];
    case 'UserPromptSubmit':
      return [{ ...base, hook, prompt: trim(e.prompt, 200) }];
    case 'Stop':
    case 'Interrupt':
      return [{ ...base, hook: 'Stop', is_interrupt: hook === 'Interrupt' || undefined }];
    case 'SubagentStart':
    case 'SubagentStop': {
      // the office shows this like Claude's Agent tool; the ids match, so they pair correctly
      const agent = role(e.agent_type);
      const input = { subagent_type: agent };
      if (hook === 'SubagentStart') input.description = memo.take(e.session_id, agent);
      const ev = { ...base, tool: 'Agent', tool_use_id: `codex-agent:${e.agent_id ?? agent}`, input };
      return [{ ...ev, hook: hook === 'SubagentStart' ? 'PreToolUse' : 'PostToolUse' }];
    }
    case 'PreToolUse':
    case 'PostToolUse': {
      const name = e.tool_name;
      if (hook === 'PreToolUse' && SPAWN.test(name)) {
        // save the task text for SubagentStart (no text arrives there)
        const input = e.tool_input || {};
        const task = asText(input.message || input.task_name || '').trim();
        if (task) memo.put(e.session_id, role(input.agent_type), trim(task, 160));
        return [];
      }
      if (AGENT_TOOL.test(name)) return [];
      const t = tool(e);
      const ev = { ...base, ...who, hook, tool: t.tool, input: t.input, tool_use_id: e.tool_use_id };
      if (hook === 'PostToolUse' && name === 'Bash') {
        const trouble = bashTrouble(e.tool_input?.command, e.tool_response);
        if (trouble) Object.assign(ev, { stderr: trouble, stderr_level: 'error' });
      }
      return [ev];
    }
    default:
      return [];
  }
}
