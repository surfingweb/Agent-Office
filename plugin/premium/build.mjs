#!/usr/bin/env node
// Builds the premium office from YOUR copy of the Synty POLYGON Office pack.
//   node build.mjs [pack folder or .zip] [--mixamo <folder>] [--blender <path>] [--keep-pack]
// pack: the pack's zip, or the unzipped folder (anything that contains SourceFiles/Characters and SourceFiles/Textures).
//       Left out: Downloads, Desktop and Documents are searched.
// --mixamo: optional folder with the Mixamo clips listed in clips.mjs (FBX Binary, "Without Skin").
//           Without them people use built-in procedural poses.
// --blender: Blender's program, or on a Mac Blender.app itself.
// --keep-pack: keep the unzipped copy of the pack (~/.agent-office/premium/pack) after a successful build.
// Output goes to ~/.agent-office/premium/models (or $AGENT_OFFICE_PREMIUM_DIR/models) and stays on this computer.
// The build writes into a temporary folder and swaps it in only when everything worked, so a failed or
// interrupted build leaves the previous office as it was.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CLIPS, clipKey, clipOfFile } from './clips.mjs';
import {
  parseArgs, expandHome, parseBlenderVersion, versionAtLeast, resolveBlenderPath, blenderCandidates,
  safeReaddir, skipReason, MIN_BLENDER,
} from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PREMIUM_DIR = process.env.AGENT_OFFICE_PREMIUM_DIR || path.join(os.homedir(), '.agent-office', 'premium');
const OUT = path.join(PREMIUM_DIR, 'models');
const PACK_DIR = path.join(PREMIUM_DIR, 'pack');
const STEP_TIMEOUT_MS = 15 * 60_000;
const CHARACTERS = [
  'Boss_Female_01', 'Boss_Male_01', 'Business_Female_01', 'Business_Female_02', 'Business_Female_03', 'Business_Female_04',
  'Business_Male_01', 'Business_Male_02', 'Business_Male_03', 'Business_Male_04', 'Cleaner_Female_01', 'Cleaner_Male_01',
  'Developer_Female_01', 'Developer_Female_02', 'Developer_Male_01', 'Developer_Male_02', 'Security_Female_01', 'Security_Male_01',
].map((n) => `SK_Chr_${n}`);

const expand = (p) => path.resolve(expandHome(p, os.homedir()));
const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
const inside = (p, dir) => { const r = path.relative(dir, p); return !r || (!r.startsWith('..') && !path.isAbsolute(r)); };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

const opts = parseArgs(process.argv.slice(2), (p) => exists(expand(p)));

const ok = (m) => console.log(`✔ ${m}`);
const note = (m) => console.log(`• ${m}`);
let cleanup = () => {};
const fail = (m, hint) => {
  console.log(`✖ ${m}`);
  if (hint) console.log(`  → ${hint}`);
  cleanup();
  process.exit(1);
};

if (opts.unknown.length) note(`Ignored unknown option(s): ${opts.unknown.join(' ')}`);
if (opts.extra.length) note(`Ignored extra argument(s): ${opts.extra.join(' ')} (put quotes around a path with spaces)`);

// Folders the OS would not let us read (macOS privacy-protected Desktop/Documents): told once each.
const skipped = new Set();
const onSkip = (dir, err) => {
  if (skipped.has(dir)) return;
  skipped.add(dir);
  note(`Skipped ${dir}: ${skipReason(err)}`);
};
const readdir = (dir, o) => safeReaddir(fs, dir, onSkip, o);

