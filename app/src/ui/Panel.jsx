// The side panel: a compact header (project, connection, counts), whoever is waiting for you,
// then three tabs — Team (with the selected agent's details), Events and Services. Settings and
// the shortcut list open as popovers; the panel itself can be hidden (H).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useOffice } from '../store.js';
import { SEV, SEV_LOWER, LEVELS, rank, visibleSev, maxSev } from '../severity.js';
import { tr, STATE_LABEL, SERVICE_LABEL } from '../i18n.js';
import { resolveServer, seenEvents } from '../live.js';
import { statsFor, duration, nearestEntry } from '../timeline.js';
import { quietMinutes } from '../activity.js';
import { buildRecording, download, parseRecording } from '../recording.js';
import Timeline from './Timeline.jsx';
import { useNow } from './useNow.js';
import { runDemo, demoRunning } from '../demo.js';
import { fetchOffices } from '../offices.js';
import { filterFeed, newSince } from '../feed.js';
import { SHORTCUTS } from '../keys.js';
import Icon from './Icon.jsx';
import logoUrl from '../assets/pepper.png';

const CONN = {
  off: [tr('Not connected'), '#8f9bb3'],
  connecting: [tr('Connecting…'), '#e0a03a'],
  on: [tr('Live'), '#4cc38a'],
  replay: [tr('Replaying a recording'), '#7c9cff'],
  reconnecting: [tr('Reconnecting…'), '#e0a03a'],
  error: [tr('Server not found'), '#ff5a5f'],
};
const CONN_HELP = tr('Run /agent-office:office or /agent-office:doctor in Claude');
const KIND_ICON = { docker: 'docker', terminal: 'terminal', file: 'file' };
const NEEDS_LABEL = { approval: tr('needs your OK'), question: tr('has a question'), input: tr('your turn') };

// ---------- small pieces ----------

function IconButton({ icon, label, onClick, pressed, expanded, className = '', controls, badge }) {
  return (
    <button type="button" className={`ibtn ${className}`} onClick={onClick} aria-label={label} title={label}
      aria-pressed={pressed} aria-expanded={expanded} aria-controls={controls}>
      <Icon name={icon} size={17} />
      {badge ? <span className="ibtn-badge">{badge}</span> : null}
    </button>
  );
}

function Seg({ label, value, options, onChange, small = false }) {
  return (
    <div className={`seg ${small ? 'seg-sm' : ''}`} role="group" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
      {options.map(([v, l, icon]) => (
        <button key={v} type="button" className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onChange(v)}>
          {icon && <Icon name={icon} size={14} />}{l}
        </button>
      ))}
    </div>
  );
}

// Active problems by severity: the agents' grouped problems + failing services
function useCounts() {
  const issues = useOffice((s) => s.issues);
  const services = useOffice((s) => s.services);
  const c = { minor: 0, moderate: 0, major: 0, critical: 0 };
  for (const is of Object.values(issues)) if (c[is.severity] !== undefined) c[is.severity]++;
  for (const sv of Object.values(services)) if (c[sv.severity] !== undefined) c[sv.severity]++;
  return c;
}

function Counts() {
  const c = useCounts();
  const items = ['critical', 'major', 'moderate', 'minor'].filter((k) => c[k]);
  if (!items.length) return <span className="ok-pill"><Icon name="check" size={12} />{tr('No problems')}</span>;
  return items.map((k) => <span key={k} className={`count sev-${k}`}><i />{c[k]} {SEV_LOWER[k]}</span>);
}

// shown severity of an agent's row
const rowSev = (a, settings) => {
  const isBad = a.state === 'panic' || a.down;
  return visibleSev(isBad ? maxSev(maxSev(a.sev ?? 'info', a.down?.severity ?? 'info'), a.alarm?.severity ?? 'major') : a.sev, settings);
};

// ---------- header bits ----------

// One office per project: when the server runs more than one, switch between them.
// Older servers have no /offices (404): then nothing is shown.
function OfficeSwitcher() {
  const live = useOffice((s) => s.mode === 'live');
  const [offices, setOffices] = useState(null);
  useEffect(() => {
    let dead = false;
    let timer = null;
    let base = null; // looked up once: under the Vite dev server a lookup scans many ports
    const tick = async () => {
      base ??= await resolveServer();
      if (dead) return;
      const r = await fetchOffices(base);
      if (dead) return;
      setOffices(r.list ?? null);
      if (!r.gone && live) timer = setTimeout(tick, 10_000);
    };
    tick();
    return () => { dead = true; clearTimeout(timer); };
  }, [live]);
  if (!offices || offices.length < 2) return null;
  const current = offices.find((o) => o.current);
  return (
    <select
      className="office-switch"
      aria-label={tr('Switch project office')}
      value={current?.url ?? ''}
      onChange={(e) => { if (e.target.value && e.target.value !== current?.url) window.location.href = e.target.value; }}
    >
      {!current && <option value="">{tr('Choose a project…')}</option>}
      {offices.map((o) => <option key={o.url} value={o.url} title={o.project}>{o.name}</option>)}
    </select>
  );
}

