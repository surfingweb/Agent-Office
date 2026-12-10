// Small guards for data that arrives from outside (hook events, the server, the project config).
// A malformed field is coerced or dropped here instead of breaking a render later.

// A string for display: numbers and booleans become text, anything else becomes ''.
export const str = (v) => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');

// A plain object, or {} for anything else (null, arrays, strings…).
export const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// A finite number, or the fallback.
export const num = (v, fallback = null) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