// ---------- 1. the pack ----------
function findSource(dir, depth = 0) {
  if (!dir || depth > 5 || !isDir(dir)) return null;
  if (exists(path.join(dir, 'Characters', 'SK_Chr_Developer_Male_01.fbx')) && exists(path.join(dir, 'Textures'))) return dir;
  for (const e of readdir(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
    const hit = findSource(path.join(dir, e.name), depth + 1);
    if (hit) return hit;
  }
  return null;
}
const HOME_DIRS = ['Downloads', 'Desktop', 'Documents'].map((d) => path.join(os.homedir(), d));

let unzipped = false;
function unzip(zip) {
  fs.rmSync(PACK_DIR, { recursive: true, force: true });
  fs.mkdirSync(PACK_DIR, { recursive: true });
  console.log(`… Unzipping ${path.basename(zip)}`);
  // Paths go in as separate arguments (or, for PowerShell, environment variables), never inside a command string,
  // so quotes, apostrophes and spaces in them are safe.
  const tries = process.platform === 'win32'
    ? [
      ['powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:AO_ZIP -DestinationPath $env:AO_DEST -Force']],
      ['tar', ['-xf', zip, '-C', PACK_DIR]],
    ]
    : [['unzip', ['-q', '-o', zip, '-d', PACK_DIR]], ['tar', ['-xf', zip, '-C', PACK_DIR]]];
  for (const [cmd, argv] of tries) {
    const r = spawnSync(cmd, argv, { stdio: 'ignore', timeout: 10 * 60_000, env: { ...process.env, AO_ZIP: zip, AO_DEST: PACK_DIR } });
    if (!r.error && r.status === 0) { unzipped = true; return PACK_DIR; }
  }
  fail(`Could not unzip ${zip}.`, 'Unzip it yourself and give the folder instead.');
}
function findZip() {
  for (const d of HOME_DIRS) {
    const z = readdir(d).filter((f) => /polygon.?office.*\.zip$/i.test(f)).sort();
    if (z.length) return path.join(d, z[0]);
  }
  return null;
}
let SRC = null;
if (opts.pack) {
  const p = expand(opts.pack);
  if (!exists(p)) fail(`${opts.pack} does not exist.`, 'Check the path (put quotes around it if it has spaces).');
  SRC = /\.zip$/i.test(p) && !isDir(p) ? findSource(unzip(p)) : findSource(p);
} else {
  for (const d of HOME_DIRS) if (!SRC) SRC = findSource(d, 2); // an unzipped pack in Downloads, Desktop or Documents
  if (!SRC) { const z = findZip(); if (z) SRC = findSource(unzip(z)); }
}
if (!SRC) {
  fail(opts.pack ? `No Synty POLYGON Office source files found in ${opts.pack}.` : 'Could not find the Synty POLYGON Office pack in Downloads, Desktop or Documents.',
    'Download POLYGON Office from your Synty account (the "Source Files" zip) and give its zip or folder, e.g. /agent-office:premium "~/Downloads/POLYGON_Office_SourceFiles.zip"');
}
ok(`Pack: ${SRC}`);

// ---------- 2. Blender ----------
function isExecutable(p) {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return false;
    if (process.platform === 'win32') return /\.(exe|cmd|bat)$/i.test(p);
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch { return false; }
}
function findBlender() {
  if (opts.blender) {
    const p = resolveBlenderPath(expand(opts.blender), { platform: process.platform, exists, isDir });
    if (!isExecutable(p)) {
      fail(`--blender ${opts.blender} is not a program that can run.`,
        process.platform === 'darwin' ? 'Give Blender.app (e.g. --blender /Applications/Blender.app) or its Contents/MacOS/Blender.'
          : process.platform === 'win32' ? 'Give blender.exe or the folder that contains it.' : 'Give the blender program.');
    }
    return p;
  }
  const tries = [process.env.BLENDER && resolveBlenderPath(expand(process.env.BLENDER), { platform: process.platform, exists, isDir }),
    ...blenderCandidates({
      platform: process.platform, env: process.env, home: os.homedir(),
      readdir: (d) => safeReaddir(fs, d),
      readFile: (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } },
    })];
  for (const t of tries) if (t && isExecutable(t)) return t;
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['blender'], { encoding: 'utf8' });
  const hit = which.status === 0 ? which.stdout.split(/\r?\n/).map((l) => l.trim()).find(Boolean) : null;
  return hit || null;
}
const BLENDER = findBlender();
if (!BLENDER) fail('Blender was not found.', `Install Blender ${MIN_BLENDER.join('.')} or newer (free, blender.org), or pass --blender <path>.`);
{
  const r = spawnSync(BLENDER, ['--version'], { encoding: 'utf8', timeout: 120_000 });
  if (r.error) fail(`Could not run Blender (${BLENDER}): ${r.error.code ?? r.error.message}.`, 'Reinstall Blender from blender.org, or pass --blender <path>.');
  const v = parseBlenderVersion(`${r.stdout ?? ''}\n${r.stderr ?? ''}`);
  if (!v) fail(`${BLENDER} did not report a Blender version.`, 'Pass --blender with the path to Blender itself.');
  if (!versionAtLeast(v)) fail(`${v.text} is too old: the conversion needs Blender ${MIN_BLENDER.join('.')} or newer.`, 'Install the current Blender from blender.org (it can sit next to the old one), or pass --blender <path>.');
  ok(v.text);
}