function DemoButton() {
  const [busy, setBusy] = useState(demoRunning());
  const run = () => { if (busy) return; setBusy(true); runDemo().finally(() => setBusy(demoRunning())); };
  return (
    <button type="button" className="chip-btn" onClick={run} disabled={busy} aria-busy={busy} title={tr('Play a short scripted session in this browser only')}>
      <Icon name="play2" size={12} />{busy ? tr('Test running…') : tr('Test events')}
    </button>
  );
}

// The premium office (built from the user's own Synty pack with /agent-office:premium)
function PremiumLink() {
  const [ready, setReady] = useState(null);
  const [base, setBase] = useState('');
  useEffect(() => {
    resolveServer().then((b) => { setBase(b); return fetch(`${b}/health`, { signal: AbortSignal.timeout(1500) }); }).then((r) => r.json())
      .then((j) => setReady(!!j.premium)).catch(() => setReady(null));
  }, []);
  if (ready === null) return null;
  // the server's own address: under the Vite dev server "/premium/" would point at Vite
  return ready
    ? <a className="foot-link premium" href={`${base}/premium/`}><Icon name="sparkle" size={14} />{tr('Premium office')}</a>
    : <span className="foot-hint" title={tr('Premium 3D office: run /agent-office:premium in Claude')}><Icon name="sparkle" size={14} />{tr('Premium office')}</span>;
}

function StatusRow() {
  const { mode, conn, setMode, replay } = useOffice(useShallow((s) => ({ mode: s.mode, conn: s.conn, setMode: s.setMode, replay: !!s.replayInfo })));
  if (replay) return null;
  const [text, color] = mode === 'live' ? (CONN[conn] ?? CONN.off) : [tr('Simulated team'), '#a78bfa'];
  return (
    <div className="status-row">
      <span className={`conn-pill conn-${mode === 'live' ? conn : 'sim'}`} title={mode === 'live' && conn === 'error' ? CONN_HELP : undefined}>
        <span className="dot" style={{ background: color }} />{text}
      </span>
      {mode === 'live' && <DemoButton />}
      <div className="mode-switch">
        <Seg small label={tr('Mode')} value={mode} onChange={setMode} options={[['live', tr('Live')], ['sim', tr('Simulation')]]} />
      </div>
      {mode === 'live' && conn === 'error' && <p className="conn-help">{CONN_HELP}</p>}
    </div>
  );
}

const when = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); };
function ReplayCard() {
  const replayInfo = useOffice((s) => s.replayInfo);
  const fromFile = useOffice((s) => !!s.replayFile);
  const close = useOffice((s) => s.closeRecording);
  if (!replayInfo) return null;
  return (
    <div className="replay-card">
      <div className="replay-top">
        <b><Icon name="play" size={13} /> {replayInfo.title}</b>
        {fromFile && <button type="button" className="chip-btn" onClick={close}>{tr('Back to the office')}</button>}
      </div>
      <span>{replayInfo.recordedAt ? `${when(replayInfo.recordedAt)} · ` : ''}{tr('real hook events')}</span>
      <div className="replay-bar"><i style={{ width: `${(100 * replayInfo.at) / Math.max(1, replayInfo.total)}%` }} /></div>
    </div>
  );
}

// Whoever Claude is waiting on, at the top where it can't be missed
function NeedsStrip() {
  const waiting = useOffice(useShallow((s) => Object.values(s.agents).filter((a) => a.needs && a.needs.kind !== 'input').map((a) => a.id)));
  const agents = useOffice((s) => s.agents);
  const inspect = useOffice((s) => s.inspect);
  if (!waiting.length) return null;
  return (
    <div className="needs-strip" role="status">
      {waiting.map((id) => {
        const a = agents[id];
        return (
          <button key={id} type="button" className="needs-item" onClick={() => inspect(id)}>
            <Icon name="hand" size={16} />
            <span><b>{a.name}</b> {NEEDS_LABEL[a.needs.kind]}</span>
            {a.needs.text && <em>{a.needs.text}</em>}
            {a.needs.unsure > 1 && <em className="unsure">{tr('{n} agents were running this tool; this is the most likely one', { n: a.needs.unsure })}</em>}
          </button>
        );
      })}
      <p className="needs-hint">{tr('Answer in your Claude terminal.')}</p>
    </div>
  );
}

// ---------- settings ----------

const PANIC_OPTS = [['minor', tr('Minor')], ['moderate', tr('Moderate')], ['major', tr('Major')], ['critical', tr('Critical')]];
const SOUND_OPTS = [['off', tr('Off')], ['major', tr('Major')], ['critical', tr('Critical')]];
const COLOR_OPTS = [['status', tr('By status')], ['red', tr('Red only')]];
const LEGEND = {
  info: tr('plain log, 2xx/3xx/404'),
  minor: tr('warning, retry, timeout, 4xx'),
  moderate: tr('ERROR line, failed tool, 5xx'),
  major: 'Traceback, …Error:, unhealthy, exit ≠ 0',
  critical: tr('FATAL, PANIC, OOM, DB auth, container crashed'),
};

