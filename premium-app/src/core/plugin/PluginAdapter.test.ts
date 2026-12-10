import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PluginAdapter, STALE_MS, describe as describeTool, type HookEvent } from './PluginAdapter';
import { applyTeam, seatFor } from './team';
import { blankData, reduce, type OfficeData } from '../../store/reduce';
import type { AgentId, OfficeEvent } from '../types';

class FakeEventSource {
  static last: FakeEventSource;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  closed = false;
  constructor(public url: string) { FakeEventSource.last = this; }
  close() { this.closed = true; }
}

function office() {
  let state: OfficeData = blankData();
  const events: OfficeEvent[] = [];
  const ctx = {
    emit: (ev: OfficeEvent) => { events.push(ev); state = { ...state, ...reduce(state, ev) }; },
    getState: () => state,
  };
  const adapter = new PluginAdapter();
  adapter.connect(ctx);
  const es = FakeEventSource.last;
  const send = (...evs: HookEvent[]) => es.onmessage!({ data: JSON.stringify(evs.length === 1 ? evs[0] : evs) });
  const s = () => state;
  const agent = (id: AgentId) => state.agents[id];
  const tasks = () => Object.values(state.tasks);
  const project = () => (state.activeProjectId ? state.projects[state.activeProjectId] : null);
  const logs = (kind?: string) => state.logs.filter((l) => !kind || l.kind === kind).map((l) => l.text);
  return { adapter, es, send, s, agent, tasks, project, logs, events };
}

const prompt = (text = 'Do the thing', session = 's1'): HookEvent => ({ hook: 'UserPromptSubmit', prompt: text, session_id: session });
const spawn = (id: string, type?: string, description = `job ${id}`, session = 's1'): HookEvent =>
  ({ hook: 'PreToolUse', tool: 'Agent', tool_use_id: id, session_id: session, input: { ...(type ? { subagent_type: type } : {}), description } });