// ---------- 3. Mixamo clips (optional) ----------
function findClips() {
  const dirs = [opts.mixamo && expand(opts.mixamo), path.join(PREMIUM_DIR, 'mixamo'), path.join(path.dirname(SRC), 'mixamo'), path.join(path.dirname(path.dirname(SRC)), 'mixamo'),
    ...HOME_DIRS.flatMap((h) => readdir(h).filter((f) => /mixamo|animation/i.test(f)).map((f) => path.join(h, f))), ...HOME_DIRS];
  for (const d of dirs) {
    if (!d || !isDir(d)) continue;
    const byClip = new Map();
    for (const f of readdir(d).sort()) {
      const clip = clipOfFile(f);
      if (clip && !byClip.has(clip)) byClip.set(clip, path.join(d, f));
    }
    if (byClip.size) {
      const found = CLIPS.filter((c) => byClip.has(c));
      return { dir: d, files: found.map((c) => byClip.get(c)), names: found.map(clipKey), missing: CLIPS.filter((c) => !byClip.has(c)) };
    }
  }
  if (opts.mixamo) note(`No Mixamo clips with the expected names in ${opts.mixamo}.`);
  return null;
}
const clips = findClips();
if (clips) ok(`Animations: ${clips.files.length} of ${CLIPS.length} clips in ${clips.dir}${clips.missing.length ? ` (missing: ${clips.missing.join(', ')})` : ''}`);
else if (exists(path.join(OUT, 'synty_anims.glb'))) note('No Mixamo clips found this time: the animations from the previous build are kept.');
else note(`No Mixamo clips found. People will use simple built-in poses.\n  For real animation, download these free clips from mixamo.com (FBX Binary, Without Skin) into ${path.join(PREMIUM_DIR, 'mixamo')} and run this again:\n  ${CLIPS.join(', ')}`);

// ---------- 4. convert (into a temporary folder) ----------
// Leftovers of a build that was killed: a half-written temp folder goes; a moved-away office comes back.
for (const e of safeReaddir(fs, PREMIUM_DIR)) {
  const full = path.join(PREMIUM_DIR, e);
  if (/^models\.building-\d+$/.test(e)) fs.rmSync(full, { recursive: true, force: true });
  else if (/^models\.old-\d+$/.test(e)) {
    if (!exists(OUT)) { try { fs.renameSync(full, OUT); continue; } catch {} }
    fs.rmSync(full, { recursive: true, force: true });
  }
}
const TMP = path.join(PREMIUM_DIR, `models.building-${process.pid}`);
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
cleanup = () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} };
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });

const LOG = path.join(PREMIUM_DIR, 'build.log');
/** Runs one Blender step. Resolves { ok, why }; never exits by itself. */
function blender(script, extra, label, env = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    // in a terminal the result overwrites this line; elsewhere (e.g. Claude Code's output) each gets its own line
    const tty = process.stdout.isTTY;
    process.stdout.write(`… ${label}${tty ? '' : '\n'}`);
    let log = '';
    let settled = false;
    const done = (okay, why) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdout.write(`${tty ? '\r' : ''}${okay ? '✔' : '✖'} ${label} (${Math.round((Date.now() - t0) / 1000)} s)\n`);
      if (!okay) { try { fs.writeFileSync(LOG, `${why}\n\n${log}`); } catch {} }
      resolve({ ok: okay, why });
    };
    let p;
    try {
      p = spawn(BLENDER, ['-b', '--factory-startup', '-P', path.join(HERE, script), '--', ...extra], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
    } catch (e) {
      done(false, `could not start Blender: ${e.message}`);
      return;
    }
    const timer = setTimeout(() => { try { p.kill(); } catch {} done(false, `timed out after ${STEP_TIMEOUT_MS / 60_000} minutes`); }, STEP_TIMEOUT_MS);
    const keep = (d) => { log += d; if (log.length > 4_000_000) log = log.slice(-2_000_000); };
    p.stdout.on('data', keep);
    p.stderr.on('data', keep);
    p.on('error', (e) => done(false, `could not start Blender: ${e.message}`));
    p.on('close', (code, signal) => done(/\bDONE\b/.test(log), signal ? `stopped by ${signal}` : `exit ${code}`));
  });
}
async function step(script, extra, label) {
  const r = await blender(script, extra, label);
  if (!r.ok) fail(`${label} failed (${r.why}). The previous office, if any, is unchanged.`, `Details: ${LOG}`);
}

const props = fs.readFileSync(path.join(HERE, 'props.txt'), 'utf8').trim().split(/\s+/)
  .filter((n) => exists(path.join(SRC, 'FBX', `${n}.fbx`)));
const wanted = CHARACTERS.filter((c) => exists(path.join(SRC, 'Characters', `${c}.fbx`)));
await step('synty_to_gltf.py', [SRC, TMP, 'textures'], 'Textures');
await step('synty_to_gltf.py', [SRC, TMP, 'chars', ...wanted], `${wanted.length} characters`);
await step('synty_to_gltf.py', [SRC, TMP, 'props', ...props], `${props.length} props (the longest step)`);

