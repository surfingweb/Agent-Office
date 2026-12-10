// All offices on this computer at a glance: one card per project with who is working, who is
// waiting for you and any errors. Reading another office's /summary does not keep it awake.
import { useEffect, useRef, useState } from 'react';
import { useOffice } from '../store.js';
import { tr } from '../i18n.js';
import { resolveServer } from '../live.js';
import { fetchOffices, fetchSummary, ago } from '../offices.js';
import Icon from './Icon.jsx';

const NEEDS = { approval: tr('needs your OK'), question: tr('has a question') };

export default function Overview() {
  const open = useOffice((s) => s.overviewOpen);
  const setOpen = useOffice((s) => s.setOverviewOpen);
  const [cards, setCards] = useState(null);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    let dead = false;
    let timer = null;
    const tick = async () => {
      const base = await resolveServer();
      const { list } = await fetchOffices(base);
      if (dead) return;
      const offices = list ?? [];
      const sums = await Promise.all(offices.map((o) => fetchSummary(o.url)));
      if (dead) return;
      setCards(offices.map((o, i) => ({ ...o, ...sums[i] })));
      timer = setTimeout(tick, 5000);
    };
    tick();
    ref.current?.focus();
    return () => { dead = true; clearTimeout(timer); };
  }, [open]);
  if (!open) return null;
  const close = () => setOpen(false);
  const now = Date.now();
  return (
    <div className="help-wrap" onClick={close}>
      <div className="overview" role="dialog" aria-modal="true" aria-label={tr('All offices')} onClick={(e) => e.stopPropagation()} ref={ref} tabIndex={-1}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
        <div className="pop-head">
          <b><Icon name="grid" size={15} /> {tr('All offices')}</b>
          <button type="button" className="icon-btn" aria-label={tr('Close')} onClick={close}><Icon name="x" /></button>
        </div>
        {!cards ? <p className="empty">{tr('Looking for offices…')}</p>
          : !cards.length ? <p className="empty">{tr('No other office is running. Each project gets one when you use Claude in it.')}</p>
          : (
            <div className="ov-grid">
              {cards.map((c) => {
                const waiting = c.waiting?.length ?? 0;
                const state = c.down ? 'down' : c.old ? 'old' : waiting ? 'needs' : c.errors || c.servicesDown ? 'bad' : c.busy ? 'busy' : 'idle';
                return (
                  <a key={c.url} href={c.current ? undefined : c.url} className={`ov-card ${state} ${c.current ? 'current' : ''}`}
                    onClick={c.current ? (e) => { e.preventDefault(); close(); } : undefined} title={c.project}>
                    <div className="ov-top">
                      <b>{c.name}</b>
                      {c.current && <span className="ov-here">{tr('this office')}</span>}
                    </div>
                    {c.down ? <p className="ov-line">{tr('Not answering')}</p>
                      : c.old ? <p className="ov-line">{tr('Version {v}: restart its Claude sessions after updating the plugin to see its status here', { v: c.version || tr('older') })}</p>
                      : (
                        <>
                          {waiting > 0 && c.waiting.slice(0, 2).map((w, i) => (
                            <p key={i} className="ov-needs"><Icon name="hand" size={13} />{NEEDS[w.kind] ?? w.kind}{w.text ? `: ${w.text}` : ''}</p>
                          ))}
                          <p className="ov-line">
                            {c.busy ? tr('Working') : waiting ? tr('Waiting for you') : tr('Idle')}
                            {c.active.length > 0 && ` · ${c.active.join(', ')}`}
                          </p>
                          {c.prompt && c.busy > 0 && <p className="ov-prompt">“{c.prompt}”</p>}
                          <p className="ov-meta">
                            {c.errors > 0 && <span className="ov-err">{c.errors === 1 ? tr('1 error in the last hour') : tr('{n} errors in the last hour', { n: c.errors })}</span>}
                            {c.servicesDown > 0 && <span className="ov-err">{c.servicesDown === 1 ? tr('1 service down') : tr('{n} services down', { n: c.servicesDown })}</span>}
                            <span>{tr('Last event {when}', { when: ago(c.lastEventAt, now) })}</span>
                          </p>
                        </>
                      )}
                  </a>
                );
              })}
            </div>
          )}
        <p className="help-foot">{tr('Click an office to open it. Updated every 5 seconds.')}</p>
      </div>
    </div>
  );
}
