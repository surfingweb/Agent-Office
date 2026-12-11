import { describe, it, expect } from 'vitest';
import objText from '../src/assets/pepper.obj?raw';
import { parseObj, pepperGeometries, triangulate } from '../src/Pepper.jsx';

describe('the 3D logo (pepper.obj)', () => {
  it('has two separate parts: the body, and the smaller stem on top', () => {
    const { parts, bounds } = parseObj(objText);
    expect(parts).toHaveLength(2);
    expect(parts[0].length).toBeGreaterThan(parts[1].length);
    expect(parts.every((p) => p.length % 9 === 0)).toBe(true); // whole triangles
    // the stem is the highest piece
    const maxY = (arr) => Math.max(...arr.filter((_, i) => i % 3 === 1));
    expect(maxY(parts[1])).toBeCloseTo(bounds.max[1], 5);
  });

  it('is scaled to the asked height, standing on the floor and centred', () => {
    const geos = pepperGeometries(2);
    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
    for (const g of geos) {
      g.computeBoundingBox();
      minY = Math.min(minY, g.boundingBox.min.y); maxY = Math.max(maxY, g.boundingBox.max.y);
      minX = Math.min(minX, g.boundingBox.min.x); maxX = Math.max(maxX, g.boundingBox.max.x);
    }
    expect(minY).toBeCloseTo(0, 5);
    expect(maxY).toBeCloseTo(2, 5);
    expect(minX + maxX).toBeCloseTo(0, 5);
  });

  it('reads OBJ face formats: v/vt/vn, negative indices, polygons', () => {
    const { parts } = parseObj('v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1/1/1 2/2/1 3/3/1 4/4/1\nv 5 5 5\nv 6 5 5\nv 6 6 5\nf -3 -2 -1\n');
    expect(parts.map((p) => p.length / 9)).toEqual([2, 1]); // a quad = 2 triangles, then a lone triangle
  });
});

describe('triangulating polygon faces', () => {
  const area = (pts, tris) => tris.reduce((s, [i, j, k]) => {
    const a = pts[i], b = pts[j], c = pts[k];
    const e1 = b.map((v, m) => v - a[m]), e2 = c.map((v, m) => v - a[m]);
    const x = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    return s + Math.hypot(...x) / 2;
  }, 0);
  it('stays inside a concave outline (an L shape, where a fan from the inner corner would not)', () => {
    const L = [[0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]];
    const tris = triangulate([...L.slice(3), ...L.slice(0, 3)]); // start at the inner corner
    expect(tris).toHaveLength(4);
    expect(area([...L.slice(3), ...L.slice(0, 3)], tris)).toBeCloseTo(3, 6);
  });
  it('keeps every triangle facing the same way as the face', () => {
    const pts = [[0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]]; // counter-clockwise: +z
    for (const [i, j, k] of triangulate(pts)) {
      const e1 = pts[j].map((v, m) => v - pts[i][m]), e2 = pts[k].map((v, m) => v - pts[i][m]);
      expect(e1[0] * e2[1] - e1[1] * e2[0]).toBeGreaterThan(0);
    }
  });
});

describe('the real model, triangulated', () => {
  it('keeps every face whole: corners − 2 triangles per face', () => {
    const faces = objText.split('\n').filter((l) => l.startsWith('f ')).map((l) => l.trim().split(/\s+/).length - 1);
    const expected = faces.reduce((s, n) => s + n - 2, 0);
    const { parts } = parseObj(objText);
    expect(parts.reduce((s, p) => s + p.length / 9, 0)).toBe(expected);
  });
});
