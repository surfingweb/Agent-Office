import { describe, it, expect, beforeEach, vi } from 'vitest';
import { handleEvent, stopLive, catchUp, seenEvents } from '../src/live.js';
import { quietMinutes, STUCK_MS } from '../src/activity.js';
import { S } from './helpers.js';
import * as sound from '../src/sound.js';

const TEAM = [{ id: 'backend' }, { id: 'frontend' }];
const T0 = Date.parse('2026-12-10T09:00:00Z');

beforeEach(() => {
  stopLive(); S().setMode('live');
  handleEvent({ hook: 'Snapshot', project: 'p', team: TEAM, services: [] });
});

describe('catching up from the server history (page reload)', () => {
  it('a wait that was open before the reload is shown again, with its original time', () => {
    catchUp([
      { hook: 'UserPromptSubmit', session_id: 's1', prompt: 'deploy it', ts: T0, seq: 1 },
      { hook: 'PreToolUse', session_id: 's1', tool: 'Bash', tool_use_id: 'b1', input: { command: 'make deploy' }, ts: T0 + 1000, seq: 2 },
      { hook: 'Notification', session_id: 's1', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash', ts: T0 + 7000, seq: 3 },
    ]);
    expect(S().agents.manager.needs).toMatchObject({ kind: 'approval', at: T0 + 7000 });
    expect(S().feed[0].ts).toBe(T0 + 7000);
    expect(seenEvents()).toHaveLength(3);
  });

  it('is quiet: no panic, no alarm, no chime, no bubbles for things that already happened', () => {
    const alarm = vi.spyOn(sound, 'alarmSound');
    catchUp([
      { hook: 'PostToolUseFailure', session_id: 's1', tool: 'Bash', error: 'exit 1', ts: T0, seq: 1 },
      { hook: 'Notification', session_id: 's1', notification_type: 'permission_prompt', message: 'needs permission', ts: T0 + 1, seq: 2 },
    ]);
    expect(S().agents.manager.state).not.toBe('panic');
    expect(S().agents.manager.alarm).toBeNull();
    expect(S().agents.manager.bubble).toBe('');
    expect(alarm).not.toHaveBeenCalled();
    // the error still counts, and is on the timeline
    expect(S().agents.manager.errors).toBe(1);
    expect(S().marks.some((m) => m.kind === 'error' && m.ts === T0)).toBe(true);
    alarm.mockRestore();
  });

  it('a wait that was answered before the reload stays answered', () => {
    catchUp([
      { hook: 'PreToolUse', session_id: 's1', tool: 'Bash', tool_use_id: 'b1', ts: T0, seq: 1 },
      { hook: 'Notification', session_id: 's1', notification_type: 'permission_prompt', message: 'use Bash', ts: T0 + 1, seq: 2 },
      { hook: 'PostToolUse', session_id: 's1', tool: 'Bash', tool_use_id: 'b1', ts: T0 + 2, seq: 3 },
    ]);
    expect(S().agents.manager.needs).toBeNull();
  });
});

describe('which agent is waiting (several sub-agents at once)', () => {
  const spawn = (id, agent) => handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Agent', tool_use_id: id, input: { subagent_type: agent, description: 'x' } });

  it('the agent whose open tool call the prompt names, not the one started last', () => {
    spawn('t1', 'backend');
    spawn('t2', 'frontend');
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Bash', agent_type: 'backend', tool_use_id: 'b1', input: { command: 'npm test' } });
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Read', agent_type: 'frontend', tool_use_id: 'r1', input: { file_path: 'a.tsx' } });
    handleEvent({ hook: 'PostToolUse', session_id: 's1', tool: 'Read', agent_type: 'frontend', tool_use_id: 'r1' });
    handleEvent({ hook: 'Notification', session_id: 's1', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
    expect(S().agents.backend.needs?.kind).toBe('approval');
    expect(S().agents.backend.needs?.unsure).toBeUndefined();
    expect(S().agents.frontend.needs).toBeNull();
  });

  it('two agents both waiting on Bash: picks the newest call and says it is not sure', () => {
    spawn('t1', 'backend');
    spawn('t2', 'frontend');
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Bash', agent_type: 'backend', tool_use_id: 'b1' });
    handleEvent({ hook: 'PreToolUse', session_id: 's1', tool: 'Bash', agent_type: 'frontend', tool_use_id: 'b2' });
    handleEvent({ hook: 'Notification', session_id: 's1', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
    expect(S().agents.frontend.needs).toMatchObject({ kind: 'approval', unsure: 2 });
  });
});

describe('no activity for a while', () => {
  it('flags a busy agent with no events for 4+ minutes, but not one waiting for you', () => {
    const a = { id: 'backend', state: 'working', seenAt: T0, needs: null, down: null };
    expect(quietMinutes(a, { backend: a }, T0 + STUCK_MS - 1)).toBe(0);
    expect(quietMinutes(a, { backend: a }, T0 + 6 * 60_000)).toBe(6);
    expect(quietMinutes({ ...a, needs: { kind: 'approval' } }, {}, T0 + 6 * 60_000)).toBe(0);
    expect(quietMinutes({ ...a, state: 'idle' }, {}, T0 + 6 * 60_000)).toBe(0);
    expect(quietMinutes(a, { backend: a }, T0 + 6 * 60_000, 'sim')).toBe(0);
  });

  it('the main session is not stuck while one of its sub-agents is busy', () => {
    const m = { id: 'manager', state: 'thinking', seenAt: T0 };
    const sub = { id: 'backend', state: 'working', seenAt: T0 + 5 * 60_000 };
    expect(quietMinutes(m, { manager: m, backend: sub }, T0 + 6 * 60_000)).toBe(0);
    expect(quietMinutes(m, { manager: m }, T0 + 6 * 60_000)).toBe(6);
    // nor while a sub-agent waits for your OK
    const asking = { id: 'backend', state: 'working', seenAt: T0, needs: { kind: 'approval' } };
    expect(quietMinutes(m, { manager: m, backend: asking }, T0 + 20 * 60_000)).toBe(0);
  });
});

describe('reconnecting', () => {
  it('the same history arriving twice (a dropped stream) is handled once', () => {
    stopLive(); S().setMode('live');
    const snap = {
      hook: 'Snapshot', project: 'p', team: TEAM, services: [], boot: 'b1', seq: 2,
      history: [
        { hook: 'UserPromptSubmit', session_id: 's1', prompt: 'go', ts: T0, seq: 1 },
        { hook: 'PreToolUse', session_id: 's1', tool: 'Read', input: { file_path: '/a.js' }, ts: T0 + 1, seq: 2 },
      ],
    };
    handleEvent(snap);
    const marks = S().marks.length, feed = S().feed.length, tools = S().agents.manager.tools.Read;
    handleEvent(snap); // the browser reconnected and the server sent everything again
    expect(S().marks.length).toBe(marks);
    expect(S().feed.length).toBe(feed);
    expect(S().agents.manager.tools.Read).toBe(tools);
    // a new event in a resumed history is still handled
    handleEvent({ ...snap, seq: 3, history: [...snap.history, { hook: 'Stop', session_id: 's1', ts: T0 + 2, seq: 3 }] });
    expect(S().marks.length).toBe(marks + 1);
  });

  it('a restarted server (new boot) is caught up from its own history', () => {
    stopLive(); S().setMode('live');
    handleEvent({ hook: 'Snapshot', project: 'p', team: TEAM, services: [], boot: 'b1', seq: 5, history: [{ hook: 'Stop', session_id: 's', ts: T0, seq: 5 }] });
    const n = S().marks.length;
    handleEvent({ hook: 'Snapshot', project: 'p', team: TEAM, services: [], boot: 'b2', seq: 1, history: [{ hook: 'Stop', session_id: 's', ts: T0 + 9, seq: 1 }] });
    expect(S().marks.length).toBe(n + 1);
  });
});
