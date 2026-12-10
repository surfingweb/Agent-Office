import { lazy, Suspense, useEffect, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, SoftShadows } from '@react-three/drei';
import { useShallow } from 'zustand/react/shallow';
import Office from './Office.jsx';
import Agent, { AlarmLights } from './Agent.jsx';
import { useOffice } from './store.js';
import { SEV, SEV_LOWER, LEVELS, rank, visibleSev, atLeast, maxSev } from './severity.js';
import { tr, STATE_LABEL, SERVICE_LABEL } from './i18n.js';
import { startSim, stopSim } from './sim.js';
import { startLive, stopLive, resolveServer, hadSnapshot } from './live.js';
import { runDemo, stopDemo, demoRunning } from './demo.js';
import { fetchOffices } from './offices.js';
import { BossController, BossHud } from './Boss.jsx';
import { replayUrl, startReplay, stopReplay } from './replay.js';
import { SkyBackdrop, StudioLight, CinemaCamera } from './Look.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';

// post-processing lives in its own chunk
const Effects = lazy(() => import('./Effects.jsx'));

const CONN = {
  off: [tr('Not connected'), '#8f9bb3'],
  connecting: [tr('Connecting…'), '#e0a03a'],
  on: [tr('Server connected'), '#4cc38a'],
  replay: [tr('Replaying a recording'), '#7c9cff'],
  reconnecting: [tr('Reconnecting…'), '#e0a03a'],
  error: [tr('Server not found — run /agent-office:office or /agent-office:doctor in Claude'), '#ff5a5f'],
};
const KIND_ICON = { docker: '🐳', terminal: '⌨', file: '📄' };

function SunRow() {
  const themeMode = useOffice((s) => s.themeMode);
  const setThemeMode = useOffice((s) => s.setThemeMode);
  return (
    <div className="sun">
      <div className="seg" role="group" aria-label={tr('Day or night')}>
        {[['day', `☀ ${tr('Day')}`], ['night', `🌙 ${tr('Night')}`]].map(([k, l]) => (
          <button key={k} className={themeMode === k ? 'on' : ''} aria-pressed={themeMode === k} onClick={() => setThemeMode(k)}>{l}</button>
        ))}
      </div>
    </div>
  );
}