function Field({ label, hint, children }) {
  return (
    <div className="field">
      <span className="field-label">{label}{hint && <em>{hint}</em>}</span>
      {children}
    </div>
  );
}

function DesktopAlerts() {
  const on = useOffice((s) => s.desktopAlerts);
  const set = useOffice((s) => s.setDesktopAlerts);
  const supported = typeof Notification !== 'undefined';
  const [perm, setPerm] = useState(supported ? Notification.permission : 'unsupported');
  const toggle = async () => {
    if (on) { set(false); return; }
    if (!supported) return;
    let p = Notification.permission;
    if (p === 'default') { try { p = await Notification.requestPermission(); } catch { p = 'denied'; } }
    setPerm(p);
    set(p === 'granted');
  };
  return (
    <Field label={tr('Desktop alerts')} hint={tr('when Claude waits for you')}>
      <button type="button" role="switch" aria-checked={on} className={`switch ${on ? 'on' : ''}`} onClick={toggle} disabled={!supported || (perm === 'denied' && !on)}>
        <i />{!supported ? tr('Not supported in this browser') : perm === 'denied' && !on ? tr('Blocked in browser settings') : on ? tr('On') : tr('Off')}
      </button>
    </Field>
  );
}

function SettingsPopover() {
  const s = useOffice(useShallow((x) => ({
    open: x.settingsOpen, setOpen: x.setSettingsOpen, themeMode: x.themeMode, setThemeMode: x.setThemeMode,
    settings: x.settings, setSetting: x.setSetting, resetSettings: x.resetSettings, serverSeverity: x.serverSeverity,
    bossName: x.bossName, setBossName: x.setBossName, mode: x.mode, team: x.team, setTeam: x.setTeam,
    chime: x.chime, setChime: x.setChime,
  })));
  const [role, setRole] = useState('');
  const ref = useRef(null);
  useEffect(() => { if (s.open) ref.current?.querySelector('button, input')?.focus(); }, [s.open]);
  if (!s.open) return null;
  const fromProject = Object.keys(s.serverSeverity || {}).length > 0;
  const add = (e) => {
    e.preventDefault();
    const id = role.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
    if (id) s.setTeam([...s.team, { id }]);
    setRole('');
  };
  return (
    <div className="pop" id="settings-pop" role="dialog" aria-label={tr('Settings')} ref={ref}>
      <div className="pop-head">
        <b>{tr('Settings')}</b>
        <IconButton icon="x" label={tr('Close settings')} onClick={() => s.setOpen(false)} />
      </div>
      <div className="pop-body">
        <section>
          <h3>{tr('Office')}</h3>
          <Field label={tr('Light')}>
            <Seg label={tr('Day or night')} value={s.themeMode} onChange={s.setThemeMode} options={[['day', tr('Day'), 'sun'], ['night', tr('Night'), 'moon']]} />
          </Field>
          <Field label={tr('Your name')} hint={tr('boss mode')}>
            <input className="text-in" value={s.bossName} onChange={(e) => s.setBossName(e.target.value)} placeholder={tr('Your name')} maxLength={18} />
          </Field>
          {s.mode === 'sim' && (
            <Field label={tr('Add a teammate')} hint={tr('demo only')}>
              <form onSubmit={add}><input className="text-in" value={role} onChange={(e) => setRole(e.target.value)} placeholder={tr('e.g. flutter, then Enter')} maxLength={20} /></form>
            </Field>
          )}
          <DesktopAlerts />
          <Field label={tr('Chime')} hint={tr('when someone waits for you')}>
            <button type="button" role="switch" aria-checked={s.chime} className={`switch ${s.chime ? 'on' : ''}`} onClick={() => s.setChime(!s.chime)}>
              <i />{s.chime ? tr('On') : tr('Off')}
            </button>
          </Field>
          <p className="field-note">{tr('Day/Night and the chime apply to every office on this computer.')}</p>
        </section>
        <Recordings />
        <section>
          <h3>{tr('Errors')}</h3>
          <Field label={tr('Panic threshold')} hint={tr('red light, siren, lounge')}>
            <Seg small label={tr('Panic threshold')} value={s.settings.panicAt} options={PANIC_OPTS} onChange={(v) => s.setSetting('panicAt', v)} />
          </Field>
          <Field label={tr('Color mode')}>
            <Seg small label={tr('Color mode')} value={s.settings.colorMode} options={COLOR_OPTS} onChange={(v) => s.setSetting('colorMode', v)} />
          </Field>
          <Field label={tr('Sound')} hint={tr('alarm from this level')}>
            <Seg small label={tr('Sound')} value={s.settings.sound} options={SOUND_OPTS} onChange={(v) => s.setSetting('sound', v)} />
          </Field>
          <ul className="legend-list">
            {LEVELS.map((k) => <li key={k}><i className={`sev-${k}`} /><b>{SEV[k].label}</b><span>{LEGEND[k]}</span></li>)}
          </ul>
          <div className="errs-foot">
            <span>{fromProject ? tr('Defaults: .agent-office.json') : tr('Saved in this browser')}</span>
            <button type="button" className="chip-btn" onClick={s.resetSettings}>{tr('Reset to defaults')}</button>
          </div>
        </section>
      </div>
    </div>
  );
}

