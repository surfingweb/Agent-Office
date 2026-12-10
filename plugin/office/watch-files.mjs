// Follows log files (like tail -F). In .agent-office.json:
//   "logs": [{ "path": "logs/api.log", "agent": "backend" }]
// startFiles() returns { stop() } so the server can restart it when the settings change.
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { trim } from './common.mjs';
import { RateLimit } from './rate.mjs';

export function startFiles(config, projectDir, emit, status, resolve, sev) {
  const limit = new RateLimit();
  const timers = [];
  const ids = [];
  status.logs = 0;
  for (const entry of config.logs || []) {
    if (!entry || typeof entry.path !== 'string') continue;
    const file = path.resolve(projectDir, entry.path);
    const name = entry.name || path.basename(file);
    const agent = entry.agent || resolve(name);
    const id = `file:${file}`;
    let pos = 0;
    let rest = '';
    let decoder = new StringDecoder('utf8'); // keeps a multi-byte character split across reads whole
    let present = null;
    status.logs += 1;
    ids.push({ id, name, agent });

    const read = () => {
      let st;
      try { st = fs.statSync(file); } catch {
        if (present !== false) {
          present = false;
          emit({ hook: 'Service', id, name, kind: 'file', agent, state: 'stopped', severity: 'info', detail: 'File not found' });
        }
        return;
      }
      if (present !== true) {
        // A file that exists when watching starts: skip its old lines.
        // A file that appears later: read it from the start.
        if (present === null) pos = st.size;
        present = true;
        emit({ hook: 'Service', id, name, kind: 'file', agent, state: 'up', severity: 'info', detail: entry.path });
      }
      if (st.size < pos) { pos = 0; rest = ''; decoder = new StringDecoder('utf8'); } // truncated (rotated)
      if (st.size === pos) return;
      let n = 0;
      const buf = Buffer.alloc(Math.min(st.size - pos, 512_000));
      try {
        const fd = fs.openSync(file, 'r');
        try { n = fs.readSync(fd, buf, 0, buf.length, pos); } finally { fs.closeSync(fd); }
      } catch { return; }
      pos += n;
      const lines = (rest + decoder.write(buf.subarray(0, n))).split('\n');
      rest = lines.pop();
      if (rest.length > 64_000) rest = rest.slice(-64_000); // a file with no newlines must not grow memory forever
      for (const line of lines) {
        const text = line.trim();
        if (!text) continue;
        const c = sev.line(name, text);
        if (!c) continue;
        if (!limit.allow(id, c.level)) continue;
        emit({ hook: 'Log', source: name, kind: 'file', agent, level: c.level, severity: c.severity, key: c.key, count: c.count, escalated: c.escalated || undefined, text: trim(text, 280) });
      }
    };
    read();
    timers.push(setInterval(read, 700));
  }
  return {
    // Stop watching. Files not in `keep` (ids of the watcher that replaces this one) are shown as removed.
    stop({ keep } = {}) {
      for (const t of timers.splice(0)) clearInterval(t);
      if (keep) {
        for (const f of ids) {
          if (!keep.has(f.id)) emit({ hook: 'Service', id: f.id, name: f.name, kind: 'file', agent: f.agent, state: 'removed', detail: 'No longer watched' });
        }
      }
    },
    ids: () => ids.map((f) => f.id),
  };
}
