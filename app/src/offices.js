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
