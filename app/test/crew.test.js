import { describe, it, expect, beforeEach } from 'vitest';
import { parseLook, baseLook, crewFor, personName, SKIN, HAIR } from '../src/crew.js';
import { stopLive } from '../src/live.js';
import { S } from './helpers.js';

describe('parseLook', () => {
  it('beards: full, mustache, goatee or none; true and false still work', () => {
    expect(parseLook({ beard: 'Mustache' })).toEqual({ beard: 'mustache' });
    expect(parseLook({ beard: 'goatee', beardColor: 'red' })).toEqual({ beard: 'goatee', beardColor: HAIR.red });
    expect(parseLook({ beard: 'none' })).toEqual({ beard: false });
    expect(parseLook({ beard: true })).toEqual({ beard: true }); // drawn as full
    expect(parseLook({ beard: false })).toEqual({ beard: false });
    expect(parseLook({ beard: 'sideburns', beardColor: 'nope' })).toEqual({});
  });

  it('tops: tee, plaid with its line colour, suit with a tie colour', () => {
    expect(parseLook({ top: 'Plaid', shirt: '#7a2f2f', shirt2: '#f0ebe0' })).toEqual({ top: 'plaid', shirt: '#7a2f2f', shirt2: '#f0ebe0' });
    expect(parseLook({ top: 'suit', tie: '#c8121e' })).toEqual({ top: 'suit', tie: '#c8121e' });
    expect(parseLook({ top: 'hoodie', tie: 'red' })).toEqual({});
  });

  it('keeps valid fields and resolves named colours', () => {
    expect(parseLook({ name: 'Sam', skin: 'light', hair: 'brown', style: 'short', beard: true })).toEqual({
      name: 'Sam', skin: SKIN.light, hair: HAIR.brown, style: 'short', beard: true,
    });
    expect(parseLook({ hair: 'red', style: 'bald', glasses: false, shirt: '#123ABC', pants: '#fff', shoes: '#000000', skin: '#aa8866' }))
      .toEqual({ hair: HAIR.red, style: 'bald', glasses: false, shirt: '#123ABC', pants: '#fff', shoes: '#000000', skin: '#aa8866' });
    expect(parseLook({ hair: 'White', style: 'Ponytail' })).toEqual({ hair: HAIR.white, style: 'ponytail' });
  });

  it('drops invalid values', () => {
    expect(parseLook({ name: 5, skin: 'green', hair: '#12', style: 'mohawk', beard: 'yes', glasses: 1, shirt: 'red', pants: '#ggg' })).toEqual({});
    expect(parseLook({ name: '   ' })).toEqual({});
    for (const v of [null, undefined, 'x', 3, [], [{ name: 'a' }]]) expect(parseLook(v)).toEqual({});
  });
});

describe('looks from the team config', () => {
  beforeEach(() => { stopLive(); S().setMode('live'); });

  it('a team entry with a look becomes that person', () => {
    S().setTeam([{ id: 'loads', name: 'Sam · Loads', look: { name: 'Sam', skin: 'light', hair: 'brown', style: 'short', beard: true, shirt: '#ff0000' } }], { replace: true });
    const a = S().agents.loads;
    expect(a.name).toBe('Sam');
    expect(a.title).toBe('Sam · Loads');
    expect(a.look).toMatchObject({ skin: SKIN.light, hair: HAIR.brown, style: 'short', beard: true, shirt: '#ff0000' });
    expect(personName('loads')).toBe('Sam');
  });

  it('an invalid look falls back to the generated one', () => {
    S().setTeam([{ id: 'billing', look: { skin: 'green', style: 'mohawk', name: 42 } }], { replace: true });
    expect(S().agents.billing.look).toEqual(baseLook('billing'));
    expect(S().agents.billing.name).toBe(baseLook('billing').name);
  });

  it('a changed look reaches agents that are already there', () => {
    S().setTeam([{ id: 'loads' }], { replace: true });
    const before = S().agents.loads.name;
    S().setTeam([{ id: 'loads', look: { name: 'Sam', style: 'bald' } }], { replace: true });
    expect(before).not.toBe('Sam');
    expect(S().agents.loads.name).toBe('Sam');
    expect(S().agents.loads.look.style).toBe('bald');
    expect(crewFor('loads')).toBe(crewFor('loads')); // stable object for React
  });
});
