import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runDemo, stopDemo, demoRunning, DEMO } from '../src/demo.js';
import { stopLive } from '../src/live.js';
import { REMOVED_MS } from '../src/store.js';
import { S } from './helpers.js';

const ID = 'docker:demo-api-1';

beforeEach(() => {
  vi.useFakeTimers();
  globalThis.fetch = vi.fn(() => Promise.reject(new Error('no network in tests')));
  stopDemo(); stopLive(); S().setMode('live');
});
afterEach(() => { stopDemo(); vi.useRealTimers(); delete globalThis.fetch; });

describe('Test events (local demo)', () => {
  it('plays locally and never talks to the server', async () => {
    const run = runDemo();
    expect(demoRunning()).toBe(true);
    const slow = (e) => (e.hook === 'Service' && e.state === 'down') || e.hook === 'Notification';
    const length = DEMO.reduce((t, e) => t + (slow(e) ? 7000 : 1800), 0);
    // the permission prompt: the frontend (the running foreground sub-agent) waits for you
    const before = DEMO.findIndex((e) => e.hook === 'Notification');
    const upTo = DEMO.slice(0, before).reduce((t, e) => t + (slow(e) ? 7000 : 1800), 0) + 50;
    await vi.advanceTimersByTimeAsync(upTo);
    expect(S().agents.frontend.needs?.kind).toBe('approval');
    await vi.advanceTimersByTimeAsync(7000);
    expect(S().agents.frontend.needs).toBeNull(); // the approved tool finished: the wait is over
    await vi.advanceTimersByTimeAsync(length - upTo - 7000 + 100);
    expect(await run).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(S().feed.some((l) => l.text.startsWith('Request: Add a login page'))).toBe(true);
    expect(demoRunning()).toBe(false);
    // the demo's service is marked removed at the end, then leaves the list
    expect(S().services[ID].state).toBe('removed');
    await vi.advanceTimersByTimeAsync(REMOVED_MS + 10);
    expect(S().services[ID]).toBeUndefined();
  });

  it('a second click while it runs does nothing', async () => {
    const first = runDemo();
    expect(await runDemo()).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    await first;
    const prompts = S().feed.filter((l) => l.text.startsWith('Request: Add a login page'));
    expect(prompts).toHaveLength(1);
  });

  it('stops when the mode changes', async () => {
    const run = runDemo();
    await vi.advanceTimersByTimeAsync(4000);
    S().setMode('sim');
    stopDemo();
    expect(demoRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    await run;
    expect(S().feed).toHaveLength(0);
    expect(S().services).toEqual({});
  });

  it('the script has no event that only a server could send', () => {
    expect(DEMO.every((e) => e.hook !== 'Snapshot' && e.hook !== 'Team')).toBe(true);
  });
});
