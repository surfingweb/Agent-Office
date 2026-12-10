import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { handleEvent, startLive, stopLive, hadSnapshot } from '../src/live.js';
import { positions } from '../src/store.js';
import { S, arriveAll } from './helpers.js';

const TEAM = [{ id: 'backend' }, { id: 'frontend' }, { id: 'devops' }];
const snap = (extra = {}) => ({ hook: 'Snapshot', project: 'shop', team: TEAM, services: [], logs: [], ...extra });

beforeEach(() => { stopLive(); S().setMode('live'); });

describe('Snapshot on reconnect', () => {
  it('the first Snapshot sets the team up, later ones merge and keep everyone', () => {
    handleEvent(snap());
    expect(hadSnapshot()).toBe(true);
    // an ad-hoc agent, a problem, a service and a walk happen while connected
    handleEvent({ hook: 'PreToolUse', tool: 'Agent', tool_use_id: 'g1', input: { subagent_type: 'general-purpose', description: 'look around' } });
    S().alert('backend', 'major', 'Traceback (most recent call last):', 'api');
    handleEvent({ hook: 'Service', id: 'docker:api', name: 'api', agent: 'backend', state: 'up' });
    arriveAll();
    const gp = S().agents['general-purpose'];
    const pos = { ...positions['general-purpose'] };
    const backendLog = S().agents.backend.log.length;

    // the connection drops and comes back: the server sends a Snapshot again
    handleEvent(snap({ services: [{ hook: 'Service', id: 'docker:api', name: 'api', agent: 'backend', state: 'up' }] }));

    const s = S();
    expect(s.agents['general-purpose']).toBeDefined();
    expect(s.agents['general-purpose'].state).toBe(gp.state);
    expect(s.agents['general-purpose'].dest).toBe(gp.dest);
    expect(s.agents['general-purpose'].activeAt).toBe(gp.activeAt);
    expect(positions['general-purpose']).toMatchObject({ x: pos.x, z: pos.z });
    expect(Object.values(s.issues).map((i) => i.agent)).toEqual(['backend']);
    expect(s.agents.backend.log.length).toBe(backendLog);
    expect(s.services['docker:api']).toBeDefined();
    expect(s.agents.backend.sev).toBe('major');
  });

  it('a Snapshot from another project replaces the team', () => {
    handleEvent(snap());
    handleEvent({ hook: 'PreToolUse', tool: 'Agent', tool_use_id: 'g1', input: { subagent_type: 'general-purpose' } });
    handleEvent(snap({ project: 'other', team: [{ id: 'qa' }] }));
    expect(Object.keys(S().agents).sort()).toEqual(['manager', 'qa']);
  });

  it('a new live session (stopLive) replaces again', () => {
    handleEvent(snap());
    stopLive();
    expect(hadSnapshot()).toBe(false);
  });
});

describe('Snapshot log replay', () => {
  const line = { hook: 'Log', agent: 'agent-office:backend', source: 'api', kind: 'docker', severity: 'major', level: 'error', text: 'Traceback (most recent call last):', key: 'api|traceback', count: 3 };

  it('keeps severity, key and count (not the legacy level)', () => {
    handleEvent(snap({ logs: [line] }));
    expect(S().feed[0]).toMatchObject({ agent: 'backend', severity: 'major', key: 'api|traceback', count: 3, source: 'api' });
    expect(S().agents.backend.log[0].severity).toBe('major');
  });

  it('falls back to the legacy level when severity is missing', () => {
    handleEvent(snap({ logs: [{ agent: 'devops', level: 'warn', text: 'disk 91%' }] }));
    expect(S().feed[0]).toMatchObject({ severity: 'minor', text: 'disk 91%' });
  });

  it('does not repeat lines already in the feed, and does not panic', () => {
    const plain = { hook: 'Log', agent: 'devops', source: 'nginx', severity: 'info', text: 'GET / 200' };
    handleEvent(snap({ logs: [line, plain] }));
    const n = S().feed.length;
    handleEvent(snap({ logs: [line, plain] }));
    expect(S().feed.length).toBe(n);
    expect(S().agents.backend.state).not.toBe('panic');
    expect(S().issues).toEqual({});
  });
});

