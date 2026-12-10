// The former test/*.scenario.mjs scripts: agents only work at their own desk, and an interrupted
// sub-agent is forgotten.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { handleEvent, stopLive } from '../src/live.js';
import { S, arriveAll, where } from './helpers.js';

beforeEach(() => { vi.useFakeTimers(); stopLive(); S().setMode('live'); });
afterEach(() => { vi.useRealTimers(); });

// tick the clock between events, as real hook events never share a millisecond
const ev = (e) => { vi.advanceTimersByTime(5); handleEvent(e); };
const sid = 's1';
const spawn = (n) => ev({ hook: 'PreToolUse', tool: 'Agent', tool_use_id: 't' + n, session_id: sid, input: { subagent_type: 'backend', description: 'job ' + n } });
const done = (n) => ev({ hook: 'PostToolUse', tool: 'Agent', tool_use_id: 't' + n, session_id: sid });
const tool = () => ev({ hook: 'PreToolUse', tool: 'Bash', session_id: sid, agent_type: 'backend', input: { command: 'ls' } });
const worksAtDesk = (id) => expect(where(id)).toEqual({ state: 'working', atDesk: true });

describe('lounge scenarios (work only happens at the desk)', () => {
  it('a tool call while walking to the lounge sends the agent back to the desk', () => {
    spawn(1); arriveAll(); tool(); done(1);
    vi.advanceTimersByTime(1300);
    tool(); arriveAll();
    worksAtDesk('backend');
  });

  it('a tool call during a panic in the lounge ends at the desk after calming down', () => {
    S().goToLounge('backend'); arriveAll();
    S().alert('backend', 'critical', 'boom', 'x');
    tool();
    vi.advanceTimersByTime(10_200);
    arriveAll();
    worksAtDesk('backend');
  });

  it('a new task right after finishing keeps the agent at the desk', () => {
    S().goToLounge('backend'); arriveAll();
    spawn(2); arriveAll(); done(2); spawn(3); arriveAll();
    vi.advanceTimersByTime(1300);
    arriveAll();
    worksAtDesk('backend');
  });
});

describe('interrupted sub-agent', () => {
  it('main-thread calls go to the manager after an interrupt, not to the sub-agent', () => {
    ev({ hook: 'PreToolUse', tool: 'Agent', tool_use_id: 'x1', session_id: 's', input: { subagent_type: 'backend', description: 'job' } });
    ev({ hook: 'PostToolUseFailure', tool: 'Agent', tool_use_id: 'x1', session_id: 's', is_interrupt: true, error: 'interrupted' });
    const before = S().agents.backend.log.length;
    ev({ hook: 'PreToolUse', tool: 'Read', session_id: 's', input: { file_path: '/a/b.js' } });
    expect(S().agents.backend.log.length).toBe(before);
    expect(S().agents.manager.log[0].text).toBe('Read b.js');
  });
});
