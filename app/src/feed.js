// Event feed filtering (pure, so it can be tested without a browser).
import { atLeast } from './severity.js';

// rows: feed entries { text, who, agent, source, severity }. query matches the text, the agent's
// name or the source, case-insensitively; every word must match somewhere.
export function filterFeed(rows, { query = '', agent = '', feedMin = 'info' } = {}) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((l) => {
    if (agent && l.agent !== agent) return false;
    if (!atLeast(l.severity ?? 'info', feedMin)) return false;
    if (!words.length) return true;
    const hay = `${l.text ?? ''} ${l.who ?? ''} ${l.source ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// While the feed is paused the list stays as it was; this counts what arrived since.
export function newSince(feed, frozen) {
  if (!frozen?.length) return feed.length;
  const top = frozen[0];
  let i = feed.indexOf(top);
  // a repeated line is replaced (count +1) and moves to the top: find it by key or text instead
  if (i < 0) i = feed.findIndex((l) => (top.key ? l.key === top.key : l.time === top.time && l.text === top.text));
  return i < 0 ? feed.length : i;
}