function BossRow() {
  const { boss, setBoss, bossName, setBossName, mode, setTeam, team } = useOffice(useShallow((s) => ({
    boss: s.boss, setBoss: s.setBoss, bossName: s.bossName, setBossName: s.setBossName, mode: s.mode, setTeam: s.setTeam, team: s.team,
  })));
  const [role, setRole] = useState('');
  const add = (e) => {
    e.preventDefault();
    const id = role.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
    if (id) setTeam([...team, { id }]);
    setRole('');
  };
  return (
    <div className="boss-row">
      <button className={`boss-btn ${boss ? 'on' : ''}`} onClick={() => setBoss(!boss)}>
        👔 {boss ? tr('Leave boss mode') : tr('Boss mode')} <kbd>B</kbd>
      </button>
      <div className="boss-name">
        <input value={bossName} onChange={(e) => setBossName(e.target.value)} placeholder={tr('Your name')} maxLength={18} title={tr('Boss name')} />
        {mode === 'sim' && (
          <form onSubmit={add} className="add-role">
            <input value={role} onChange={(e) => setRole(e.target.value)} placeholder={tr('+ teammate (flutter)')} maxLength={20} />
          </form>
        )}
      </div>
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
  if (!items.length) return <p className="sub sub-ok">{tr('No problems')}</p>;
  return (
    <p className="counts">
      {items.map((k) => (
        <span key={k} className={`count sev-${k}`}><i />{c[k]} {SEV_LOWER[k]}</span>
      ))}
    </p>
  );
}

const PANIC_OPTS = [['minor', tr('Minor')], ['moderate', tr('Moderate')], ['major', tr('Major')], ['critical', tr('Critical')]];
const SOUND_OPTS = [['off', tr('Off')], ['major', tr('Major')], ['critical', tr('Critical')]];
const COLOR_OPTS = [['status', tr('By status')], ['red', tr('Red only')]];
const FEED_OPTS = [['info', tr('All')], ['minor', tr('Minor+')], ['moderate', tr('Moderate+')], ['major', tr('Major+')]];

function Choice({ id, label, hint, value, options, onChange }) {
  return (
    <div className="choice" role="group" aria-labelledby={`${id}-l`}>
      <span id={`${id}-l`} className="choice-label">{label}{hint && <em>{hint}</em>}</span>
      <div className="seg seg-sm" style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
        {options.map(([v, l]) => (
          <button key={v} type="button" className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>
        ))}
      </div>
    </div>
  );
}

function ErrorSettings() {
  const { settings, setSetting, resetSettings, serverSeverity } = useOffice(useShallow((s) => ({
    settings: s.settings, setSetting: s.setSetting, resetSettings: s.resetSettings, serverSeverity: s.serverSeverity,
  })));
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('agent-office-errors-open') === '1'; } catch { return false; } });
  const toggle = () => { setOpen(!open); try { localStorage.setItem('agent-office-errors-open', open ? '0' : '1'); } catch {} };
  const fromProject = Object.keys(serverSeverity || {}).length > 0;
  return (
    <div className={`errs ${open ? 'open' : ''}`}>
      <button type="button" className="errs-head" onClick={toggle} aria-expanded={open}>
        <b>{tr('Errors')}</b>
        <span className="legend" aria-label={tr('Color key')}>
          {['minor', 'moderate', 'major', 'critical'].map((k) => <i key={k} className={`sev-${k}`} title={SEV[k].label} />)}
        </span>
        <span className="errs-sum">{tr('panic at: {x}', { x: SEV[settings.panicAt].label.toLowerCase() })}</span>
        <span className="chev">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="errs-body">
          <Choice id="panicAt" label={tr('Panic threshold')} hint={tr('red light, siren, lounge')} value={settings.panicAt} options={PANIC_OPTS} onChange={(v) => setSetting('panicAt', v)} />
          <Choice id="colorMode" label={tr('Color mode')} value={settings.colorMode} options={COLOR_OPTS} onChange={(v) => setSetting('colorMode', v)} />
          <Choice id="sound" label={tr('Sound')} hint={tr('alarm from this level')} value={settings.sound} options={SOUND_OPTS} onChange={(v) => setSetting('sound', v)} />
          <Choice id="feedMin" label={tr('Event feed')} hint={tr('hide below')} value={settings.feedMin} options={FEED_OPTS} onChange={(v) => setSetting('feedMin', v)} />
          <ul className="legend-list">
            {LEVELS.map((k) => (
              <li key={k}><i className={`sev-${k}`} /><b>{SEV[k].label}</b><span>{LEGEND[k]}</span></li>
            ))}
          </ul>
          <div className="errs-foot">
            <span>{fromProject ? tr('Defaults: .agent-office.json') : tr('Saved in this browser')}</span>
            <button type="button" className="link" onClick={resetSettings}>{tr('Reset to defaults')}</button>
          </div>
        </div>
      )}
    </div>
  );
}

const LEGEND = {
  info: tr('plain log, 2xx/3xx/404'),
  minor: tr('warning, retry, timeout, 4xx'),
  moderate: tr('ERROR line, failed tool, 5xx'),
  major: 'Traceback, …Error:, unhealthy, exit ≠ 0',
  critical: tr('FATAL, PANIC, OOM, DB auth, container crashed'),
};

