// Preferences shared by every office on this computer (each office has its own port, so the
// browser's localStorage is per office). Stored in the run folder; only known keys and values.
import fs from 'node:fs';
import path from 'node:path';
import { RUN_DIR, ensureRunDir } from './net.mjs';

export const PREFS_FILE = path.join(RUN_DIR, 'prefs.json');
const CHECK = {
  theme: (v) => v === 'day' || v === 'night',
  chime: (v) => typeof v === 'boolean',
};

export function cleanPrefs(p) {
  const out = {};
  if (!p || typeof p !== 'object' || Array.isArray(p)) return out;
  for (const [k, ok] of Object.entries(CHECK)) if (k in p && ok(p[k])) out[k] = p[k];
  return out;
}

export function readPrefs(file = PREFS_FILE) {
  try { return cleanPrefs(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return {}; }
}

// Merges the valid keys of `p` into the file. Returns the stored prefs.
export function writePrefs(p, file = PREFS_FILE) {
  const next = { ...readPrefs(file), ...cleanPrefs(p) };
  ensureRunDir();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return next;
}
