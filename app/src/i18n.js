// Interface text. The office is English-only; tr() stays as the single place strings pass through
// (it fills {placeholders}), so a translation can be added here later without touching call sites.
export const lang = 'en';
export const LOCALE = 'en-US';

export function tr(text, vars) {
  let s = text;
  if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  return s;
}

export const STATE_LABEL = (state) => tr({ panic: 'ERROR!', down: 'offline' }[state] ?? state);
const SV = { up: 'running', down: 'crashed', unhealthy: 'unhealthy', restarting: 'restarting', stopped: 'stopped', removed: 'removed' };
export const SERVICE_LABEL = (state) => (SV[state] ? tr(SV[state]) : state);
