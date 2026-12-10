// "Test events": a short scripted session for trying Live mode without Claude. It runs only in
// this browser (straight into handleEvent) and is never sent to the server, so other viewers and
// the server's cache never see the fake service.
import { useOffice } from './store.js';
import { handleEvent } from './live.js';
import { tr } from './i18n.js';

const SVC = { hook: 'Service', id: 'docker:demo-api-1', name: 'demo-api-1', kind: 'docker', agent: 'backend' };
export const DEMO = [
  { hook: 'SessionStart' },
  { ...SVC, state: 'up', detail: 'Up 1 second' },
  { hook: 'UserPromptSubmit', prompt: tr('Add a login page and an API') },
  { hook: 'PreToolUse', tool: 'Agent', tool_use_id: 'demo1', input: { subagent_type: 'backend', description: tr('Write the login API') } },
  { hook: 'PreToolUse', tool: 'Read', agent_type: 'backend', input: { file_path: 'src/server/routes.ts' } },
  { hook: 'PreToolUse', tool: 'Agent', tool_use_id: 'demo2', input: { subagent_type: 'frontend', description: tr('Login form') } },
  { hook: 'PreToolUse', tool: 'Edit', agent_type: 'backend', input: { file_path: 'src/server/auth.ts' } },
  // Claude's order: the tool call, then (after about 6 s) the permission prompt, then the tool runs
  { hook: 'PreToolUse', tool: 'Write', agent_type: 'frontend', input: { file_path: 'src/pages/Login.tsx' } },
  { hook: 'Notification', notification_type: 'permission_prompt', message: tr('Claude needs your permission to use Write') },
  { hook: 'PostToolUse', tool: 'Write', agent_type: 'frontend', input: { file_path: 'src/pages/Login.tsx' } },
  { hook: 'PostToolUseFailure', tool: 'Bash', agent_type: 'backend', input: { command: 'npm test' }, error: 'Exit code 1\nError: Cannot find module \'express\'' },
  { hook: 'Log', agent: 'backend', source: 'demo-api-1', kind: 'docker', level: 'error', text: 'FATAL: database connection lost' },
  { ...SVC, state: 'down', detail: 'Exited (1) 1 second ago' },
  { hook: 'PostToolUse', tool: 'Agent', tool_use_id: 'demo2' },
  { ...SVC, state: 'up', detail: 'Up 1 second' },
  { hook: 'PostToolUse', tool: 'Agent', tool_use_id: 'demo1' },
  { hook: 'Stop' },
];
// the demo service leaves the list at the end (or when the demo is cancelled)
const CLEANUP = { ...SVC, state: 'removed', detail: 'demo finished' };

let token = 0;
let active = false;
export const demoRunning = () => active;

// Plays the demo; resolves when it ends or is cancelled. A second call while it runs does nothing.
export async function runDemo({ gap = 1800, downGap = 7000 } = {}) {
  if (active) return false;
  active = true;
  const my = ++token;
  const live = () => my === token && useOffice.getState().mode === 'live';
  try {
    for (const ev of DEMO) {
      if (!live()) break;
      handleEvent(ev);
      const slow = (ev.hook === 'Service' && ev.state === 'down') || ev.hook === 'Notification';
      await new Promise((r) => setTimeout(r, slow ? downGap : gap));
    }
  } finally {
    if (my === token) {
      if (useOffice.getState().services[SVC.id]) handleEvent(CLEANUP);
      active = false;
    }
  }
  return true;
}

// Stops a running demo (mode switch, unmount).
export function stopDemo() { token++; active = false; }
