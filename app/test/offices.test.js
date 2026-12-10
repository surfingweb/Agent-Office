import { describe, it, expect, afterEach, vi } from 'vitest';
import { parseOffices, fetchOffices } from '../src/offices.js';

const body = {
  current: '/work/my-app',
  offices: [
    { project: '/work/my-app', name: 'my-app', url: 'http://127.0.0.1:4778', pid: 1, current: true },
    { project: '/work/shop', name: 'shop', url: 'http://127.0.0.1:4779', pid: 2 },
    { project: '/x', name: 'bad', url: 'javascript:alert(1)' },
    null,
  ],
};

describe('project switcher data', () => {
  it('parses the /offices answer', () => {
    expect(parseOffices(body)).toEqual([
      { project: '/work/my-app', name: 'my-app', url: 'http://127.0.0.1:4778', current: true },
      { project: '/work/shop', name: 'shop', url: 'http://127.0.0.1:4779', current: false },
    ]);
  });
  it('rejects other shapes', () => {
    for (const v of [null, 'x', {}, { offices: 'no' }, []]) expect(parseOffices(v)).toBeNull();
  });

  afterEach(() => { delete globalThis.fetch; });
  it('a 404 (older server) means: hide and stop asking', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    expect(await fetchOffices('http://s')).toEqual({ gone: true });
  });
  it('an HTML page or a network error means: nothing to show', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('<!doctype'); } }));
    expect(await fetchOffices('http://s')).toEqual({ list: null });
    globalThis.fetch = vi.fn(async () => { throw new TypeError('offline'); });
    expect(await fetchOffices('http://s')).toEqual({ list: null });
  });
});
