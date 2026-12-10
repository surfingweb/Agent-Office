// Sky and light colours for the office. The office has two looks, Day and Night (the toggle in the
// panel); no location is looked up and nothing is fetched from the network.
const rad = Math.PI / 180;

// ---------- colours ----------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * t));
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// [sun height°, sky top, horizon]
const SKY = [
  [-18, '#04060d', '#0a0f1e'],
  [-10, '#0a1230', '#1a2550'],
  [-5, '#1c2858', '#7a4f78'],
  [-1, '#34508e', '#e8835a'],
  [3, '#4a76bd', '#f6a765'],
  [8, '#5c95da', '#ffd4a3'],
  [18, '#4e98e8', '#cfe7ff'],
  [45, '#3a87e6', '#e2f1ff'],
];

function skyAt(alt) {
  if (alt <= SKY[0][0]) return { top: SKY[0][1], horizon: SKY[0][2] };
  for (let i = 1; i < SKY.length; i++) {
    if (alt <= SKY[i][0]) {
      const [a0, t0, h0] = SKY[i - 1];
      const [a1, t1, h1] = SKY[i];
      const t = (alt - a0) / (a1 - a0);
      return { top: mix(t0, t1, t), horizon: mix(h0, h1, t) };
    }
  }
  const last = SKY[SKY.length - 1];
  return { top: last[1], horizon: last[2] };
}

export function computeSky(alt, az) {
  const { top, horizon } = skyAt(alt);
  const dayK = smooth(-4, 12, alt); // 0 night, 1 full day
  const lamps = 1 - smooth(-6, 3, alt);
  const lightAlt = Math.max(alt, 6) * rad;
  const azr = az * rad;
  const sunDir = [-Math.sin(azr) * Math.cos(lightAlt), Math.sin(lightAlt), Math.cos(azr) * Math.cos(lightAlt)];
  const sunColor = alt < 10 ? mix('#ff7a3d', '#ffd9ae', smooth(0, 10, alt)) : mix('#ffd9ae', '#fff6ea', smooth(10, 30, alt));
  return {
    alt, az, top, horizon, lamps, night: alt < -2,
    sunDir, sunColor, sunI: 2.7 * dayK,
    moonI: 0.35 * lamps,
    ambient: 0.12 + 0.3 * dayK,
    ambientColor: mix('#7f95d8', '#ffffff', dayK),
    hemiTop: mix('#2c3a66', top, dayK),
    hemiBottom: mix('#0b0d12', '#c7b9a4', dayK),
    hemiI: 0.2 + 0.6 * dayK,
    ground: mix('#1d2129', '#d9d2c6', dayK),
  };
}

export const SKY_FOR = { day: [42, 25], night: [-25, 160] }; // [sun height°, azimuth°]
export const skyFor = (mode) => computeSky(...(SKY_FOR[mode] ?? SKY_FOR.day));