// ---------- recordings ----------

// Save everything this page has seen, or open a recording file to play it back
function Recordings() {
  const { project, team, live, openRecording } = useOffice(useShallow((s) => ({ project: s.project, team: s.team, live: s.mode === 'live' && !s.replayInfo, openRecording: s.openRecording })));
  const [msg, setMsg] = useState('');
  const fileRef = useRef(null);
  const saveAll = () => {
    const seen = seenEvents();
    if (!seen.length) { setMsg(tr('Nothing to save yet: no live events in this page.')); return; }
    download(buildRecording(seen, { project, team }));
    setMsg(tr('Saved {n} events.', { n: seen.length }));
  };
  const open = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const rec = parseRecording(await f.text());
    if (!rec) { setMsg(tr('That file is not an Agent Office recording.')); return; }
    setMsg('');
    openRecording(rec);
  };
  return (
    <section>
      <h3>{tr('Recordings')}</h3>
      <div className="rec-row">
        <button type="button" className="chip-btn" onClick={saveAll} disabled={!live}><Icon name="download" size={13} />{tr('Save the session so far')}</button>
        <button type="button" className="chip-btn" onClick={() => fileRef.current?.click()}><Icon name="upload" size={13} />{tr('Open a recording…')}</button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={open} />
      </div>
      {msg && <p className="field-note" role="status">{msg}</p>}
      <p className="field-note">{tr('A recording holds your prompts, commands, file paths and your team’s names and looks. Share it only with people who may see them.')}</p>
    </section>
  );
}

// Record from now until you stop: then the file downloads
function RecordButton() {
  const { recording, setRecording, project, team, live } = useOffice(useShallow((s) => ({
    recording: s.recording, setRecording: s.setRecording, project: s.project, team: s.team, live: s.mode === 'live' && !s.replayInfo,
  })));
  if (!live && !recording) return null;
  const toggle = () => {
    if (!recording) { setRecording({ since: Date.now() }); return; }
    const rec = buildRecording(seenEvents(), { since: recording.since, project, team });
    setRecording(null);
    if (rec.events.length > (team?.length ? 1 : 0)) download(rec);
  };
  return (
    <IconButton icon={recording ? 'stop' : 'record'} pressed={!!recording} className={recording ? 'rec-on' : ''} onClick={toggle}
      label={recording ? tr('Stop recording and save the file') : tr('Record from now (saves a file you can replay)')} />
  );
}

// ---------- team ----------

function AgentStats({ a }) {
  const marks = useOffice((s) => s.marks);
  const t = useNow(30_000);
  const st = useMemo(() => statsFor(marks, a, { t }), [marks, a, t]);
  if (!st.tools && !st.done && !st.errors && !st.files) return null;
  return (
    <div className="detail-block">
      <h4>{tr('Today')}</h4>
      <div className="stats">
        <div><b>{duration(st.activeMs)}</b><span>{tr('working')}</span></div>
        <div><b>{st.tools}</b><span>{tr('tool calls')}</span></div>
        <div><b>{st.files}</b><span>{tr('files changed')}</span></div>
        <div><b>{st.done}</b><span>{tr('tasks done')}</span></div>
        <div className={st.errors ? 'bad' : ''}><b>{st.errors}</b><span>{tr('errors')}</span></div>
      </div>
    </div>
  );
}

