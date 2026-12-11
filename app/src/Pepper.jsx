// The office logo in 3D: the pepper from assets/pepper.obj (a low-poly Blender model) on a
// plinth outside the entrance. The OBJ is parsed here (no loader package needed); its stem is the
// smaller of the model's two separate parts, and is drawn green.
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import objText from './assets/pepper.obj?raw';
import { useOffice } from './store.js';
import { reducedMotion } from './motion.js';

export const PEPPER_RED = '#bf0000';
export const PEPPER_GREEN = '#3f7f00';

// A polygon face -> triangles (indices into its corners), facing the way the face does. Faces with
// more than 4 corners can be concave or not quite flat: ear-clip them in their own plane rather
// than fanning from one corner (which can poke out of the outline).
export function triangulate(pts) {
  if (pts.length === 3) return [[0, 1, 2]];
  const n = [0, 0, 0]; // Newell normal
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  if (pts.length === 4) return [[0, 1, 2], [0, 2, 3]];
  const drop = Math.abs(n[0]) > Math.abs(n[1]) ? (Math.abs(n[0]) > Math.abs(n[2]) ? 0 : 2) : (Math.abs(n[1]) > Math.abs(n[2]) ? 1 : 2);
  const [u, w] = [0, 1, 2].filter((k) => k !== drop);
  const flat = pts.map((p) => new THREE.Vector2(p[u], p[w]));
  return THREE.ShapeUtils.triangulateShape(flat, []).map(([i, j, k]) => {
    const e1 = pts[j].map((c, m) => c - pts[i][m]), e2 = pts[k].map((c, m) => c - pts[i][m]);
    const c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    return c[0] * n[0] + c[1] * n[1] + c[2] * n[2] < 0 ? [i, k, j] : [i, j, k]; // keep the face's winding
  });
}

// OBJ text -> { parts: [Float32Array of triangle positions], bounds }. Parts are the model's
// separate pieces (faces that share no vertex), largest first.
export function parseObj(text) {
  const verts = [];
  const faces = [];
  for (const line of String(text).split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v' && p.length >= 4) verts.push(p.slice(1, 4).map(Number));
    else if (p[0] === 'f' && p.length >= 4) {
      faces.push(p.slice(1).map((t) => {
        const i = parseInt(t.split('/')[0], 10);
        return i < 0 ? verts.length + i : i - 1; // OBJ indices are 1-based; negative = from the end
      }));
    }
  }
  // connected pieces (union-find over shared vertices)
  const parent = verts.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (const f of faces) for (let k = 1; k < f.length; k++) parent[find(f[k])] = find(f[0]);
  const groups = new Map();
  for (const f of faces) {
    const root = find(f[0]);
    if (!groups.has(root)) groups.set(root, []);
    const tris = groups.get(root);
    for (const [i, j, k] of triangulate(f.map((v) => verts[v]))) tris.push(...verts[f[i]], ...verts[f[j]], ...verts[f[k]]);
  }
  const parts = [...groups.values()].sort((a, b) => b.length - a.length).map((t) => new Float32Array(t));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const v of verts) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); }
  return { parts, bounds: { min, max } };
}

// The model scaled to `height` (m), standing on y = 0, centred on x and z.
export function pepperGeometries(height = 1) {
  const { parts, bounds } = parseObj(objText);
  const s = height / (bounds.max[1] - bounds.min[1]);
  const cx = (bounds.min[0] + bounds.max[0]) / 2, cz = (bounds.min[2] + bounds.max[2]) / 2;
  return parts.map((arr) => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i += 3) {
      pos[i] = (arr[i] - cx) * s;
      pos[i + 1] = (arr[i + 1] - bounds.min[1]) * s;
      pos[i + 2] = (arr[i + 2] - cz) * s;
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.computeVertexNormals(); // unshared vertices: flat facets, the low-poly look of the model
    return g;
  });
}

export function PepperModel({ height = 1, spin = 0.35, ...props }) {
  const geos = useMemo(() => pepperGeometries(height), [height]);
  useEffect(() => () => geos.forEach((g) => g.dispose()), [geos]);
  const spinner = useRef();
  const boss = useOffice((s) => s.boss);
  useFrame((_, dt) => {
    if (!spinner.current || !spin || reducedMotion()) return; // read live: the setting can change
    spinner.current.rotation.y += Math.min(dt, 0.1) * spin * (boss ? 0.5 : 1);
  });
  return (
    <group {...props}>
      {/* seen from its back (-z) the model matches the 2D logo, tail on the left */}
      <group ref={spinner} rotation-y={Math.PI}>
        {geos.map((g, i) => (
          <mesh key={i} geometry={g} castShadow receiveShadow>
            <meshStandardMaterial color={i === 0 ? PEPPER_RED : PEPPER_GREEN} roughness={0.35} metalness={0.05} flatShading />
          </mesh>
        ))}
      </group>
    </group>
  );
}

// On a plinth: the logo as a small sculpture
export default function PepperStatue(props) {
  return (
    <group {...props}>
      <mesh position-y={0.25} castShadow receiveShadow><cylinderGeometry args={[0.42, 0.48, 0.5, 32]} /><meshStandardMaterial color="#e9e5de" roughness={0.6} /></mesh>
      <mesh position-y={0.51}><cylinderGeometry args={[0.44, 0.44, 0.02, 32]} /><meshStandardMaterial color="#cfc9bf" roughness={0.5} /></mesh>
      <PepperModel height={0.95} position-y={0.52} />
    </group>
  );
}
