// The time of the event being handled. Events replayed from the server's history keep their own
// time (feed times, timeline, "no activity for…"), and while catching up the office stays quiet:
// no sounds, bubbles, panics or desktop alerts for things that already happened.
export const clock = { at: null, quiet: false };
export const now = () => clock.at ?? Date.now();

// Runs fn with the clock set to `at` (a ms timestamp), quietly if asked.
export function at(ts, fn, quiet = clock.quiet) {
  const prev = { at: clock.at, quiet: clock.quiet };
  clock.at = typeof ts === 'number' && Number.isFinite(ts) ? ts : null;
  clock.quiet = quiet;
  try { return fn(); } finally { clock.at = prev.at; clock.quiet = prev.quiet; }
}