describe('malformed events do not throw', () => {
  const strings = () => {
    for (const a of Object.values(S().agents)) for (const k of ['name', 'task', 'bubble']) expect(typeof a[k]).toBe('string');
    for (const f of S().feed) expect(typeof f.text).toBe('string');
    for (const sv of Object.values(S().services)) for (const k of ['id', 'name', 'state', 'detail']) expect(typeof sv[k]).toBe('string');
  };

  it('junk at the top level', () => {
    for (const e of [null, undefined, 42, 'x', [], [1], {}, { hook: 42 }, { hook: {} }]) expect(() => handleEvent(e)).not.toThrow();
  });

  it('non-string prompt, text, name, detail and input fields', () => {
    const bad = [
      { hook: 'UserPromptSubmit', prompt: 42 },
      { hook: 'UserPromptSubmit', prompt: { text: 'hi' } },
      { hook: 'UserPromptSubmit', prompt: null },
      { hook: 'PreToolUse', tool: 'Agent', tool_use_id: 'z', input: { subagent_type: {}, description: { a: 1 }, prompt: [1] } },
      { hook: 'PreToolUse', tool: { x: 1 }, agent_type: 7, input: 'not an object' },
      { hook: 'PreToolUse', tool: 'Read', input: { file_path: 12 } },
      { hook: 'PostToolUse', tool: 'Bash', stderr: { msg: 'x' } },
      { hook: 'PostToolUseFailure', tool: 'Bash', error: ['boom'] },
      { hook: 'StopFailure', error: 5 },
      { hook: 'Log', agent: 5, text: { a: 1 }, severity: 'major', key: {}, count: 'many' },
      { hook: 'Log', agent: 'devops', text: 12345, level: 'error' },
      { hook: 'Team', team: [null, 5, { id: 7 }, { name: 'no id' }, { id: 'ok', name: {} , color: 'red' }] },
      { hook: 'Snapshot', team: 'nope', services: 'nope', logs: { a: 1 }, severity: 'x' },
      { hook: 'Settings', severity: 'loud' },
    ];
    for (const e of bad) expect(() => handleEvent(e), JSON.stringify(e)).not.toThrow();
    expect(S().agents.manager.task).toBe('New request');
    expect(S().agents.ok.title).toBe('Ok');
    expect(S().agents.ok.color).toMatch(/^#/);
    strings();
  });

  it('a Service without a name uses its id; one with neither is ignored', () => {
    handleEvent({ hook: 'Service', id: 'docker:db', state: 'up' });
    expect(S().services['docker:db'].name).toBe('docker:db');
    handleEvent({ hook: 'Service', name: 'cache', state: 'up' });
    expect(S().services.cache.name).toBe('cache');
    const n = Object.keys(S().services).length;
    handleEvent({ hook: 'Service', state: 'down' });
    handleEvent({ hook: 'Service', id: {}, name: [], state: 'down' });
    expect(Object.keys(S().services).length).toBe(n);
    handleEvent({ hook: 'Service', id: 'w', name: { x: 1 }, state: 5, detail: ['a'], agent: 'agent-office:frontend', restarts: 'x' });
    expect(S().services.w).toMatchObject({ name: 'w', state: '5', detail: '', agent: 'frontend', restarts: 0 });
    strings();
  });
});

// ---------- the connection ----------
class FakeES {
  static all = [];
  constructor(url) { this.url = url; this.readyState = 0; this.closed = false; FakeES.all.push(this); }
  close() { this.closed = true; this.readyState = 2; }
}

describe('connection', () => {
  beforeEach(() => { FakeES.all = []; globalThis.EventSource = FakeES; });
  afterEach(() => { stopLive(); vi.useRealTimers(); delete globalThis.EventSource; });

  it('Live → Sim → Live during the server lookup opens only one EventSource', async () => {
    const p1 = startLive();
    S().setMode('sim'); stopLive();
    S().setMode('live');
    const p2 = startLive();
    await Promise.all([p1, p2]);
    expect(FakeES.all).toHaveLength(1);
    expect(FakeES.all[0].closed).toBe(false);
    expect(FakeES.all[0].url).toBe('http://127.0.0.1:4777/events');
  });

  it('shows "reconnecting" (not "server not found") while the browser retries', async () => {
    await startLive();
    const es = FakeES.all[0];
    es.onopen();
    expect(S().conn).toBe('on');
    es.readyState = 0; // CONNECTING: the browser retries on its own
    es.onerror();
    expect(S().conn).toBe('reconnecting');
    expect(FakeES.all).toHaveLength(1);
    es.onopen();
    expect(S().conn).toBe('on');
  });

  it('never connected: the error state says the server was not found', async () => {
    await startLive();
    FakeES.all[0].onerror();
    expect(S().conn).toBe('error');
  });

  it('a CLOSED EventSource is retried with a growing delay', async () => {
    vi.useFakeTimers();
    await startLive();
    FakeES.all[0].onopen();
    FakeES.all[0].readyState = 2;
    FakeES.all[0].onerror();
    expect(FakeES.all[0].closed).toBe(true);
    expect(S().conn).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeES.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeES.all).toHaveLength(2);
    // fails again before opening: the next wait is longer
    FakeES.all[1].readyState = 2;
    FakeES.all[1].onerror();
    await vi.advanceTimersByTimeAsync(1999);
    expect(FakeES.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeES.all).toHaveLength(3);
    // leaving Live cancels the pending retry
    FakeES.all[2].readyState = 2;
    FakeES.all[2].onerror();
    stopLive();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeES.all).toHaveLength(3);
  });

  it('events from a stale connection are ignored', async () => {
    await startLive();
    const old = FakeES.all[0];
    stopLive();
    await startLive();
    old.onmessage({ data: JSON.stringify({ hook: 'UserPromptSubmit', prompt: 'stale' }) });
    expect(S().agents.manager.task).not.toBe('stale');
    FakeES.all[1].onmessage({ data: JSON.stringify({ hook: 'UserPromptSubmit', prompt: 'fresh' }) });
    expect(S().agents.manager.task).toBe('fresh');
  });
});
