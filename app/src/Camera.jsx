// Camera director: glides the overview camera to an agent, a room or back to the overview, and
// can keep following one agent. One owner at a time: boss mode and cinema mode drive the camera
// themselves, so requests are dropped while either is on. A drag by the user cancels a glide
// (a follow keeps going: the camera moves along with the agent, the user may still orbit).
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useOffice, positions } from './store.js';
import { overviewPose } from './Look.jsx';
import { reducedMotion } from './motion.js';
import { roomCenter } from './layout.js';

const AGENT_DIST = 21;

export function CameraDirector() {
  const camReq = useOffice((s) => s.camReq);
  const boss = useOffice((s) => s.boss);
  const cinema = useOffice((s) => s.cinema);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls);
  const st = useRef({ handled: 0, active: false, goalT: new THREE.Vector3(), goalP: new THREE.Vector3(), last: null, tmp: new THREE.Vector3() });

  // a drag by the user ends a glide
  useEffect(() => {
    if (!controls) return;
    const stop = () => { st.current.active = false; };
    controls.addEventListener('start', stop);
    return () => controls.removeEventListener('start', stop);
  }, [controls]);

  // boss or cinema took the camera: forget any glide or follow
  useEffect(() => {
    if (boss || cinema) { st.current.active = false; useOffice.getState().stopFollow(); }
  }, [boss, cinema]);

  // a new request: work out where the camera should end up
  useEffect(() => {
    if (!camReq || !controls || boss || cinema) return;
    const S = st.current;
    // each request runs once: leaving boss or cinema mode must not replay an old one
    if (camReq.nonce === S.handled) return;
    S.handled = camReq.nonce;
    const L = useOffice.getState().layout;
    const dir = S.tmp.copy(camera.position).sub(controls.target);
    if (dir.lengthSq() < 1e-6) dir.set(0.3, 0.8, 1);
    dir.normalize();
    const clampD = (d) => THREE.MathUtils.clamp(d, controls.minDistance || 0, controls.maxDistance || Infinity);
    if (camReq.kind === 'agent' && positions[camReq.id]) {
      const p = positions[camReq.id];
      S.goalT.set(p.x + L.ox, 0.8, p.z + L.oz);
      S.goalP.copy(S.goalT).addScaledVector(dir, clampD(AGENT_DIST));
      S.last = { id: camReq.id, x: p.x, z: p.z };
    } else if (camReq.kind === 'room') {
      const r = L.rooms.find((x) => x.id === camReq.id);
      if (!r) return;
      const [cx, cz] = roomCenter(L, r);
      const size = Math.max(r.x[1] - r.x[0], r.z[1] - r.z[0]);
      S.goalT.set(cx, 0.5, cz);
      S.goalP.copy(S.goalT).addScaledVector(dir, clampD(size * 1.5 + 6));
      S.last = null;
    } else {
      const o = overviewPose(L);
      S.goalT.copy(o.target);
      S.goalP.copy(o.pos);
      S.last = null;
    }
    if (reducedMotion()) {
      controls.target.copy(S.goalT);
      camera.position.copy(S.goalP);
      controls.update();
      S.active = false;
    } else S.active = true;
  }, [camReq, controls, camera, boss, cinema]);

  useFrame((_, dtRaw) => {
    if (!controls || boss || cinema) return;
    const S = st.current;
    const dt = Math.min(dtRaw, 0.1);
    const { follow, layout: L } = useOffice.getState();

    // gliding to someone who is walking: keep aiming at where they are now
    if (S.active && !follow && S.last?.id && positions[S.last.id]) {
      const p = positions[S.last.id];
      const dx = p.x - S.last.x, dz = p.z - S.last.z;
      if (dx || dz) { S.goalT.x += dx; S.goalT.z += dz; S.goalP.x += dx; S.goalP.z += dz; S.last = { id: S.last.id, x: p.x, z: p.z }; }
    }

    // following: move camera and target along with the agent, so the user's own orbit is kept
    if (follow && positions[follow]) {
      const p = positions[follow];
      if (S.last?.id === follow) {
        const dx = p.x - S.last.x, dz = p.z - S.last.z;
        if (dx || dz) {
          if (S.active) { S.goalT.x += dx; S.goalT.z += dz; S.goalP.x += dx; S.goalP.z += dz; }
          else { controls.target.x += dx; controls.target.z += dz; camera.position.x += dx; camera.position.z += dz; }
        }
      }
      S.last = { id: follow, x: p.x, z: p.z };
      if (!S.active && L && Math.hypot(controls.target.x - (p.x + L.ox), controls.target.z - (p.z + L.oz)) > 3) {
        // drifted far (e.g. the user panned away): glide back to the agent
        S.goalT.set(p.x + L.ox, controls.target.y, p.z + L.oz);
        S.goalP.copy(camera.position).add(S.tmp.copy(S.goalT).sub(controls.target));
        S.active = true;
      }
    }

    if (!S.active) return;
    const k = 1 - Math.exp(-dt * 3.2); // critically damped glide
    controls.target.lerp(S.goalT, k);
    camera.position.lerp(S.goalP, k);
    if (controls.target.distanceTo(S.goalT) < 0.02 && camera.position.distanceTo(S.goalP) < 0.02) {
      controls.target.copy(S.goalT);
      camera.position.copy(S.goalP);
      S.active = false;
    }
  });
  return null;
}
