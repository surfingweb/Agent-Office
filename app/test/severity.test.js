import { describe, it, expect } from 'vitest';
import {
  SEV, LEVELS, rank, maxSev, fromLegacy, visibleSev, colorOf, atLeast, isLevel, entrySev, termClass,
  mergeSettings, loadLocalSettings, saveLocalSettings, DEFAULT_SETTINGS,
} from '../src/severity.js';

describe('severity helpers', () => {
  it('levels are ordered', () => {
    expect(LEVELS).toEqual(['info', 'minor', 'moderate', 'major', 'critical']);
    expect(rank('critical')).toBeGreaterThan(rank('major'));
    expect(maxSev('minor', 'major')).toBe('major');
    expect(isLevel('moderate')).toBe(true);
    expect(isLevel('error')).toBe(false);
  });

  it('legacy levels map to severities', () => {
    expect(fromLegacy('error')).toBe('moderate');
    expect(fromLegacy('warn')).toBe('minor');
    expect(fromLegacy('info')).toBe('info');
    expect(fromLegacy(undefined)).toBe('info');
  });

  it('visibility follows the colour mode', () => {
    const status = { colorMode: 'status', panicAt: 'major' };
    const red = { colorMode: 'red', panicAt: 'major' };
    expect(visibleSev('info', status)).toBeNull();
    expect(visibleSev(null, status)).toBeNull();
    expect(visibleSev('minor', status)).toBe('minor');
    expect(visibleSev('moderate', red)).toBeNull();
    expect(visibleSev('critical', red)).toBe('major');
    expect(colorOf('minor', status)).toBe(SEV.minor.fill);
    expect(colorOf('minor', status, 'text')).toBe(SEV.minor.text);
    expect(colorOf('info', status)).toBeNull();
  });

  it('atLeast honours "off"', () => {
    expect(atLeast('critical', 'off')).toBe(false);
    expect(atLeast('major', 'moderate')).toBe(true);
    expect(atLeast('minor', 'moderate')).toBe(false);
  });

  it('settings: browser > project > defaults', () => {
    expect(mergeSettings()).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings({ panicAt: 'minor', sound: 'off' }, { panicAt: 'critical' })).toMatchObject({ panicAt: 'critical', sound: 'off' });
    saveLocalSettings({ feedMin: 'major' });
    expect(loadLocalSettings()).toEqual({ feedMin: 'major' });
  });
});

describe('boss terminal line colour', () => {
  it('uses the severity the store writes, not the legacy level names', () => {
    expect(termClass({ level: 'major', severity: 'major' })).toBe('err');
    expect(termClass({ level: 'critical' })).toBe('err');
    expect(termClass({ severity: 'moderate' })).toBe('err');
    expect(termClass({ severity: 'minor', level: 'minor' })).toBe('warn');
    expect(termClass({ severity: 'info' })).toBe('');
  });
  it('still understands very old entries', () => {
    expect(termClass({ level: 'error' })).toBe('err');
    expect(termClass({ level: 'warn' })).toBe('warn');
    expect(termClass({})).toBe('');
    expect(termClass(null)).toBe('');
    expect(entrySev({ level: 'warn' })).toBe('minor');
  });
});
