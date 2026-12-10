// Who worked when, at the top of the Events tab: a row per agent with its stretches of work,
// errors (red) and moments it waited for you (amber). Click a moment to jump the feed there.
import { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useOffice } from '../store.js';
import { tr, LOCALE } from '../i18n.js';
import { segments, rangeFor, timelineRows } from '../timeline.js';
import { useNow } from './useNow.js';

const SPANS = [[3600_000, '1h'], [4 * 3600_000, '4h'], ['today', tr('Today')]];
const ROW = 15, LABEL = 62, W = 300, MAX_ROWS = 8;
const hhmm = (t) => new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hour12: false });

export default function Timeline() {
  const { marks, agents, jumpFeed } = useOffice(useShallow((s) => ({ marks: s.marks, agents: s.agents, jumpFeed: s.jumpFeed })));
  const [span, setSpan] = useState(SPANS[0][0]);
  const [hover, setHover] = useState(null);
  const t = useNow(15_000);
  const [from, to] = rangeFor(span, Math.max(t, marks.at(-1)?.ts ?? 0));
  const rows = useMemo(() => timelineRows(marks, from, to).filter((id) => agents[id]).slice(0, MAX_ROWS), [marks, from, to, agents]);
  if (!marks.length) return null;
  const x = (ts) => LABEL + ((ts - from) / (to - from)) * (W - LABEL - 4);
  const tsAt = (px) => from + ((px - LABEL) / (W - LABEL - 4)) * (to - from);
  const H = Math.max(1, rows.length) * ROW + 16;
  const pick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    if (px < LABEL) return;
    jumpFeed(Math.round(tsAt(px)));
  };
  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(px >= LABEL ? { px, ts: tsAt(px) } : null);
  };
  return (
    <section className="timeline" aria-label={tr('Timeline')}>
      <div className="tl-head">
        <b>{tr('Timeline')}</b>
        <span className="tl-legend"><i className="k-work" />{tr('work')}<i className="k-err" />{tr('error')}<i className="k-needs" />{tr('waited for you')}</span>
        <div className="seg small" role="radiogroup" aria-label={tr('Time range')}>
          {SPANS.map(([v, l]) => (
            <button key={l} type="button" role="radio" aria-checked={span === v} className={span === v ? 'on' : ''} onClick={() => setSpan(v)}>{l}</button>
          ))}
        </div>
      </div>
      {rows.length ? (
        <svg viewBox={`0 0 ${W} ${H}`} className="tl-svg" role="img" aria-label={tr('Activity from {a} to {b}; click to see the events of that moment', { a: hhmm(from), b: hhmm(to) })}
          onClick={pick} onMouseMove={move} onMouseLeave={() => setHover(null)}>
          {rows.map((id, i) => {
            const a = agents[id];
            const y = i * ROW + 2;
            const mine = marks.filter((m) => m.agent === id && m.ts >= from && m.ts <= to);
            return (
              <g key={id}>
                <text x={0} y={y + 10} className="tl-name">{a.name.length > 9 ? a.name.slice(0, 8) + '…' : a.name}</text>
                <line x1={LABEL} x2={W - 4} y1={y + 6.5} y2={y + 6.5} className="tl-track" />
                {segments(marks, id, { from }).filter((s) => s.end >= from).map((s) => (
                  <rect key={s.start} x={x(Math.max(s.start, from))} y={y + 2} rx={2} height={9}
                    width={Math.max(2.5, x(s.end) - x(Math.max(s.start, from)))} fill={a.color} className="tl-work">
                    <title>{`${a.name}: ${hhmm(s.start)}–${hhmm(s.end)} · ${s.n} ${tr('events')}`}</title>
                  </rect>
                ))}
                {mine.filter((m) => m.kind === 'error').map((m, k) => (
                  <circle key={`e${k}`} cx={x(m.ts)} cy={y + 6.5} r={2.6} className="tl-err"><title>{`${hhmm(m.ts)} · ${m.text}`}</title></circle>
                ))}
                {mine.filter((m) => m.kind === 'needs').map((m, k) => (
                  <path key={`n${k}`} d={`M${x(m.ts)} ${y} l3 4 l-3 4 l-3 -4 z`} className="tl-needs"><title>{`${hhmm(m.ts)} · ${tr('waited for you')}: ${m.text}`}</title></path>
                ))}
              </g>
            );
          })}
          {hover && <line x1={hover.px} x2={hover.px} y1={0} y2={H - 14} className="tl-cursor" />}
          <text x={LABEL} y={H - 2} className="tl-tick">{hhmm(from)}</text>
          <text x={(LABEL + W) / 2} y={H - 2} className="tl-tick" textAnchor="middle">{hover ? hhmm(hover.ts) : hhmm((from + to) / 2)}</text>
          <text x={W - 4} y={H - 2} className="tl-tick" textAnchor="end">{tr('now')}</text>
        </svg>
      ) : <p className="empty">{tr('Nothing in this time range')}</p>}
    </section>
  );
}
