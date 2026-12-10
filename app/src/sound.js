// Short alarm beep (WebAudio). Browsers block sound until the user has clicked the page.
let ctx = null;
let last = 0;
export function alarmSound(severity = 'major') {
  const now = Date.now();
  if (now - last < 2500) return;
  last = now;
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'square';
    const seq = severity === 'critical' ? [988, 659, 988, 659, 988, 659] : severity === 'minor' ? [660] : severity === 'moderate' ? [740, 740] : [880, 620, 880, 620];
    seq.forEach((f, i) => o.frequency.setValueAtTime(f, t + i * 0.14));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.02);
    const end = seq.length * 0.14;
    g.gain.setValueAtTime(0.06, t + end - 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + end);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + seq.length * 0.14 + 0.02);
  } catch {}
}

// Soft two-note chime: someone is waiting for you. Quieter and rounder than the alarm.
let lastChime = 0;
export function chimeSound() {
  const t0 = Date.now();
  if (t0 - lastChime < 4000) return;
  lastChime = t0;
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    const t = ctx.currentTime;
    [[784, 0], [1175, 0.16]].forEach(([f, d]) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(f, t + d);
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.05, t + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.55);
      o.connect(g).connect(ctx.destination);
      o.start(t + d);
      o.stop(t + d + 0.6);
    });
  } catch {}
}
