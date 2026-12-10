import { describe, it, expect, beforeEach } from 'vitest';
import { handleEvent, stopLive } from '../src/live.js';
import { S } from './helpers.js';

const TEAM = [{ id: 'backend' }, { id: 'frontend' }];
const ask = (extra = {}) => ({ hook: 'Notification', session_id: 's1', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash', ...extra });

beforeEach(() => {
  stopLive(); S().setMode('live');
  handleEvent({ hook: 'Snapshot', project: 'p', team: TEAM, services: [], logs: [] });
});

describe('Claude is waiting for you (Notification)', () => {
  it('a permission prompt with no sub-agent running: the manager raises a hand, the next tool call lowers it', () => {
    handleEvent(ask());
    expect(S().agents.manager.needs).toMatchObject({ kind: 'approval', text: 'Claude needs your permission to use Bash', session: 's1' });
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Bash', input: { command: 'ls' } });
    expect(S().agents.manager.needs).toBeNull();
  });

  it('goes to the running foreground sub-agent; a background agent\'s work does not clear it', () => {
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Agent', tool_use_id: 't1', input: { subagent_type: 'frontend', description: 'form' } });
    handleEvent(ask());
    expect(S().agents.frontend.needs?.kind).toBe('approval');
    expect(S().agents.manager.needs).toBeNull();
    // another agent works meanwhile: the frontend is still waiting
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Read', agent_type: 'backend', input: { file_path: 'a.ts' } });
    expect(S().agents.frontend.needs?.kind).toBe('approval');
    // the frontend moves again
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Write', agent_type: 'frontend', input: { file_path: 'b.tsx' } });
    expect(S().agents.frontend.needs).toBeNull();
  });

  it('in Claude\'s real order: PreToolUse, the prompt, then PostToolUse once you approve', () => {
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Agent', tool_use_id: 't1', input: { subagent_type: 'backend', description: 'api' } });
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Bash', agent_type: 'backend', input: { command: 'rm -rf build' } });
    handleEvent(ask());
    expect(S().agents.backend.needs?.kind).toBe('approval');
    handleEvent({ hook: 'PostToolUse', session_id: 's1', tool: 'Bash', agent_type: 'backend', input: { command: 'rm -rf build' } });
    expect(S().agents.backend.needs).toBeNull();
  });

  it('denied: no PostToolUse comes; the agent\'s next tool call clears it', () => {
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Agent', tool_use_id: 't1', input: { subagent_type: 'backend', description: 'api' } });
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Bash', agent_type: 'backend', input: { command: 'rm -rf /' } });
    handleEvent(ask());
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Read', agent_type: 'backend', input: { file_path: 'x' } });
    expect(S().agents.backend.needs).toBeNull();
  });

  it('a denial ends the turn: Stop clears every wait in that session, not in others', () => {
    handleEvent(ask());
    handleEvent(ask({ session_id: 's2' }));
    expect(S().agents.manager.needs.session).toBe('s2');
    handleEvent({ hook: 'Stop', session_id: 's1' });
    expect(S().agents.manager.needs?.session).toBe('s2'); // another session's wait stays
    handleEvent({ hook: 'Stop', session_id: 's2' });
    expect(S().agents.manager.needs).toBeNull();
  });

  it('idle_prompt is the quiet "your turn"; the next prompt clears it', () => {
    handleEvent(ask({ notification_type: 'idle_prompt', message: 'Claude is waiting for your input' }));
    expect(S().agents.manager.needs.kind).toBe('input');
    expect(S().agents.manager.bubble).not.toMatch(/✋/); // no hand bubble for the quiet one
    handleEvent({ hook: 'UserPromptSubmit', session_id: 's1', prompt: 'next' });
    expect(S().agents.manager.needs).toBeNull();
  });

  it('questions (elicitation) count; their completion clears them', () => {
    handleEvent(ask({ notification_type: 'elicitation_dialog', message: 'Pick a database' }));
    expect(S().agents.manager.needs.kind).toBe('question');
    handleEvent(ask({ notification_type: 'elicitation_complete', message: '' }));
    expect(S().agents.manager.needs).toBeNull();
  });

  it('other notification types are only logged', () => {
    handleEvent(ask({ notification_type: 'auth_success', message: 'Signed in' }));
    expect(S().agents.manager.needs).toBeNull();
    expect(S().feed[0].text).toBe('Signed in');
  });

  it('older Claude versions without a type: a permission message still counts', () => {
    handleEvent(ask({ notification_type: undefined }));
    expect(S().agents.manager.needs?.kind).toBe('approval');
    handleEvent(ask({ notification_type: undefined, message: 'Something else happened' }));
    expect(S().agents.manager.needs?.kind).toBe('approval'); // a plain message does not end the wait
  });

  it('malformed notifications do not crash or raise a hand', () => {
    for (const bad of [{ message: 42 }, { message: null, notification_type: 7 }, { notification_type: 'permission_prompt', message: { x: 1 } }]) {
      expect(() => handleEvent({ hook: 'Notification', ...bad })).not.toThrow();
    }
  });
});

describe('tool calls and files per agent', () => {
  it('counts tools and keeps the newest files first, without duplicates', () => {
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Edit', agent_type: 'backend', input: { file_path: '/src/a.ts' } });
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Read', agent_type: 'backend', input: { file_path: '/src/b.ts' } });
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Edit', agent_type: 'backend', input: { file_path: '/src/a.ts' } });
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Bash', agent_type: 'backend', input: { command: 'npm test' } });
    const a = S().agents.backend;
    expect(a.tools).toEqual({ Edit: 2, Read: 1, Bash: 1 });
    expect(a.files.map((f) => f.name)).toEqual(['a.ts', 'b.ts']);
    expect(a.files[0]).toMatchObject({ path: '/src/a.ts', tool: 'Edit' });
  });
});
