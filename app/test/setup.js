// Browser globals the UI modules touch at import time (as the old scenario scripts did).
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
};
globalThis.location = {
  search: '', port: '4777', protocol: 'http:', host: '127.0.0.1:4777', hostname: '127.0.0.1',
  origin: 'http://127.0.0.1:4777', href: 'http://127.0.0.1:4777/',
};