function Services() {
  const services = useOffice((s) => s.services);
  const agents = useOffice((s) => s.agents);
  const settings = useOffice((s) => s.settings);
  const list = Object.values(services).filter((s) => s.state !== 'removed').sort((a, b) => (rank(b.severity) - rank(a.severity)) || String(a.name ?? '').localeCompare(String(b.name ?? '')));
  if (!list.length) return null;
  return (
    <div className="services">
      <h2>{tr('Services')}</h2>
      <ul>
        {list.map((sv) => (
          <li key={sv.id} className={`sv sv-${sv.state} ${visibleSev(sv.severity, settings) ? `sev-${visibleSev(sv.severity, settings)}` : ''}`} title={sv.detail}>
            <span className="sv-dot" />
            <span className="sv-icon">{KIND_ICON[sv.kind] ?? '•'}</span>
            <span className="sv-name">{sv.name}</span>
            <span className="sv-agent" style={{ color: agents[sv.agent]?.color }}>{agents[sv.agent]?.name ?? sv.agent}</span>
            <span className="sv-state">{SERVICE_LABEL(sv.state)}{sv.restarts > 1 ? ` ×${sv.restarts}` : ''}</span>
          </li>
        ))}
      </ul>
    </div>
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
    ? <a className="premium-link" href={`${base}/premium/`}>✦ {tr('Open the premium office')} ↗</a>
    : <p className="premium-hint">✦ {tr('Premium 3D office: run /agent-office:premium')}</p>;
}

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
  return <button className="link" onClick={run} disabled={busy} aria-busy={busy}>{busy ? tr('Test running…') : tr('Test events')}</button>;
}

