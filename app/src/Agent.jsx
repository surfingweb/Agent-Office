import { useNow } from './ui/useNow.js';
import { quietMinutes } from './activity.js';
import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { useOffice, positions } from './store.js';
import Person, { lookFor } from './Person.jsx';
import { SEV, visibleSev, rank, maxSev } from './severity.js';
import { STATE_LABEL, tr } from './i18n.js';
import { reducedMotion } from './motion.js';

const SPEED = 2.6; // cells/second

// shown severity: while panicking or down, at least the alarm's severity
function shownSev(a, settings) {
  if (!a) return null;
  const raw = maxSev(a.sev ?? 'info', a.state === 'panic' ? (a.alarm?.severity ?? 'info') : a.down ? (a.down.severity ?? 'info') : 'info');
  return visibleSev(raw, settings) ?? ((a.state === 'panic' || a.down) ? 'major' : null);
}
const sevColorOf = (vis) => (vis ? (SEV[vis].glow ?? SEV[vis].fill) : '#ff2d3a');
export const NEEDS_COLOR = '#f5b83d';
// approval or a question: a person must act. 'input' (your turn) is shown only on the label.
export const needsYou = (a) => !!a?.needs && a.needs.kind !== 'input';

export default function Agent({ id }) {
  const a = useOffice((s) => s.agents[id]);
  const selected = useOffice((s) => s.selected === id);
  const select = useOffice((s) => s.select);
  const inspect = useOffice((s) => s.inspect);
  const codexSeen = useOffice((s) => s.codexSeen);
  const arrived = useOffice((s) => s.arrived);
  const L = useOffice((s) => s.layout);
  const boss = useOffice((s) => s.boss);
  const cinema = useOffice((s) => s.cinema);
  const settings = useOffice((s) => s.settings);
  const vis = shownSev(a, settings);
  const asking = needsYou(a);
  const tNow = useNow(30_000);
  const quiet = useOffice((s) => quietMinutes(s.agents[id], s.agents, tNow, s.mode));
  const sevColor = vis || !asking ? sevColorOf(vis) : NEEDS_COLOR;
  const sevRank = vis ? rank(vis) : 0;

  const root = useRef();
  const ring = useRef();
  const pose = useRef({ mode: 'idle', moving: false });
  const step = useRef({ pathId: -1, i: 0 });

  const [, force] = useState(0);
  useEffect(() => {
    if (!a?.bubble) return;
    const ms = a.bubbleUntil - Date.now();
    if (ms <= 0) return;
    const t = setTimeout(() => force((n) => n + 1), ms + 20);
    return () => clearTimeout(t);
  }, [a?.bubble, a?.bubbleUntil]);

  useFrame((_, dtRaw) => {
    if (!a || !root.current) return;
    const dt = Math.min(dtRaw, 0.5);
    const t = performance.now() / 1000;
    const pos = positions[id];
    if (!pos) return;
    const st = step.current;
    if (st.pathId !== a.pathId) { st.pathId = a.pathId; st.i = 0; }

    let moving = false;
    if (a.state === 'walking' && a.path.length && st.i < a.path.length) {
      let budget = SPEED * dt;
      while (budget > 0 && st.i < a.path.length) {
        const target = a.path[st.i];
        const dx = target[0] - pos.x, dz = target[1] - pos.z;
        const d = Math.hypot(dx, dz);
        if (d <= budget) { pos.x = target[0]; pos.z = target[1]; st.i++; budget -= d; }
        else {
          pos.x += (dx / d) * budget; pos.z += (dz / d) * budget; budget = 0;
          let diff = Math.atan2(dx, dz) - pos.rot;
          diff = Math.atan2(Math.sin(diff), Math.cos(diff));
          pos.rot += diff * Math.min(1, dt * 12);
          moving = true;
        }
      }
      if (st.i >= a.path.length) {
        if (a.after?.face === 'desk') pos.rot = Math.PI;
        arrived(id);
      }
    }

    const still = reducedMotion();
    root.current.position.set(pos.x + L.ox, 0, pos.z + L.oz);
    root.current.rotation.y = pos.rot;
    const panic = a.state === 'panic';
    const down = a.state === 'down';
    if (panic && !still) {
      root.current.rotation.y = pos.rot + Math.sin(t * 23) * 0.25;
      root.current.position.x += Math.sin(t * 31) * 0.04;
    }
    let mode = a.state === 'walking' ? 'idle' : a.state;
    if (a.state === 'thinking' && id === 'manager') mode = 'working';
    if (pos.waveUntil && pos.waveUntil > Date.now() && !panic && !down && !moving) mode = 'wave';
    pose.current.mode = mode;
    pose.current.moving = moving;
    pose.current.still = still;
    pose.current.hand = asking && !panic && !moving;

    // ring: the higher the severity, the faster it pulses (its colour comes from the JSX prop)
    if (ring.current) {
      ring.current.visible = sevRank > 0 || panic || down || asking;
      const speed = [0, 2, 4, 8, 14][sevRank] || (asking ? 3 : 8);
      if (asking && !sevRank && !panic && !down) {
        // waiting for you: a calm amber breathing ring
        ring.current.material.opacity = still ? 0.75 : 0.55 + 0.3 * Math.sin(t * speed);
        ring.current.scale.setScalar(still ? 1 : 1 + 0.06 * Math.sin(t * speed));
      } else if (still) {
        ring.current.material.opacity = panic ? 0.85 : 0.6;
        ring.current.scale.setScalar(panic ? 1.15 : sevRank >= 3 ? 1 : 0.85);
      } else {
        ring.current.material.opacity = panic ? 0.5 + 0.5 * Math.sin(t * speed * 1.5) : 0.45 + 0.25 * Math.sin(t * speed);
        ring.current.scale.setScalar(panic ? 1 + 0.35 * (0.5 + 0.5 * Math.sin(t * 6)) : sevRank >= 3 ? 1 + 0.08 * Math.sin(t * speed) : 0.85);
      }
    }
  });

  if (!a) return null;
  const showBubble = a.bubble && a.bubbleUntil > Date.now();
  const bad = a.state === 'panic' || a.state === 'down';
  const tagClass = bad ? `bad ${vis ? `sev-${vis}` : ''}` : vis ? `flag sev-${vis}` : asking ? 'needs' : '';

  return (
    <group ref={root} onClick={(e) => { e.stopPropagation(); if (selected) select(id); else inspect(id); }}>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position-y={0.025} visible={false}>
        <ringGeometry args={[0.5, 0.72, 48]} />
        <meshBasicMaterial color={sevColor} transparent opacity={0.8} depthWrite={false} toneMapped={false} />
      </mesh>
      {selected && (
        <mesh rotation-x={-Math.PI / 2} position-y={0.02}>
          <ringGeometry args={[0.42, 0.52, 48]} />
          <meshBasicMaterial color={a.color} transparent opacity={0.9} />
        </mesh>
      )}
      <Person color={a.color} look={a.look ?? lookFor(id)} pose={pose} tie={id === 'manager'} />
      <Html position={[0, 2.05, 0]} center distanceFactor={boss || cinema ? 6 : 15} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
        <div className="tag-wrap">
          {showBubble && <div className={`bubble ${a.bubbleKind}`}>{a.bubble}</div>}
          <div className={`tag ${tagClass}`}>
            {vis && !bad && <span className="tag-flag">{vis === 'minor' ? '⚠' : '❗'}</span>}
            <span className="dot" style={{ background: a.color }} />
            {a.name}
            {a.title && <span className="tag-role">{a.title}</span>}
            {codexSeen && a.source && <span className={`tag-src ${a.source}`}>{a.source === 'codex' ? 'CODEX' : 'CLAUDE'}</span>}
            {a.needs
              ? <span className={`tag-needs ${a.needs.kind}`}>· {a.needs.kind === 'input' ? tr('your turn') : a.needs.kind === 'question' ? tr('has a question') : tr('needs your OK')}</span>
              : quiet
                ? <span className="tag-quiet" title={tr('No event from this agent for {n} min', { n: quiet })}>· {tr('no activity {n}m', { n: quiet })}</span>
                : <span className="tag-state">· {STATE_LABEL(a.state)}</span>}
            {a.errors > 0 && <span className="tag-err">{a.errors}</span>}
          </div>
        </div>
      </Html>
    </group>
  );
}

