import { describe, it, expect, beforeEach } from 'vitest';
import { keyAction } from '../src/keys.js';
import { startModeFor } from '../src/store.js';
import { filterFeed, newSince } from '../src/feed.js';
import { waitingIds, titleFor } from '../src/attention.js';
import { jumpRooms } from '../src/layout.js';
import { S } from './helpers.js';

beforeEach(() => { S().setMode('sim'); S().setTeam([{ id: 'backend' }, { id: 'frontend' }, { id: 'qa' }], { replace: true }); useClean(); });
const useClean = () => S().setHelpOpen(false) || S().setSettingsOpen(false);

describe('start mode', () => {
  const loc = (o) => ({ search: '', port: '4777', protocol: 'http:', ...o });
  it('Live when served by the office server', () => expect(startModeFor(loc())).toBe('live'));
  it('Simulation under the Vite dev server or from a file', () => {
    expect(startModeFor(loc({ port: '5173' }))).toBe('sim');
    expect(startModeFor(loc({ protocol: 'file:', port: '' }))).toBe('sim');
  });
  it('a recording is never Live', () => {
    expect(startModeFor(loc({ search: '?replay=x.json' }))).toBe('sim');
    expect(startModeFor(loc(), 'rec.json')).toBe('sim');
  });
  it('?mode= wins', () => {
    expect(startModeFor(loc({ search: '?mode=sim' }))).toBe('sim');
    expect(startModeFor(loc({ port: '5173', search: '?mode=live' }))).toBe('live');
  });
});

describe('keyboard shortcuts', () => {
  const st = (o = {}) => ({ ...S(), ...o });
  it('room keys follow the jump order: manager, team rooms, lounge, meeting', () => {
    const order = jumpRooms(S().layout).map((r) => r.id);
    expect(order).toEqual(['manager', 'backend', 'frontend', 'qa', 'lounge', 'meeting']);
    expect(keyAction('1', st())).toEqual({ type: 'room', id: 'manager' });
    expect(keyAction('2', st())).toEqual({ type: 'room', id: 'backend' });
    expect(keyAction('9', st())).toBeNull(); // no ninth room
    expect(keyAction('0', st())).toEqual({ type: 'overview' });
  });
  it('[ and ] step through the agents and wrap', () => {
    const ids = Object.keys(S().agents);
    expect(keyAction(']', st({ selected: null }))).toEqual({ type: 'inspect', id: ids[0] });
    expect(keyAction('[', st({ selected: null }))).toEqual({ type: 'inspect', id: ids.at(-1) });
    expect(keyAction(']', st({ selected: ids.at(-1) }))).toEqual({ type: 'inspect', id: ids[0] });
  });
  it('F follows only with someone selected; Esc closes, then unfollows, then deselects', () => {
    expect(keyAction('f', st({ selected: null }))).toBeNull();
    expect(keyAction('f', st({ selected: 'qa' }))).toEqual({ type: 'follow', id: 'qa' });
    expect(keyAction('escape', st({ helpOpen: true, follow: 'qa', selected: 'qa' }))).toEqual({ type: 'close' });
    expect(keyAction('escape', st({ follow: 'qa', selected: 'qa' }))).toEqual({ type: 'unfollow' });
    expect(keyAction('escape', st({ selected: 'qa' }))).toEqual({ type: 'deselect' });
    expect(keyAction('escape', st({ selected: null }))).toBeNull();
  });
  it('boss mode keeps its own keys; cinema blocks camera keys but not C', () => {
    for (const k of ['1', 'h', 'n', '?', 'c', 'escape']) expect(keyAction(k, st({ boss: true }))).toBeNull();
    expect(keyAction('1', st({ cinema: true }))).toBeNull();
    expect(keyAction('c', st({ cinema: true }))).toEqual({ type: 'cinema' });
    expect(keyAction('?', st({ cinema: true }))).toEqual({ type: 'help' });
  });
  it('the other keys', () => {
    expect(keyAction('h', st())).toEqual({ type: 'panel' });
    expect(keyAction('n', st())).toEqual({ type: 'theme' });
    expect(keyAction('m', st())).toEqual({ type: 'mute' });
    expect(keyAction('/', st())).toEqual({ type: 'search' });
    expect(keyAction('b', st())).toEqual({ type: 'boss' });
    expect(keyAction('x', st())).toBeNull();
  });
});

describe('event feed filters', () => {
  const rows = [
    { text: 'Edit src/auth.ts', who: 'Backend', agent: 'backend', severity: 'info', time: '1' },
    { text: 'npm test failed', who: 'Backend', agent: 'backend', severity: 'moderate', source: 'npm', time: '2' },
    { text: 'Write Login.tsx', who: 'Frontend', agent: 'frontend', severity: 'info', time: '3' },
  ];
  it('by agent, level and words (all words must match, any field)', () => {
    expect(filterFeed(rows, { agent: 'frontend' }).map((r) => r.time)).toEqual(['3']);
    expect(filterFeed(rows, { feedMin: 'minor' }).map((r) => r.time)).toEqual(['2']);
    expect(filterFeed(rows, { query: 'backend auth' }).map((r) => r.time)).toEqual(['1']);
    expect(filterFeed(rows, { query: 'NPM' }).map((r) => r.time)).toEqual(['2']);
    expect(filterFeed(rows, {})).toHaveLength(3);
  });
  it('counts what arrived while paused, also when the top line was merged', () => {
    const frozen = rows.slice(1);
    expect(newSince(rows, frozen)).toBe(1);
    expect(newSince([{ ...rows[0] }, { ...rows[1], count: 2 }], frozen)).toBe(1); // found again by text
    expect(newSince(rows, [])).toBe(3);
  });
});

describe('attention', () => {
  it('lists who waits (oldest first), skipping the quiet "your turn"', () => {
    const agents = {
      a: { id: 'a', needs: { kind: 'approval', at: 2 } },
      b: { id: 'b', needs: { kind: 'input', at: 1 } },
      c: { id: 'c', needs: { kind: 'question', at: 1 } },
      d: { id: 'd', needs: null },
    };
    expect(waitingIds(agents)).toEqual(['c', 'a']);
    expect(titleFor('Agent Office', 2)).toBe('(2) Waiting for you · Agent Office');
    expect(titleFor('Agent Office', 0)).toBe('Agent Office');
  });
});

describe('panel and camera state', () => {
  it('inspect selects, opens the Team tab and asks the camera to come over', () => {
    S().setTab('events'); S().setPanelOpen(false);
    const before = S().camReq?.nonce ?? 0;
    S().inspect('qa');
    expect(S()).toMatchObject({ selected: 'qa', tab: 'team', panelOpen: true });
    expect(S().camReq).toMatchObject({ kind: 'agent', id: 'qa', nonce: before + 1 });
    S().inspect('nobody');
    expect(S().selected).toBe('qa');
  });
  it('follow ends when the agent is deselected or the mode changes', () => {
    S().focusAgent('qa', { follow: true });
    S().select('qa'); // was not selected → selects, follow stays
    expect(S().follow).toBe('qa');
    S().select('qa'); // deselect
    expect(S().follow).toBeNull();
    S().focusAgent('qa', { follow: true });
    S().setMode('sim');
    expect(S().follow).toBeNull();
  });
  it('remembers the tab and the hidden panel', () => {
    S().setTab('services'); S().setPanelOpen(false);
    expect(JSON.parse(localStorage.getItem('agent-office-ui'))).toMatchObject({ tab: 'services', panelOpen: false });
    S().setTab('nope');
    expect(S().tab).toBe('services');
    S().setPanelOpen(true);
  });
});