function Panel() {
  const { mode, conn, agents, selected, feed, setMode, select, muted, toggleMute, clearErrors, replayInfo, settings, project } = useOffice(useShallow((s) => ({
    mode: s.mode, conn: s.conn, agents: s.agents, selected: s.selected, feed: s.feed, setMode: s.setMode, select: s.select,
    muted: s.muted, toggleMute: s.toggleMute, clearErrors: s.clearErrors, replayInfo: s.replayInfo, settings: s.settings, project: s.project,
  })));
  const isReplay = !!replayInfo;
  const list = Object.values(agents);
  const sel = selected && agents[selected];
  const [connText, connColor] = CONN[conn] ?? CONN.off;
  const working = list.filter((a) => a.state === 'working').length;

  return (
    <aside className="panel">
      <div className="brand">
        <div className="brand-row">
          <div>
            <h1>{tr('Agent Office')}</h1>
            {(project || !isReplay) && (
              <div className="project-row">
                {project && <span className="project-name" title={tr('Project')}>{project}</span>}
                {!isReplay && <OfficeSwitcher />}
              </div>
            )}
            <p className="sub">{tr('{n} working · {m} total', { n: working, m: list.length })}</p>
            <Counts />
          </div>
          <button className="icon-btn" onClick={toggleMute} title={muted ? tr('Unmute') : tr('Mute')}>{muted ? '🔕' : '🔔'}</button>
        </div>
        {isReplay && (
          <div className="replay-card">
            <b>▶ {replayInfo.title}</b>
            <span>{replayInfo.recordedAt} · {tr('real hook events')}</span>
            <div className="replay-bar"><i style={{ width: `${(100 * replayInfo.at) / Math.max(1, replayInfo.total)}%` }} /></div>
          </div>
        )}
        {!isReplay && (
        <div className="seg" role="group" aria-label={tr('Mode')}>
          <button className={mode === 'sim' ? 'on' : ''} aria-pressed={mode === 'sim'} onClick={() => setMode('sim')}>{tr('Simulation')}</button>
          <button className={mode === 'live' ? 'on' : ''} aria-pressed={mode === 'live'} onClick={() => setMode('live')}>Live</button>
        </div>
        )}
        {mode === 'live' && !isReplay && (
          <div className="conn">
            <span className="dot" style={{ background: connColor }} />
            {connText}
            <DemoButton />
          </div>
        )}
        <PremiumLink />
        <BossRow />
        <ErrorSettings />
        <SunRow />
      </div>

      <div className="scroll">
        <div className="agents">
          {list.map((a) => {
            const isBad = a.state === 'panic' || a.down;
            const vis = visibleSev(isBad ? maxSev(maxSev(a.sev ?? 'info', a.down?.severity ?? 'info'), a.alarm?.severity ?? 'major') : a.sev, settings);
            return (
              // the whole row selects (the name button's hit area covers it); the error count is its own button
              <div key={a.id} className={`agent-row ${selected === a.id ? 'sel' : ''} ${isBad ? 'bad' : ''} ${vis ? `sev-${vis}` : ''}`}>
                <span className="dot" style={{ background: a.color }} />
                <span className="nm">
                  <button type="button" className="agent-select" aria-pressed={selected === a.id} onClick={() => select(a.id)}>{a.name}</button>
                  {a.errors > 0 && (
                    <button type="button" className="err-count" onClick={() => clearErrors(a.id)}
                      title={tr('Error count (click to clear)')} aria-label={tr('Clear {n} errors for {name}', { n: a.errors, name: a.name })}>{a.errors}</button>
                  )}
                </span>
                <span className={`st st-${a.down ? 'down' : a.state} ${vis ? `sev-${vis}` : ''}`}>{a.down ? STATE_LABEL('down') : a.state === 'panic' ? (SEV[vis ?? 'major'].label + '!') : vis ? SEV[vis].label.toLowerCase() : STATE_LABEL(a.state)}</span>
                <span className="task">
                  {a.down ? `💥 ${a.down.service} ${a.down.reason}` : a.state === 'panic' ? `🔥 ${a.alarm?.text}` : a.task || '—'}
                </span>
              </div>
            );
          })}
        </div>

        <Services />

        <div className="log">
          <h2>{sel ? tr('{name} — recent activity', { name: sel.name }) : tr('Events')}</h2>
          <ul>
            {(() => {
              const rows = (sel ? sel.log.map((l) => ({ ...l, who: sel.name, color: sel.color })) : feed)
                .filter((l) => atLeast(l.severity ?? 'info', settings.feedMin));
              if (!rows.length) return <li className="empty">{settings.feedMin === 'info' ? tr('Nothing yet') : tr('No {level} or higher events', { level: SEV[settings.feedMin].label.toLowerCase() })}</li>;
              return rows.map((l, i) => {
                const vis = visibleSev(l.severity, settings);
                return (
                  <li key={l.key ? `${l.key}` : i} className={vis ? `sev-${vis}` : ''}>
                    <time>{l.time}</time>
                    <b style={{ color: l.color }}>{l.who}</b>
                    <span>
                      {vis && <i className="sev-tag">{SEV[vis].label}</i>}
                      {l.source && <i className="src">{l.source}</i>}{l.text}
                      {l.count > 1 && <i className="rep">×{l.count}</i>}
                    </span>
                  </li>
                );
              });
            })()}
          </ul>
        </div>
      </div>
    </aside>
  );
}

// Red alert banner over the scene
function AlertBanner() {
  const agents = useOffice((s) => s.agents);
  const select = useOffice((s) => s.select);
  const settings = useOffice((s) => s.settings);
  const issues = Object.values(agents)
    .filter((a) => a.state === 'panic' || a.down)
    .map((a) => ({ a, sev: maxSev(maxSev(a.sev ?? 'info', a.down?.severity ?? 'info'), a.alarm?.severity ?? 'major') }))
    .sort((x, y) => rank(y.sev) - rank(x.sev));
  // the live region stays mounted (empty when all is well) so screen readers announce new alerts
  return (
    <div className="alerts" role="alert" aria-live="assertive">
      {issues.map(({ a, sev }) => (
        <button key={a.id} className={`alert ${a.down ? 'down' : 'panic'} sev-${visibleSev(sev, settings) ?? 'major'}`} onClick={() => select(a.id)}>
          <span className="alert-dot" />
          <b>{a.name}</b>
          <em className="alert-sev">{SEV[sev]?.label}</em>
          <span>{a.down ? tr('{service} {reason} — in the lounge', { service: a.down.service, reason: a.down.reason }) : a.alarm?.text}</span>
        </button>
      ))}
    </div>
  );
}

