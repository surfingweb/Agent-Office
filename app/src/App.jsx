import { lazy, Suspense, useEffect } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, SoftShadows } from '@react-three/drei';
import Office from './Office.jsx';
import Agent, { AlarmLights } from './Agent.jsx';
import { useOffice } from './store.js';
import { startSim, stopSim } from './sim.js';
import { startLive, stopLive, resolveServer, hadSnapshot, startPresence, stopPresence, watchSharedPrefs } from './live.js';
import { stopDemo } from './demo.js';
import { BossController, BossHud } from './Boss.jsx';
import { replayUrl, startReplay, stopReplay, playRecording } from './replay.js';
import { SkyBackdrop, StudioLight, CinemaCamera } from './Look.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import { CameraDirector } from './Camera.jsx';
import Panel, { PanelTab, CameraBar, HelpOverlay, AlertBanner } from './ui/Panel.jsx';
import Overview from './ui/Overview.jsx';
import { watchAttention } from './attention.js';

// post-processing lives in its own chunk
const Effects = lazy(() => import('./Effects.jsx'));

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
  const panelOpen = useOffice((s) => s.panelOpen);

  useEffect(() => watchAttention(), []);
  useEffect(() => (replayUrl() ? undefined : watchSharedPrefs()), []);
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
  const fileReplay = useOffice((s) => s.replayFile);
  useEffect(() => {
    if (!replay) return;
    startReplay(replay);
    return () => stopReplay();
  }, [replay]);
  useEffect(() => {
    if (!fileReplay || replay) return;
    playRecording(fileReplay);
    return () => stopReplay();
  }, [fileReplay, replay]);
  useEffect(() => {
    if (replay || fileReplay) return;
    if (mode === 'sim') { stopLive(); startSim(); startPresence(); }
    else { stopPresence(); stopSim(); startLive(); }
    return () => { stopDemo(); stopSim(); stopLive(); stopPresence(); };
  }, [mode, replay, fileReplay]);

  return (
    <div className={`app ${sky.lamps > 0.5 ? 'night' : 'day'} ${panelOpen ? '' : 'panel-hidden'}`}>
      <div className="stage" style={{ background: `linear-gradient(180deg, ${sky.top} 0%, ${sky.horizon} 70%)` }}>
        <ErrorBoundary name="3D view" className="crash-stage">
        <Canvas
          shadows
          dpr={[1, 2]}
          gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}
          camera={{ position: [9, 21, 25], fov: 34, near: 0.5, far: 400 }}
          onPointerMissed={(e) => { if (e.type !== 'click') return; const s = useOffice.getState(); if (s.selected) s.select(s.selected); }}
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
          <CameraDirector />
          <Suspense fallback={null}><Effects /></Suspense>
        </Canvas>
        <AlertBanner />
        <BossHud />
        <CameraBar />
        <PanelTab />
        <HelpOverlay />
        <Overview />
        </ErrorBoundary>
      </div>
      {panelOpen && <ErrorBoundary name="panel" className="crash-panel"><Panel /></ErrorBoundary>}
    </div>
  );
}