// Alarm glow over agents with a problem. A small fixed pool of lights, always mounted and handed
// each frame to the agents that need them most (panic, then down, then by severity): three.js
// recompiles every material when the number of lights changes, so lights are never added or
// removed here, and the scene no longer carries one idle light per agent. An unused light just
// has intensity 0.
const POOL = 4;
const pick = Array.from({ length: POOL }, () => ({ a: null, vis: null, score: 0 }));

export function AlarmLights() {
  const lights = useRef([]);
  useFrame(() => {
    const st = useOffice.getState();
    const L = st.layout;
    const t = performance.now() / 1000;
    const still = reducedMotion();
    const k = st.sky.lamps > 0.5 ? 1.2 : 2;
    // top POOL agents by need, without allocating
    for (const p of pick) { p.a = null; p.score = 0; }
    for (const id in st.agents) {
      const a = st.agents[id];
      if (!positions[id]) continue;
      const vis = shownSev(a, st.settings);
      const panic = a.state === 'panic', down = a.state === 'down';
      const r = vis ? rank(vis) : 0;
      if (!r && !panic && !down) continue;
      const score = (panic ? 20 : down ? 10 : 0) + r;
      let i = POOL - 1;
      if (score <= pick[i].score) continue;
      while (i > 0 && score > pick[i - 1].score) {
        pick[i].a = pick[i - 1].a; pick[i].vis = pick[i - 1].vis; pick[i].score = pick[i - 1].score; i--;
      }
      pick[i].a = a; pick[i].vis = vis; pick[i].score = score;
    }
    for (let i = 0; i < POOL; i++) {
      const light = lights.current[i];
      if (!light) continue;
      const { a, vis } = pick[i];
      if (!a) { light.intensity = 0; continue; }
      const pos = positions[a.id];
      light.position.set(pos.x + L.ox, 2.2, pos.z + L.oz);
      const color = sevColorOf(vis);
      if (light.userData.color !== color) { light.color.set(color); light.userData.color = color; }
      const sevRank = vis ? rank(vis) : 0;
      const panic = a.state === 'panic', down = a.state === 'down';
      const speed = [0, 2, 4, 9, 16][sevRank] || 9;
      const base = [0, 0.4, 0.8, 1.4, 2.4][sevRank];
      if (still) light.intensity = (panic ? 4 : down ? 1.4 : base) * k;
      else light.intensity = panic
        ? (Math.sin(t * speed) > 0 ? (sevRank >= 4 ? 9 : 6) : 1) * k
        : down ? 1.4 * k * (sevRank >= 4 ? 0.6 + 0.4 * Math.abs(Math.sin(t * 5)) : 1)
          : base * (0.6 + 0.4 * Math.sin(t * speed)) * k;
    }
  });
  return Array.from({ length: POOL }, (_, i) => (
    <pointLight key={i} ref={(el) => { lights.current[i] = el; }} position={[0, -5, 0]} color="#ff2a2a" intensity={0} distance={5} decay={1.4} />
  ));
}