function AgentDetail({ a }) {
  const { follow, focusAgent, stopFollow, select, clearErrors, quiet } = useOffice(useShallow((s) => ({
    follow: s.follow, focusAgent: s.focusAgent, stopFollow: s.stopFollow, select: s.select, clearErrors: s.clearErrors,
    quiet: quietMinutes(s.agents[a.id], s.agents, Date.now(), s.mode),
  })));
  const following = follow === a.id;
  const tools = Object.entries(a.tools ?? {}).sort((x, y) => y[1] - x[1]).slice(0, 8);
  const bad = a.state === 'panic' || a.down;
  return (
    <section className="detail" aria-label={tr('{name} details', { name: a.name })} style={{ '--agent': a.color }}>
      <div className="detail-head">
        <span className="avatar" style={{ background: a.color }} />
        <div className="detail-title">
          <b>{a.name}</b>
          <span>{a.title || a.kind}{a.source ? ` · ${a.source === 'codex' ? 'Codex' : 'Claude'}` : ''}</span>
        </div>
        <IconButton icon="target" label={tr('Show in the office')} onClick={() => focusAgent(a.id)} />
        <IconButton icon="follow" label={following ? tr('Stop following') : tr('Follow with the camera (F)')} pressed={following}
          className={following ? 'on' : ''} onClick={() => (following ? stopFollow() : focusAgent(a.id, { follow: true }))} />
        <IconButton icon="x" label={tr('Close details')} onClick={() => select(a.id)} />
      </div>

      {a.needs && (
        <div className={`detail-needs ${a.needs.kind}`}>
          <Icon name="hand" size={16} />
          <div><b>{a.needs.kind === 'input' ? tr('Waiting for your next message') : NEEDS_LABEL[a.needs.kind]}</b>
            {a.needs.text && <p>{a.needs.text}</p>}</div>
        </div>
      )}
      {quiet > 0 && !bad && (
        <div className="detail-quiet">
          <Icon name="clock" size={16} />
          <p>{tr('No activity for {n} min. A long command may still be running, or the session may have stopped.', { n: quiet })}</p>
        </div>
      )}
      {bad && (
        <div className="detail-bad">
          <Icon name="alert" size={16} />
          <p>{a.down ? `${a.down.service} ${a.down.reason}` : a.alarm?.text}</p>
        </div>
      )}

      <dl className="detail-facts">
        <dt>{tr('Status')}</dt><dd>{a.down ? STATE_LABEL('down') : STATE_LABEL(a.state)}</dd>
        <dt>{tr('Task')}</dt><dd>{a.task || '—'}</dd>
        {a.errors > 0 && (<><dt>{tr('Errors')}</dt><dd>{a.errors} <button type="button" className="chip-btn" onClick={() => clearErrors(a.id)}>{tr('Clear')}</button></dd></>)}
      </dl>

      <AgentStats a={a} />
      {tools.length > 0 && (
        <div className="detail-block">
          <h4>{tr('Tool calls')}</h4>
          <div className="chips">{tools.map(([t, n]) => <span key={t} className="chip">{t}<b>{n}</b></span>)}</div>
        </div>
      )}
      {a.files?.length > 0 && (
        <div className="detail-block">
          <h4>{tr('Files touched')}</h4>
          <ul className="files">
            {a.files.slice(0, 8).map((f) => (
              <li key={f.path} title={f.path}><Icon name="file" size={13} /><span>{f.name}</span><em>{f.tool}</em><time>{f.time}</time></li>
            ))}
          </ul>
        </div>
      )}
      <div className="detail-block">
        <h4>{tr('Recent activity')}</h4>
        {a.log.length ? (
          <ul className="mini-log">
            {a.log.slice(0, 10).map((l, i) => {
              const vis = l.severity !== 'info' ? l.severity : null;
              return <li key={l.key ?? i} className={vis ? `sev-${vis}` : ''}><time>{l.time}</time><span>{l.text}{l.count > 1 && <i className="rep">×{l.count}</i>}</span></li>;
            })}
          </ul>
        ) : <p className="empty">{tr('Nothing yet')}</p>}
      </div>
    </section>
  );
}