const returned = (id: string, extra: Partial<HookEvent> = {}): HookEvent => ({ hook: 'PostToolUse', tool: 'Agent', tool_use_id: id, session_id: 's1', ...extra });
const stop = (session = 's1'): HookEvent => ({ hook: 'Stop', session_id: session });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.resolve({}) })));
  applyTeam([]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sub-agent tracking', () => {
  it('opens a task at the spawn and closes it by tool_use_id; Stop completes the Manager and the project', () => {
    const o = office();
    o.send(prompt(), spawn('t1', 'backend', 'Build the API'));
    const seat = seatFor('backend');
    expect(o.agent(seat).status).toBe('working');
    const [task] = o.tasks();
    expect(task).toMatchObject({ title: 'Build the API', status: 'running', assignee: seat });
    expect(o.agent(seat).currentTaskId).toBe(task!.id);

    o.send(returned('t1'));
    expect(o.s().tasks[task!.id]!.status).toBe('completed');
    expect(o.agent(seat)).toMatchObject({ status: 'completed', currentTaskId: null });

    o.send(stop());
    expect(o.agent('manager').status).toBe('completed');
    expect(o.project()).toMatchObject({ status: 'completed', progress: 100 });
    vi.advanceTimersByTime(3500);
    expect(o.agent('manager').status).toBe('idle');
  });

  it('keeps two sub-agents of the same type apart', () => {
    const o = office();
    o.send(prompt(), spawn('a', 'backend', 'first'), spawn('b', 'backend', 'second'));
    const seat = seatFor('backend');
    const [first, second] = o.tasks();
    expect(o.tasks().map((t) => t.status)).toEqual(['running', 'running']);

    o.send(returned('a'));
    expect(o.s().tasks[first!.id]!.status).toBe('completed');
    expect(o.s().tasks[second!.id]!.status).toBe('running');
    expect(o.agent(seat)).toMatchObject({ status: 'working', currentTaskId: second!.id });

    o.send(returned('b'), stop());
    expect(o.tasks().every((t) => t.status === 'completed')).toBe(true);
    expect(o.project()!.status).toBe('completed');
  });

  it('seats a spawn without subagent_type as general-purpose, not on the Manager', () => {
    const o = office();
    o.send(prompt(), spawn('t1'));
    const seat = seatFor('general-purpose');
    expect(seat).not.toBe('manager');
    expect(o.tasks()[0]!.assignee).toBe(seat);
    o.send(returned('t1'), stop());
    expect(o.project()!.status).toBe('completed');
    expect(o.agent('manager').status).toBe('completed');
  });

  it('closes the task as an error when the spawn fails', () => {
    const o = office();
    o.send(prompt(), spawn('t1', 'qa'));
    o.send({ hook: 'PostToolUseFailure', tool: 'Agent', tool_use_id: 't1', session_id: 's1', error: 'Agent crashed\nstack' });
    expect(o.tasks()[0]!.status).toBe('error');
    expect(o.agent(seatFor('qa')).status).toBe('error');
    expect(o.logs('error').join('\n')).toContain('Agent crashed');
    o.send(stop());
    expect(o.project()!.status).toBe('completed');
    expect(o.agent('manager').status).toBe('completed');
  });

  it('ends quietly on Esc (interrupt): no error, Manager back to idle, project done', () => {
    const o = office();
    o.send(prompt(), spawn('t1', 'backend'));
    o.send({ hook: 'PostToolUseFailure', tool: 'Agent', tool_use_id: 't1', session_id: 's1', is_interrupt: true, error: 'Interrupted by user' });
    const t = o.tasks()[0]!;
    expect(t.status).not.toBe('error');
    expect(t.status).not.toBe('running');
    expect(o.logs('error')).toEqual([]);
    expect(o.agent(seatFor('backend')).status).toBe('idle');
    expect(o.agent('manager').status).toBe('idle');
    expect(o.project()!.status).toBe('completed');
  });

  it('an interrupted main-thread tool is not shown as an error', () => {
    const o = office();
    o.send(prompt(), { hook: 'PreToolUse', tool: 'Bash', session_id: 's1', input: { command: 'sleep 100' } });
    o.send({ hook: 'PostToolUseFailure', tool: 'Bash', session_id: 's1', is_interrupt: true, error: 'Interrupted', severity: 'major' });
    expect(o.logs('error')).toEqual([]);
    expect(o.agent('manager').status).toBe('idle');
  });

  it('a background (async) sub-agent keeps working after Stop and finishes at SubagentStop', () => {
    const o = office();
    o.send(prompt(), spawn('t1', 'backend'), returned('t1', { async: true }));
    expect(o.tasks()[0]!.status).toBe('running');
    o.send(stop());
    expect(o.agent('manager').status).toBe('completed');
    expect(o.tasks()[0]!.status).toBe('running');
    expect(o.project()!.status).toBe('running');

    o.send({ hook: 'SubagentStop', agent_type: 'backend', session_id: 's1' });
    expect(o.tasks()[0]!.status).toBe('completed');
    expect(o.project()!.status).toBe('completed');
  });

  it('SubagentStop for a background agent closes the one with the matching agent_id', () => {
    const o = office();
    o.send(prompt(), spawn('a', 'backend', 'first'), spawn('b', 'backend', 'second'));
    o.send({ hook: 'SubagentStart', agent_type: 'backend', agent_id: 'ag1', session_id: 's1' });
    o.send({ hook: 'SubagentStart', agent_type: 'backend', agent_id: 'ag2', session_id: 's1' });
    o.send(returned('a', { async: true }), returned('b', { async: true }));
    o.send({ hook: 'SubagentStop', agent_type: 'backend', agent_id: 'ag2', session_id: 's1' });
    const byTitle = Object.fromEntries(o.tasks().map((t) => [t.title, t.status]));
    expect(byTitle).toEqual({ first: 'running', second: 'completed' });
  });

  it('Stop closes a foreground leftover (missed PostToolUse) instead of leaving the Manager working', () => {
    const o = office();
    o.send(prompt(), spawn('t1', 'backend'));
    o.send(stop());
    expect(o.tasks()[0]!.status).not.toBe('running');
    expect(o.agent(seatFor('backend')).status).toBe('idle');
    expect(o.agent('manager').status).toBe('completed');
    expect(o.project()!.status).toBe('completed');
  });

  it('StopFailure shows an error on the Manager, not "thinking"', () => {
    const o = office();
    o.send(prompt());
    expect(o.agent('manager').status).toBe('thinking');
    o.send({ hook: 'StopFailure', session_id: 's1', error: 'Overloaded (529)', severity: 'major' });
    expect(o.agent('manager').status).toBe('error');
    expect(o.logs('error').join()).toContain('Overloaded');
    expect(o.project()!.status).toBe('completed');
  });

  it('keeps sessions apart: SessionStart only forgets its own session', () => {
    const o = office();
    o.send(prompt('A', 'sA'), spawn('a1', 'backend', 'A job', 'sA'));
    o.send(prompt('B', 'sB'), spawn('b1', 'qa', 'B job', 'sB'));
    o.send({ hook: 'SessionStart', session_id: 'sB' });
    const byTitle = Object.fromEntries(o.tasks().map((t) => [t.title, t.status]));
    expect(byTitle['A job']).toBe('running');
    expect(byTitle['B job']).not.toBe('running');
    // Stop in session B does not close A's foreground sub-agent
    o.send(stop('sB'));
    expect(o.tasks().find((t) => t.title === 'A job')!.status).toBe('running');
  });

  it('falls back to the last open spawn of the session when events carry no tool_use_id', () => {
    const o = office();
    o.send(prompt(), { hook: 'PreToolUse', tool: 'Task', session_id: 's1', input: { subagent_type: 'backend', description: 'old' } });
    o.send({ hook: 'PostToolUse', tool: 'Task', session_id: 's1', input: { subagent_type: 'backend' } });
    expect(o.tasks()[0]!.status).toBe('completed');
  });

  it('a background sub-agent from an earlier request still completes that request', () => {
    const o = office();
    o.send(prompt('first'), spawn('t1', 'backend', 'bg job'), returned('t1', { async: true }), stop());
    const first = o.project()!;
    expect(first.status).toBe('running');
    o.send(prompt('second'));
    const second = o.project()!;
    expect(second.id).not.toBe(first.id);
    o.send({ hook: 'SubagentStop', agent_type: 'backend', session_id: 's1' });
    expect(o.s().projects[first.id]!.status).toBe('completed');
    expect(o.s().activeProjectId).toBe(second.id); // the old one completing does not take over the dashboard
    expect(o.tasks().find((t) => t.title === 'bg job')!.status).toBe('completed');
  });

  it('a reused spawn id (Codex without agent_id) opens a new task once the old one closed', () => {
    const o = office();
    const cx = (hook: string): HookEvent => ({ hook, tool: 'Agent', tool_use_id: 'codex-agent:backend', session_id: 's1', source: 'codex', input: { subagent_type: 'backend', description: 'job' } });
    o.send(prompt(), cx('PreToolUse'), cx('PostToolUse'), cx('PreToolUse'));
    expect(o.tasks().map((t) => t.status)).toEqual(['completed', 'running']);
    o.send(cx('PostToolUse'));
    expect(o.tasks().map((t) => t.status)).toEqual(['completed', 'completed']);
  });

  it('a permission prompt marks the agent whose tool call is blocked; its next tool call clears it', () => {
    const o = office();
    o.send(prompt(), spawn('t1', 'frontend'));
    o.send({ hook: 'PreToolUse', tool: 'Bash', agent_type: 'frontend', session_id: 's1', tool_use_id: 'b1', input: { command: 'npm test' } });
    o.send({ hook: 'Notification', session_id: 's1', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
    const seat = seatFor('frontend');
    expect(o.agent(seat).needs).toMatchObject({ kind: 'approval', text: 'Claude needs your permission to use Bash' });
    expect(o.agent('manager').needs ?? null).toBeNull();
    o.send({ hook: 'PostToolUse', tool: 'Bash', agent_type: 'frontend', session_id: 's1', tool_use_id: 'b1' });
    expect(o.agent(seat).needs).toBeNull();
  });

  it('the quiet "your turn" notification changes nobody; Stop ends any wait in the session', () => {
    const o = office();
    o.send(prompt());
    const before = JSON.stringify(o.s().agents);
    o.send({ hook: 'Notification', session_id: 's1', notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
    expect(JSON.stringify(o.s().agents)).toBe(before);
    o.send({ hook: 'Notification', session_id: 's1', notification_type: 'elicitation_dialog', message: 'Pick one' });
    expect(o.agent('manager').needs?.kind).toBe('question');
    o.send(stop());
    expect(o.agent('manager').needs).toBeNull();
  });

  it('a reconnect (resume) keeps a wait that is still open, and applies what was missed', () => {
    const o = office();
    o.send(prompt(), { hook: 'PreToolUse', tool: 'Bash', session_id: 's1', tool_use_id: 'b1' });
    o.send({ hook: 'Notification', session_id: 's1', notification_type: 'permission_prompt', message: 'use Bash' });
    expect(o.agent('manager').needs?.kind).toBe('approval');
    o.send({ hook: 'Snapshot', team: [], services: [], resume: true, history: [] });
    expect(o.agent('manager').needs?.kind).toBe('approval');
    o.send({ hook: 'Snapshot', team: [], services: [], resume: true, history: [{ hook: 'PostToolUse', tool: 'Bash', session_id: 's1', tool_use_id: 'b1' }] });
    expect(o.agent('manager').needs).toBeNull();
  });

  it('after a reload, the history brings back recent logs and who is still waiting', () => {
    const o = office();
    o.send({ hook: 'Snapshot', team: [], services: [], history: [
      { hook: 'Log', agent: 'manager', severity: 'major', text: 'Traceback: boom', ts: 1 },
      { hook: 'PreToolUse', tool: 'Bash', session_id: 's9', ts: 2 },
      { hook: 'Notification', session_id: 's9', notification_type: 'permission_prompt', message: 'needs permission to use Bash', ts: 3 },
      { hook: 'PreToolUse', tool: 'Read', session_id: 's8', ts: 4 },
      { hook: 'Notification', session_id: 's8', notification_type: 'permission_prompt', message: 'answered already', ts: 5 },
      { hook: 'PostToolUse', tool: 'Read', session_id: 's8', ts: 6 },
    ] });
    expect(o.logs().some((t) => t.includes('Traceback: boom'))).toBe(true);
    expect(o.agent('manager').needs).toMatchObject({ kind: 'approval', text: 'needs permission to use Bash', at: 3 });
  });

  it('lets go of a sub-agent after a long silence', () => {
    const o = office();
    o.send(prompt(), spawn('t1', 'backend'));
    vi.advanceTimersByTime(STALE_MS / 2);
    o.send({ hook: 'PreToolUse', tool: 'Read', agent_type: 'backend', session_id: 's1', input: { file_path: '/a/b.ts' } });
    vi.advanceTimersByTime(STALE_MS / 2 + 60_000);
    expect(o.tasks()[0]!.status).toBe('running'); // it was heard from halfway
    vi.advanceTimersByTime(STALE_MS);
    expect(o.tasks()[0]!.status).not.toBe('running');
    expect(o.agent(seatFor('backend')).status).toBe('idle');
  });
});

describe('Snapshot, logs and severity', () => {
  it('Snapshot (reconnect) clears running sub-agents and shows logs and services once', () => {
    const o = office();
    o.send(prompt(), spawn('t1', 'backend'));
    const snap: HookEvent = {
      hook: 'Snapshot', team: [], severity: { panicAt: 'major', feedMin: 'info' },
      services: [{ hook: 'Service', id: 'docker:db', name: 'db', state: 'down', severity: 'major' }],
      logs: [{ hook: 'Log', text: 'server listening on 3000', severity: 'info' }, { hook: 'Log', text: 'ECONNREFUSED db:5432', severity: 'critical' }],
    };
    o.send(snap);
    expect(o.tasks()[0]!.status).not.toBe('running');
    expect(o.agent(seatFor('backend')).status).toBe('idle');
    expect(o.logs().join('\n')).toContain('server listening on 3000');
    expect(o.logs('error').join('\n')).toContain('ECONNREFUSED');
    expect(o.logs('error').join('\n')).toContain('db: down');
    const count = o.s().logs.length;
    o.send(snap);
    expect(o.s().logs.length).toBe(count);
  });

  it('a live log line is not shown again when a reconnect Snapshot repeats it', () => {
    const o = office();
    const line: HookEvent = { hook: 'Log', source: 'api', agent: 'backend', text: 'GET /health 500', severity: 'moderate', key: 'k', count: 1 };
    o.send(line);
    o.send({ hook: 'Snapshot', logs: [line] });
    expect(o.logs().filter((t) => t === 'GET /health 500')).toHaveLength(1);
  });

  it('chatty log watchers do not keep a stuck Manager "thinking"', () => {
    const o = office();
    o.send(prompt());
    for (let i = 0; i < STALE_MS / 60_000 + 3; i++) {
      vi.advanceTimersByTime(60_000);
      o.send({ hook: 'Log', text: `tick ${i}`, severity: 'info' });
    }
    expect(o.agent('manager').status).toBe('idle');
  });

  it('uses the severity the server computed, and the legacy level only as a fallback', () => {
    const o = office();
    o.send({ hook: 'Log', text: 'error handler registered', severity: 'info', level: 'error' });
    expect(o.logs('status')).toContain('error handler registered');
    o.send({ hook: 'Log', text: 'FATAL: out of memory', severity: 'critical' });
    expect(o.logs('error')).toContain('FATAL: out of memory');
    expect(o.agent('manager').status).toBe('error'); // at or above panicAt
    o.send({ hook: 'Log', text: 'old style', level: 'error' });
    expect(o.logs('error')).toContain('old style');
    o.send({ hook: 'Service', id: 'x', name: 'worker', state: 'stopped', severity: 'info' });
    expect(o.logs('status')).toContain('worker: stopped');
  });

  it('Settings feedMin hides quieter lines', () => {
    const o = office();
    o.send({ hook: 'Settings', severity: { panicAt: 'critical', feedMin: 'moderate' } });
    o.send({ hook: 'Log', text: 'just info', severity: 'info' }, { hook: 'Log', text: 'bad thing', severity: 'major' });
    expect(o.logs()).not.toContain('just info');
    expect(o.logs('error')).toContain('bad thing');
    expect(o.agent('manager').status).not.toBe('error'); // below panicAt
  });

  it('shows Bash stderr from PostToolUse with its own severity', () => {
    const o = office();
    o.send(prompt());
    o.send({ hook: 'PostToolUse', tool: 'Bash', session_id: 's1', stderr: 'npm warn deprecated', stderr_severity: 'info' });
    o.send({ hook: 'PostToolUse', tool: 'Bash', session_id: 's1', stderr: 'Segmentation fault', stderr_severity: 'critical' });
    expect(o.logs('status')).toContain('stderr: npm warn deprecated');
    expect(o.logs('error')).toContain('stderr: Segmentation fault');
  });
});

describe('lifecycle', () => {
  it('disconnect cancels pending timers', () => {
    const o = office();
    o.send(prompt(), stop());
    expect(o.agent('manager').status).toBe('completed');
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    o.adapter.disconnect();
    expect(vi.getTimerCount()).toBe(0);
    expect(o.es.closed).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(o.agent('manager').status).toBe('completed');
    o.send(prompt('ignored'));
    expect(Object.keys(o.s().projects)).toHaveLength(1);
  });

  it('ask() answers for an unknown seat without throwing', async () => {
    const o = office();
    await expect(o.adapter.ask('nobody' as AgentId, 'hi')).resolves.toBe('Nobody sits here.');
  });

  it('describe() shortens Windows and POSIX paths', () => {
    expect(describeTool('Edit', { file_path: 'C:\\repo\\src\\app.ts' })).toBe('Edit app.ts');
    expect(describeTool('Read', { file_path: '/repo/src/app.ts' })).toBe('Read app.ts');
  });

  it('accepts a batch (array) of events in one message', () => {
    const o = office();
    o.es.onmessage!({ data: JSON.stringify([prompt(), spawn('t1', 'backend'), returned('t1')]) });
    expect(o.tasks()[0]!.status).toBe('completed');
  });
});
