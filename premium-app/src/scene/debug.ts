// URL switches for development and recording. The tools they turn on (DebugProps, PerfProbe) are loaded
// lazily, only when asked for, so they stay out of the normal page load.
const params = (() => { try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(); } })();

/** ?perf=<shot id>: measure frame times while that camera shot plays (PerfProbe). */
export const PERF_SHOT = params.get('perf');
/** ?debug=props: a test bench of props instead of the office (DebugProps). */
export const DEBUG = params.get('debug');
/** window.__office (the store) for automated checks and capture: in dev, or with ?debug / ?render / ?perf. */
export const EXPOSE_STORE = import.meta.env.DEV || params.has('debug') || params.has('render') || !!PERF_SHOT;