let clipCount = 0;
/** How many clips the previous build's animation file holds (from its manifest). */
const previousClips = () => { try { return Number(JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8')).clips) || 0; } catch { return 0; } };
const ANIMS = path.join(TMP, 'synty_anims.glb');
if (clips?.files.length) {
  // The clips are named by clipKey (the app finds them the same way), whatever the files are called.
  const r = await blender('mixamo_to_synty.py', [path.join(SRC, 'Characters', 'SK_Chr_Developer_Male_01.fbx'), ANIMS, ...clips.files],
    `${clips.files.length} animations`, { AO_CLIP_NAMES: JSON.stringify(clips.names) });
  if (r.ok && exists(ANIMS)) clipCount = clips.files.length;
  else {
    fs.rmSync(ANIMS, { force: true });
    const keep = exists(path.join(OUT, 'synty_anims.glb'));
    if (keep) { fs.copyFileSync(path.join(OUT, 'synty_anims.glb'), ANIMS); clipCount = previousClips(); }
    note(`The animations could not be converted (${r.ok ? 'no file written' : r.why}); ${keep ? 'kept the ones from the previous build' : 'people will use simple built-in poses'}. Details: ${LOG}`);
  }
} else if (exists(path.join(OUT, 'synty_anims.glb'))) {
  // no clips found this time: keep the animations from the last build
  fs.copyFileSync(path.join(OUT, 'synty_anims.glb'), ANIMS);
  clipCount = previousClips();
}

const characters = CHARACTERS.filter((c) => exists(path.join(TMP, `${c}.gltf`))).length;
if (!characters) fail('No characters were converted. The previous office, if any, is unchanged.', `Details: ${LOG}`);
if (!exists(path.join(TMP, 'office_props.gltf'))) fail('The props were not converted. The previous office, if any, is unchanged.', `Details: ${LOG}`);

// manifest.json is what marks the office as built: it is written last.
fs.writeFileSync(path.join(TMP, 'manifest.json'), JSON.stringify({
  builtAt: new Date().toISOString(), source: SRC, props: props.length, characters, clips: clipCount,
}, null, 1));

// ---------- 5. swap it in ----------
function swap() {
  const old = path.join(PREMIUM_DIR, `models.old-${process.pid}`);
  const had = exists(OUT);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      if (had && !exists(old)) fs.renameSync(OUT, old);
      fs.renameSync(TMP, OUT);
      // the new office is in place; failing to delete the old copy is not a failed build
      try { fs.rmSync(old, { recursive: true, force: true }); } catch {}
      return;
    } catch {
      // Windows: a file still open (e.g. the office server reading it) blocks the rename for a moment
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    }
  }
  // Could not rename: put the old folder back if we moved it, then copy over it (manifest last).
  if (had && exists(old) && !exists(OUT)) { try { fs.renameSync(old, OUT); } catch {} }
  fs.mkdirSync(OUT, { recursive: true });
  fs.rmSync(path.join(OUT, 'manifest.json'), { force: true });
  for (const e of fs.readdirSync(TMP)) {
    if (e !== 'manifest.json') fs.cpSync(path.join(TMP, e), path.join(OUT, e), { recursive: true, force: true });
  }
  if (!clipCount && !exists(path.join(TMP, 'synty_anims.glb'))) fs.rmSync(path.join(OUT, 'synty_anims.glb'), { force: true });
  fs.copyFileSync(path.join(TMP, 'manifest.json'), path.join(OUT, 'manifest.json'));
  cleanup();
  fs.rmSync(old, { recursive: true, force: true });
}
try {
  swap();
} catch (e) {
  fail(`Could not move the new office into ${OUT}: ${e.code ?? e.message}.`, 'Close anything that has files in that folder open (or stop the office with /agent-office:office-stop) and run this again.');
}
cleanup = () => {};
ok(`Premium office built in ${OUT} (${characters} characters, ${props.length} props, ${clipCount} animations)`);

// The unzipped copy is no longer needed (the zip itself stays where it was).
if (!opts.keepPack && exists(PACK_DIR) && (unzipped || !inside(SRC, PACK_DIR))) {
  try { fs.rmSync(PACK_DIR, { recursive: true, force: true }); note(`Removed the unzipped copy of the pack (${PACK_DIR}); use --keep-pack to keep it.`); } catch {}
}
console.log('  Open it with /agent-office:office (it opens the premium office when it is built).');