function Lights() {
  const sky = useOffice((s) => s.sky);
  const W = useOffice((s) => s.layout.W);
  const half = W / 2 + 4;
  const [dx, dy, dz] = sky.sunDir;
  return (
    <>
      <SoftShadows size={14} samples={12} focus={0.6} />
      <fog attach="fog" args={[sky.horizon, 45 + W, 90 + W * 2]} />
      <ambientLight intensity={sky.ambient * 0.6} color={sky.ambientColor} />
      <hemisphereLight args={[sky.hemiTop, sky.hemiBottom, sky.hemiI]} />
      <directionalLight
        position={[dx * (half + 10), dy * (half + 10), dz * (half + 10)]}
        intensity={sky.sunI}
        color={sky.sunColor}
        castShadow
        shadow-mapSize={[4096, 4096]}
        shadow-bias={-0.0003}
        shadow-normalBias={0.02}
        shadow-camera-left={-half}
        shadow-camera-right={half}
        shadow-camera-top={half}
        shadow-camera-bottom={-half}
        shadow-camera-far={half * 4}
      />
      {/* moonlight */}
      <directionalLight position={[-12, 24, -10]} intensity={sky.moonI} color="#9fb6ff" />
    </>
  );
}

export default function App() {
  const mode = useOffice((s) => s.mode);
  const ids = useOffice((s) => Object.keys(s.agents).join(','));
  const sky = useOffice((s) => s.sky);

  useEffect(() => {
    if (replayUrl()) return;
    // team: project settings or .claude/agents (when the server is running)
    resolveServer().then((base) => fetch(`${base}/team`, { signal: AbortSignal.timeout(1500) }))
      .then((r) => r.json())
      .then((j) => {
        // replace only before live data arrived; afterwards merge, so nobody already there is reset
        if (Array.isArray(j.team) && j.team.length) useOffice.getState().setTeam(j.team, hadSnapshot() ? {} : { replace: true });
        if (j.project) useOffice.setState({ project: j.project });
        if (j.severity) useOffice.getState().setServerSeverity(j.severity); // .agent-office.json defaults
      })
      .catch(() => {});
  }, []);
  const replay = replayUrl();
  useEffect(() => {
    if (!replay) return;
    startReplay(replay);
    return () => stopReplay();
  }, [replay]);
  useEffect(() => {
    if (replay) return;
    if (mode === 'sim') { stopLive(); startSim(); }
    else { stopSim(); startLive(); }
    return () => { stopDemo(); stopSim(); stopLive(); };
  }, [mode, replay]);

  return (
    <div className={`app ${sky.lamps > 0.5 ? 'night' : 'day'}`}>
      <div className="stage" style={{ background: `linear-gradient(180deg, ${sky.top} 0%, ${sky.horizon} 70%)` }}>
        <ErrorBoundary name="3D view" className="crash-stage">
        <Canvas
          shadows
          dpr={[1, 2]}
          gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}
          camera={{ position: [9, 21, 25], fov: 34, near: 0.5, far: 400 }}
          onPointerMissed={() => { const s = useOffice.getState(); if (s.selected) s.select(s.selected); }}
        >
          <SkyBackdrop />
          <StudioLight />
          <Lights />
          <Office />
          {ids.split(',').map((id) => <Agent key={id} id={id} />)}
          <AlarmLights />
          <OrbitControls makeDefault target={[0, 0, 0.5]} maxPolarAngle={1.2} minDistance={8} maxDistance={45} enableDamping dampingFactor={0.08} />
          <BossController />
          <CinemaCamera />
          <Suspense fallback={null}><Effects /></Suspense>
        </Canvas>
        <AlertBanner />
        <BossHud />
        </ErrorBoundary>
      </div>
      <ErrorBoundary name="panel" className="crash-panel"><Panel /></ErrorBoundary>
    </div>
  );
}
