// The project switcher's data: GET /offices on the office server lists one office per project.
//   { "current": "/abs/path", "offices": [{ "project", "name", "url", "pid", "current" }] }
// Anything else (an older server, an HTML page, a bad shape) means "no switcher".
export function parseOffices(j) {
  if (!j || typeof j !== 'object' || !Array.isArray(j.offices)) return null;
  const list = [];
  for (const o of j.offices) {
    if (!o || typeof o !== 'object') continue;
    const url = typeof o.url === 'string' ? o.url : '';
    if (!/^https?:\/\//i.test(url)) continue;
    const project = typeof o.project === 'string' ? o.project : '';
    const name = (typeof o.name === 'string' && o.name) || project.split(/[\\/]/).pop() || url;
    list.push({ project, name, url, current: o.current === true || (!!project && project === j.current) });
  }
  return list;
}

// Fetches the list from the server at `base`. Returns { list } or { gone: true } on 404.
export async function fetchOffices(base, { timeout = 2000 } = {}) {
  try {
    const r = await fetch(`${base}/offices`, { signal: AbortSignal.timeout(timeout) });
    if (r.status === 404) return { gone: true };
    if (!r.ok) return { list: null };
    return { list: parseOffices(await r.json()) };
  } catch {
    return { list: null };
  }
}

// One office's /summary (1.9+). Anything else (an older office answers with its HTML page) is
// { old: true }; no answer at all is { down: true }.
export function parseSummary(j) {
  if (!j || typeof j !== 'object' || !Array.isArray(j.waiting)) return { old: true };
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : '');
  return {
    version: str(j.version, 20),
    lastEventAt: typeof j.lastEventAt === 'number' ? j.lastEventAt : null,
    busy: n(j.busy),
    errors: n(j.errors),
    servicesDown: n(j.servicesDown),
    prompt: str(j.prompt),
    active: Array.isArray(j.active) ? j.active.filter((x) => typeof x === 'string').slice(0, 12) : [],
    waiting: j.waiting.filter((w) => w && typeof w === 'object').map((w) => ({ kind: str(w.kind, 20), text: str(w.text), at: n(w.at) })),
  };
}

export async function fetchSummary(url, { timeout = 2500 } = {}) {
  try {
    const r = await fetch(`${url}/summary`, { cache: 'no-store', signal: AbortSignal.timeout(timeout) });
    const type = r.headers.get('content-type') || '';
    if (r.ok && type.includes('json')) return parseSummary(await r.json());
  } catch { /* an office before 1.9 answers /summary with its page and no CORS header: the fetch fails */ }
  // still there? /health answers on every version
  try {
    const h = await fetch(`${url}/health`, { cache: 'no-store', signal: AbortSignal.timeout(timeout) });
    const j = h.ok ? await h.json() : null;
    return j?.name === 'agent-office' ? { old: true, version: typeof j.version === 'string' ? j.version.slice(0, 20) : '' } : { down: true };
  } catch {
    return { down: true };
  }
}

export function ago(t, now = Date.now()) {
  if (!t) return 'no events yet';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}
