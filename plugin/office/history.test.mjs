// node --test plugin/office/history.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHistory, summarize } from './history.mjs';
import { cleanPrefs } from './prefs.mjs';

test('history stamps events, skips state messages and stays within its limits', () => {
  let t = 1000;
  const h = makeHistory({ max: 3, maxAgeMs: 10_000, now: () => t });
  const evs = [{ hook: 'PreToolUse' }, { hook: 'Service', id: 'x' }, { hook: 'PostToolUse' }, { hook: 'Stop' }, { hook: 'Log' }];
  for (const e of evs) h.add(e);
  assert.deepEqual(evs.map((e) => e.seq), [1, 2, 3, 4, 5]);
  assert.ok(evs.every((e) => e.ts === 1000));
  assert.deepEqual(h.since(0).map((e) => e.hook), ['PostToolUse', 'Stop', 'Log'], 'Service is state, and only 3 kept');
  assert.deepEqual(h.since(4).map((e) => e.hook), ['Log']);
  t += 20_000;
  assert.deepEqual(h.since(0), [], 'older than maxAge');
  const keep = { hook: 'PreToolUse', ts: 5 };
  h.add(keep);
  assert.equal(keep.ts, 5, 'an event keeps its own time');
});

test('summary: a session answered after a prompt is not waiting; interrupts are not errors', () => {
  const now = 10 * 60_000;
  const s = summarize([
    { hook: 'UserPromptSubmit', session_id: 'a', prompt: 'one', ts: now - 5000 },
    { hook: 'Notification', session_id: 'a', notification_type: 'permission_prompt', message: 'use Bash', ts: now - 4000 },
    { hook: 'PostToolUse', session_id: 'a', tool: 'Bash', ts: now - 3000 },
    { hook: 'Notification', session_id: 'b', notification_type: 'idle_prompt', message: 'waiting', ts: now - 2000 },
    { hook: 'PostToolUseFailure', session_id: 'a', is_interrupt: true, ts: now - 1000 },
    { hook: 'Log', severity: 'major', ts: now - 500 },
  ], { now, services: [{ state: 'down' }, { state: 'up' }] });
  assert.deepEqual(s.waiting, []);
  assert.equal(s.busy, 1);
  assert.equal(s.prompt, 'one');
  assert.equal(s.errors, 1);
  assert.equal(s.servicesDown, 1);
});

test('shared prefs keep only known keys with valid values', () => {
  assert.deepEqual(cleanPrefs({ theme: 'night', chime: true, x: 1 }), { theme: 'night', chime: true });
  assert.deepEqual(cleanPrefs({ theme: 'dusk', chime: 'yes' }), {});
  assert.deepEqual(cleanPrefs(null), {});
  assert.deepEqual(cleanPrefs([1]), {});
});
