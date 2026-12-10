import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { REMOVED_MS } from '../src/store.js';
import { stopLive } from '../src/live.js';
import { S } from './helpers.js';

beforeEach(() => { localStorage.clear(); stopLive(); S().setMode('live'); S().resetSettings(); });
afterEach(() => { vi.useRealTimers(); });

describe('settings', () => {
  it('resetSettings recomputes who is down, like setSetting does', () => {
    S().setService({ id: 'db', name: 'db', agent: 'backend', state: 'down', severity: 'moderate' });
    expect(S().agents.backend.down).toBeNull(); // default panic threshold is major
    S().setSetting('panicAt', 'moderate');
    expect(S().agents.backend.down).toMatchObject({ service: 'db' });
    S().resetSettings();
    expect(S().settings.panicAt).toBe('major');
    expect(S().agents.backend.down).toBeNull();
  });
});

describe('services', () => {
  it('a removed service is deleted after a short while', () => {
    vi.useFakeTimers();
    S().setService({ id: 'svc', name: 'svc', state: 'up' });
    S().setService({ id: 'svc', name: 'svc', state: 'removed' });
    expect(S().services.svc.state).toBe('removed');
    vi.advanceTimersByTime(REMOVED_MS + 1);
    expect(S().services.svc).toBeUndefined();
  });

  it('a service that comes back before the timer is kept', () => {
    vi.useFakeTimers();
    S().setService({ id: 'svc', name: 'svc', state: 'removed' });
    vi.advanceTimersByTime(REMOVED_MS / 2);
    S().setService({ id: 'svc', name: 'svc', state: 'up' });
    vi.advanceTimersByTime(REMOVED_MS);
    expect(S().services.svc.state).toBe('up');
  });
});

describe('team updates', () => {
  it('a newcomer does not rename the others to their role title', () => {
    const name = S().agents.backend.name;
    S().ensureAgent('general-purpose');
    expect(S().agents.backend.name).toBe(name);
    expect(S().agents.backend.title).toBe('Backend');
  });
});
