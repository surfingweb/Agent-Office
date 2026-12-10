import { describe, it, expect, beforeEach } from 'vitest';
import { segments, statsFor, timelineRows, nearestEntry, duration, rangeFor, GAP_MS } from '../src/timeline.js';
import { buildRecording, parseRecording, fileName } from '../src/recording.js';
import { parseSummary, ago } from '../src/offices.js';
import { keyAction } from '../src/keys.js';
import { handleEvent, stopLive, catchUp, seenEvents } from '../src/live.js';
import { S } from './helpers.js';

const T0 = new Date(2026, 11, 10, 9, 0, 0).getTime();
const m = (agent, mins, kind = 'tool', text = '') => ({ agent, ts: T0 + mins * 60_000, kind, text });

describe('timeline', () => {
  it('groups work closer than the gap into one stretch', () => {
    const marks = [m('a', 0), m('a', 1), m('a', 2), m('a', 10), m('b', 1), m('a', 11, 'needs')];
    expect(segments(marks, 'a')).toEqual([
      { start: T0, end: T0 + 2 * 60_000, n: 3 },
      { start: T0 + 10 * 60_000, end: T0 + 10 * 60_000, n: 1 },
    ]);
    expect(GAP_MS).toBe(2 * 60_000);
  });

  it('rows: agents seen in the range, most recent first', () => {
    const marks = [m('a', 0), m('b', 5), m('c', -90)];
    expect(timelineRows(marks, T0 - 60 * 60_000, T0 + 10 * 60_000)).toEqual(['b', 'a']);
  });

  it('stats count today only, and a single event counts as a short stretch', () => {
    const yesterday = { agent: 'a', ts: T0 - 24 * 3600_000, kind: 'tool' };
    const marks = [yesterday, m('a', 0), m('a', 30), m('a', 31, 'error'), m('a', 32, 'done'), m('a', 33, 'needs')];
    const st = statsFor(marks, { id: 'a', changed: { '/x.js': true, '/y.js': true } }, { t: T0 + 3600_000 });
    expect(st).toMatchObject({ tools: 2, errors: 1, done: 1, asked: 1, files: 2 });
    // 20 s for the lone 9:00 call + 2 min for 9:30–9:32
    expect(st.activeMs).toBe(20_000 + 2 * 60_000);
    expect(duration(st.activeMs)).toBe('2m');
    expect(duration(95 * 60_000)).toBe('1h 35m');
  });

  it('jumps to the closest feed entry', () => {
    const rows = [{ ts: T0 + 3000 }, { ts: T0 + 2000 }, { time: 'old, no ts' }, { ts: T0 }];
    expect(nearestEntry(rows, T0 + 2100)).toBe(1);
    expect(nearestEntry([], T0)).toBe(-1);
  });

  it('today starts at midnight (at least an hour back)', () => {
    const [from, to] = rangeFor('today', T0);
    expect(new Date(from).getHours()).toBe(0);
    expect(to).toBe(T0);
    expect(rangeFor(3600_000, T0)).toEqual([T0 - 3600_000, T0]);
  });
});

describe('recordings', () => {
  const seen = [
    { ts: T0, ev: { hook: 'UserPromptSubmit', prompt: 'hi', ts: T0, seq: 4 } },
    { ts: T0 + 1500, ev: { hook: 'Stop', ts: T0 + 1500, seq: 5 } },
  ];

  it('the format replay reads: t in ms from the start, the team first, no server bookkeeping', () => {
    const rec = buildRecording(seen, { project: 'My App', team: [{ id: 'backend' }] });
    expect(rec.events).toEqual([
      { t: 0, ev: { hook: 'Team', team: [{ id: 'backend' }] } },
      { t: 0, ev: { hook: 'UserPromptSubmit', prompt: 'hi' } },
      { t: 1500, ev: { hook: 'Stop' } },
    ]);
    expect(Date.parse(rec.recordedAt)).toBe(T0);
    expect(fileName(rec)).toBe('agent-office-my-app-2026-12-10-0900.json');
    expect(buildRecording(seen, { since: T0 + 1 }).events.map((e) => e.ev.hook)).toEqual(['Stop']);
  });

  it('opens only real recordings', () => {
    expect(parseRecording(JSON.stringify(buildRecording(seen, {}))).events).toHaveLength(2);
    expect(parseRecording('{"events":[{"t":"x","ev":{}}]}')).toBeNull();
    expect(parseRecording('<html>')).toBeNull();
    expect(parseRecording('{"events":[]}')).toBeNull();
  });

  it('a page keeps every event it sees, history included, for "Save the session so far"', () => {
    stopLive(); S().setMode('live');
    handleEvent({ hook: 'Snapshot', project: 'p', team: [], services: [] });
    catchUp([{ hook: 'Stop', session_id: 's', ts: T0, seq: 1 }]);
    expect(seenEvents().map((x) => x.ts)).toEqual([T0]);
    stopLive();
    expect(seenEvents()).toEqual([]);
  });
});

describe('all offices', () => {
  it('reads a 1.9 summary and treats anything else as an older office', () => {
    const s = parseSummary({ waiting: [{ kind: 'approval', text: 'use Bash', at: 5 }, 'junk'], busy: 1, errors: 2, active: ['manager', 3], prompt: 'x', lastEventAt: 9 });
    expect(s).toMatchObject({ busy: 1, errors: 2, active: ['manager'], waiting: [{ kind: 'approval', text: 'use Bash', at: 5 }] });
    expect(parseSummary('<html>')).toEqual({ old: true });
    expect(parseSummary({ busy: 1 })).toEqual({ old: true });
  });

  it('says how long ago', () => {
    expect(ago(null)).toBe('no events yet');
    expect(ago(T0, T0 + 20_000)).toBe('just now');
    expect(ago(T0, T0 + 5 * 60_000)).toBe('5 min ago');
    expect(ago(T0, T0 + 3 * 3600_000)).toBe('3 h ago');
  });

  it('A opens it, Esc closes it, T shows the timeline', () => {
    const base = { boss: false, agents: {}, layout: { rooms: [] } };
    expect(keyAction('a', base)).toEqual({ type: 'offices' });
    expect(keyAction('escape', { ...base, overviewOpen: true })).toEqual({ type: 'close' });
    expect(keyAction('t', base)).toEqual({ type: 'events' });
  });
});
