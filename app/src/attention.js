// When Claude starts waiting for you: put the count in the tab title and, if you turned desktop
// alerts on, show a system notification while the page is not in front.
import { useOffice } from './store.js';
import logoUrl from './assets/pepper.png';
import { tr } from './i18n.js';

// agent ids that need a person now (approval or a question), oldest first
export function waitingIds(agents) {
  return Object.values(agents)
    .filter((a) => a.needs && a.needs.kind !== 'input')
    .sort((x, y) => x.needs.at - y.needs.at)
    .map((a) => a.id);
}

export function titleFor(base, n) {
  return n > 0 ? `(${n}) ${tr('Waiting for you')} · ${base}` : base;
}

export function watchAttention() {
  if (typeof document === 'undefined') return () => {};
  const base = document.title || 'Agent Office';
  const notified = new Map(); // id -> needs.at already announced
  let last = '';
  const run = (s) => {
    const ids = waitingIds(s.agents);
    const key = ids.join(',');
    if (key !== last) { last = key; document.title = titleFor(base, ids.length); }
    for (const id of [...notified.keys()]) if (!ids.includes(id)) notified.delete(id);
    for (const id of ids) {
      const a = s.agents[id];
      if (notified.get(id) === a.needs.at) continue;
      notified.set(id, a.needs.at);
      // a wait replayed from history (page reloaded) was announced already, or is old news
      if (Date.now() - a.needs.at > 30_000) continue;
      if (!s.desktopAlerts || typeof Notification === 'undefined' || Notification.permission !== 'granted') continue;
      if (document.visibilityState === 'visible' && document.hasFocus()) continue;
      try {
        const n = new Notification(tr('{name} {what}', { name: a.name, what: a.needs.kind === 'question' ? tr('has a question') : tr('needs your OK') }), {
          body: a.needs.text || tr('Answer in your Claude terminal.'), tag: `agent-office-${id}`, silent: false, icon: logoUrl,
        });
        n.onclick = () => { window.focus(); useOffice.getState().inspect(id); n.close(); };
      } catch { /* some browsers only allow notifications from a service worker */ }
    }
  };
  run(useOffice.getState());
  const unsub = useOffice.subscribe(run);
  return () => { unsub(); document.title = base; };
}