function TeamTab() {
  const { agents, selected, settings, inspect, select, clearErrors } = useOffice(useShallow((s) => ({
    agents: s.agents, selected: s.selected, settings: s.settings, inspect: s.inspect, select: s.select, clearErrors: s.clearErrors,
  })));
  const list = Object.values(agents);
  const sel = selected && agents[selected];
  return (
    <>
      {sel && <AgentDetail a={sel} />}
      <div className="agents">
        {list.map((a) => {
          const isBad = a.state === 'panic' || a.down;
          const vis = rowSev(a, settings);
          const asking = a.needs && a.needs.kind !== 'input';
          return (
            // the whole row selects (the name button's hit area covers it); the error count is its own button
            <div key={a.id} className={`agent-row ${selected === a.id ? 'sel' : ''} ${isBad ? 'bad' : ''} ${vis ? `sev-${vis}` : ''} ${asking ? 'asking' : ''}`}>
              <span className="dot" style={{ background: a.color }} />
              <span className="nm">
                <button type="button" className="agent-select" aria-pressed={selected === a.id}
                  onClick={() => (selected === a.id ? select(a.id) : inspect(a.id))}>{a.name}</button>
                {a.errors > 0 && (
                  <button type="button" className="err-count" onClick={() => clearErrors(a.id)}
                    title={tr('Error count (click to clear)')} aria-label={tr('Clear {n} errors for {name}', { n: a.errors, name: a.name })}>{a.errors}</button>
                )}
              </span>
              <span className={`st st-${a.down ? 'down' : asking ? 'needs' : a.state} ${vis ? `sev-${vis}` : ''}`}>
                {a.down ? STATE_LABEL('down') : a.state === 'panic' ? (SEV[vis ?? 'major'].label + '!') : vis ? SEV[vis].label.toLowerCase()
                  : asking ? <><Icon name="hand" size={11} />{NEEDS_LABEL[a.needs.kind]}</> : STATE_LABEL(a.state)}
              </span>
              <span className="task">
                {a.down ? `${a.down.service} ${a.down.reason}` : a.state === 'panic' ? a.alarm?.text : asking ? (a.needs.text || a.task || '—') : a.task || '—'}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}

// ---------- events ----------

const LEVEL_OPTS = [['info', tr('All')], ['minor', tr('Minor+')], ['moderate', tr('Moderate+')], ['major', tr('Major+')]];

function EventsTab() {
  const { feed, agents, settings, setSetting, query, setQuery, agent, setAgent, paused, setPaused, inspect } = useOffice(useShallow((s) => ({
    feed: s.feed, agents: s.agents, settings: s.settings, setSetting: s.setSetting, query: s.feedQuery, setQuery: s.setFeedQuery,
    agent: s.feedAgent, setAgent: s.setFeedAgent, paused: s.feedPaused, setPaused: s.setFeedPaused, inspect: s.inspect,
  })));
  const [frozen, setFrozen] = useState(null);
  useEffect(() => { setFrozen(paused ? useOffice.getState().feed : null); }, [paused]);
  const source = frozen ?? feed;
  const rows = useMemo(() => filterFeed(source, { query, agent, feedMin: settings.feedMin }), [source, query, agent, settings.feedMin]);
  const fresh = frozen ? newSince(feed, frozen) : 0;
  const filtered = query || agent || settings.feedMin !== 'info';
  // a moment picked on the timeline: scroll to the closest event and flash it
  const jump = useOffice((s) => s.feedJump);
  const listRef = useRef(null);
  const [flash, setFlash] = useState(-1);
  const [jumpNote, setJumpNote] = useState('');
  useEffect(() => {
    if (!jump) return;
    useOffice.setState({ feedJump: null }); // handled: reopening the tab must not jump again
    const i = nearestEntry(rows, jump.ts);
    if (i < 0) { setJumpNote(tr('No events kept from that moment')); return; }
    const far = Math.abs(rows[i].ts - jump.ts) > 10 * 60_000;
    setJumpNote(far ? tr('Closest event kept: {time}', { time: rows[i].time }) : '');
    setFlash(i);
    requestAnimationFrame(() => listRef.current?.children[i]?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  }, [jump?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (flash < 0) return;
    const t = setTimeout(() => setFlash(-1), 1800);
    return () => clearTimeout(t);
  }, [flash]);
  return (
    <>
      <Timeline />
      {jumpNote && <p className="field-note" role="status">{jumpNote}</p>}
      <div className="feed-tools">
        <label className="search">
          <Icon name="search" size={14} />
          <input id="feed-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('Search events  ( / )')} aria-label={tr('Search events')} />
        </label>
        <select className="mini-select" value={agent} onChange={(e) => setAgent(e.target.value)} aria-label={tr('Filter by agent')}>
          <option value="">{tr('Everyone')}</option>
          {Object.values(agents).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <IconButton icon={paused ? 'play' : 'pause'} label={paused ? tr('Resume the feed') : tr('Pause the feed')} pressed={paused}
          className={paused ? 'on' : ''} onClick={() => setPaused(!paused)} />
      </div>
      <Seg small label={tr('Lowest level shown')} value={settings.feedMin} options={LEVEL_OPTS} onChange={(v) => setSetting('feedMin', v)} />
      {paused && (
        <button type="button" className="paused-bar" onClick={() => setPaused(false)}>
          <Icon name="pause" size={13} />{tr('Paused')}{fresh > 0 ? ` · ${tr('{n} new', { n: fresh })}` : ''} — {tr('resume')}
        </button>
      )}
      <ul className="feed" ref={listRef} aria-live={paused ? 'off' : 'polite'} aria-relevant="additions">
        {!rows.length && (
          <li className="empty">{filtered ? tr('No events match these filters') : tr('Nothing yet')}</li>
        )}
        {rows.map((l, i) => {
          const vis = visibleSev(l.severity, settings);
          return (
            <li key={l.key ? `${l.key}` : `${l.ts ?? l.time}-${i}`} className={`${vis ? `sev-${vis}` : ''} ${flash === i ? 'flash' : ''}`}>
              <time>{l.time}</time>
              <button type="button" className="who" style={{ color: l.color }} onClick={() => l.agent && inspect(l.agent)}
                title={tr('Show {name}', { name: l.who })}>{l.who}</button>
              <span>
                {vis && <i className="sev-tag">{SEV[vis].label}</i>}
                {l.source && <i className="src">{l.source}</i>}{l.text}
                {l.count > 1 && <i className="rep">×{l.count}</i>}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

// ---------- services ----------

function ServicesTab() {
  const services = useOffice((s) => s.services);
  const agents = useOffice((s) => s.agents);
  const settings = useOffice((s) => s.settings);
  const inspect = useOffice((s) => s.inspect);
  const list = Object.values(services).filter((s) => s.state !== 'removed')
    .sort((a, b) => (rank(b.severity) - rank(a.severity)) || String(a.name ?? '').localeCompare(String(b.name ?? '')));
  if (!list.length) return <p className="empty pad">{tr('No services yet. Docker containers, watched commands and log files show up here.')}</p>;
  return (
    <ul className="services">
      {list.map((sv) => {
        const vis = visibleSev(sv.severity, settings);
        const owner = agents[sv.agent];
        return (
          <li key={sv.id} className={`sv sv-${sv.state} ${vis ? `sev-${vis}` : ''}`} title={sv.detail}>
            <span className="sv-dot" />
            <Icon name={KIND_ICON[sv.kind] ?? 'service'} size={15} className="sv-icon" />
            <span className="sv-name">{sv.name}</span>
            {owner
              ? <button type="button" className="sv-agent" style={{ color: owner.color }} onClick={() => inspect(sv.agent)}>{owner.name}</button>
              : <span className="sv-agent">{sv.agent}</span>}
            <span className="sv-state">{SERVICE_LABEL(sv.state)}{sv.restarts > 1 ? ` ×${sv.restarts}` : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

// ---------- the panel ----------

const TABS = [['team', tr('Team'), 'users'], ['events', tr('Events'), 'list'], ['services', tr('Services'), 'service']];

function Tabs() {
  const { tab, setTab, nAgents, nServices, svcBad } = useOffice(useShallow((s) => {
    const svcs = Object.values(s.services).filter((x) => x.state !== 'removed');
    return { tab: s.tab, setTab: s.setTab, nAgents: Object.keys(s.agents).length, nServices: svcs.length, svcBad: svcs.some((x) => x.state === 'down' || x.state === 'unhealthy' || x.state === 'restarting') };
  }));
  const count = { team: nAgents, services: nServices };
  const onKey = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = TABS.findIndex(([k]) => k === tab);
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0];
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label={tr('Panel sections')} onKeyDown={onKey}>
      {TABS.map(([k, label, icon]) => (
        <button key={k} id={`tab-${k}`} type="button" role="tab" aria-selected={tab === k} aria-controls="tab-body" tabIndex={tab === k ? 0 : -1}
          className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
          <Icon name={icon} size={14} />{label}
          {count[k] ? <span className={`tab-n ${k === 'services' && svcBad ? 'bad' : ''}`}>{count[k]}</span> : null}
        </button>
      ))}
    </div>
  );
}

export default function Panel() {
  const { project, nWorking, nTotal, muted, toggleMute, settingsOpen, setSettingsOpen, helpOpen, setHelpOpen, setPanelOpen, tab, replay, boss, setBoss, setOverviewOpen } = useOffice(useShallow((s) => {
    const list = Object.values(s.agents);
    return {
      project: s.project, nWorking: list.filter((a) => a.state === 'working').length, nTotal: list.length,
      muted: s.muted, toggleMute: s.toggleMute, settingsOpen: s.settingsOpen, setSettingsOpen: s.setSettingsOpen,
      helpOpen: s.helpOpen, setHelpOpen: s.setHelpOpen, setPanelOpen: s.setPanelOpen, tab: s.tab, replay: !!s.replayInfo, boss: s.boss, setBoss: s.setBoss,
      setOverviewOpen: s.setOverviewOpen,
    };
  }));

  return (
    <aside className="panel" aria-label={tr('Office panel')}>
      <header className="p-head">
        <div className="p-title">
          <h1><img src={logoUrl} className="p-logo" alt="" width="22" height="22" />{tr('Agent Office')}</h1>
          <div className="project-row">
            {project && <span className="project-name" title={tr('Project')}>{project}</span>}
            {!replay && <OfficeSwitcher />}
          </div>
        </div>
        <div className="p-tools">
          {!replay && <IconButton icon="grid" label={tr('All offices on this computer (A)')} onClick={() => setOverviewOpen(true)} />}
          <RecordButton />
          <IconButton icon={muted ? 'bellOff' : 'bell'} label={muted ? tr('Unmute alarms (M)') : tr('Mute alarms (M)')} pressed={muted} onClick={toggleMute} />
          <IconButton icon="gear" label={tr('Settings')} expanded={settingsOpen} controls="settings-pop" className={settingsOpen ? 'on' : ''} onClick={() => setSettingsOpen(!settingsOpen)} />
          <IconButton icon="help" label={tr('Keyboard shortcuts (?)')} expanded={helpOpen} className={helpOpen ? 'on' : ''} onClick={() => setHelpOpen(!helpOpen)} />
          <IconButton icon="panelClose" label={tr('Hide the panel (H)')} onClick={() => setPanelOpen(false)} />
        </div>
      </header>
      <SettingsPopover />

      <StatusRow />
      <ReplayCard />
      <div className="summary">
        <span className="summary-n">{tr('{n} working · {m} total', { n: nWorking, m: nTotal })}</span>
        <Counts />
      </div>
      <NeedsStrip />

      <Tabs />
      <div className="tab-body scroll" id="tab-body" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'team' && <TeamTab />}
        {tab === 'events' && <EventsTab />}
        {tab === 'services' && <ServicesTab />}
      </div>

      <footer className="p-foot">
        <button type="button" className={`foot-btn ${boss ? 'on' : ''}`} onClick={() => setBoss(!boss)} aria-pressed={boss}>
          <Icon name="briefcase" size={14} />{boss ? tr('Leave boss mode') : tr('Boss mode')}<kbd>B</kbd>
        </button>
        <PremiumLink />
      </footer>
    </aside>
  );
}

// ---------- over the scene ----------

// Shown when the panel is hidden
export function PanelTab() {
  const open = useOffice((s) => s.panelOpen);
  const setOpen = useOffice((s) => s.setPanelOpen);
  const waiting = useOffice((s) => Object.values(s.agents).filter((a) => a.needs && a.needs.kind !== 'input').length);
  const bad = useOffice((s) => Object.values(s.agents).some((a) => a.state === 'panic' || a.down));
  if (open) return null;
  return (
    <button type="button" className={`panel-tab ${waiting ? 'asking' : ''} ${bad ? 'bad' : ''}`} onClick={() => setOpen(true)} aria-label={tr('Show the panel (H)')} title={tr('Show the panel (H)')}>
      <Icon name="panelOpen" size={18} />
      {waiting > 0 && <span className="panel-tab-n"><Icon name="hand" size={12} />{waiting}</span>}
    </button>
  );
}

// Camera buttons over the scene: overview and stop-following
export function CameraBar() {
  const { follow, agents, focusOverview, stopFollow, boss, cinema } = useOffice(useShallow((s) => ({
    follow: s.follow, agents: s.agents, focusOverview: s.focusOverview, stopFollow: s.stopFollow, boss: s.boss, cinema: s.cinema,
  })));
  if (boss || cinema) return null;
  const who = follow && agents[follow];
  return (
    <div className="cam-bar">
      {who && (
        <button type="button" className="cam-btn on" onClick={stopFollow} title={tr('Stop following (Esc)')}>
          <Icon name="follow" size={14} />{tr('Following {name}', { name: who.name })}<Icon name="x" size={12} />
        </button>
      )}
      <button type="button" className="cam-btn" onClick={focusOverview} title={tr('Back to the overview (0)')} aria-label={tr('Back to the overview (0)')}>
        <Icon name="overview" size={15} />
      </button>
    </div>
  );
}

export function HelpOverlay() {
  const open = useOffice((s) => s.helpOpen);
  const close = () => useOffice.getState().setHelpOpen(false);
  const ref = useRef(null);
  useEffect(() => { if (open) ref.current?.focus(); }, [open]);
  if (!open) return null;
  return (
    <div className="help-wrap" onClick={close}>
      <div className="help" role="dialog" aria-modal="true" aria-label={tr('Keyboard shortcuts')} onClick={(e) => e.stopPropagation()} ref={ref} tabIndex={-1}>
        <div className="pop-head">
          <b>{tr('Keyboard shortcuts')}</b>
          <IconButton icon="x" label={tr('Close')} onClick={close} />
        </div>
        <dl>
          {SHORTCUTS.map(([k, what]) => (<div key={k}><dt><kbd>{k}</kbd></dt><dd>{tr(what)}</dd></div>))}
        </dl>
        <p className="help-foot">{tr('Drag to orbit · scroll to zoom · right-drag to pan · click someone to follow their work')}</p>
      </div>
    </div>
  );
}

// Red alert banner over the scene
export function AlertBanner() {
  const agents = useOffice((s) => s.agents);
  const inspect = useOffice((s) => s.inspect);
  const settings = useOffice((s) => s.settings);
  const issues = Object.values(agents)
    .filter((a) => a.state === 'panic' || a.down)
    .map((a) => ({ a, sev: maxSev(maxSev(a.sev ?? 'info', a.down?.severity ?? 'info'), a.alarm?.severity ?? 'major') }))
    .sort((x, y) => rank(y.sev) - rank(x.sev));
  // the live region stays mounted (empty when all is well) so screen readers announce new alerts
  return (
    <div className="alerts" role="alert" aria-live="assertive">
      {issues.map(({ a, sev }) => (
        <button key={a.id} className={`alert ${a.down ? 'down' : 'panic'} sev-${visibleSev(sev, settings) ?? 'major'}`} onClick={() => inspect(a.id)}>
          <span className="alert-dot" />
          <b>{a.name}</b>
          <em className="alert-sev">{SEV[sev]?.label}</em>
          <span>{a.down ? tr('{service} {reason} — in the lounge', { service: a.down.service, reason: a.down.reason }) : a.alarm?.text}</span>
        </button>
      ))}
    </div>
  );
}
