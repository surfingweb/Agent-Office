// Pure helpers for build.mjs: argument parsing, Blender lookup and version checks, safe folder reads.
// No side effects on import, so they can be unit-tested without Blender (node --test plugin/premium/).
import path from 'node:path';

// ---------- arguments ----------

/**
 * A path value is one token, unless the path has spaces and arrived unquoted: then the shortest run of tokens
 * that names something that exists wins. Nothing exists → the first token (the rest go back to the caller).
 */
function takePath(tokens, exists) {
  if (!tokens.length) return { value: null, rest: [] };
  for (let n = 1; n <= tokens.length; n++) {
    const v = tokens.slice(0, n).join(' ');
    if (exists(v)) return { value: v, rest: tokens.slice(n) };
  }
  return { value: tokens[0], rest: tokens.slice(1) };
}

/** node build.mjs [pack] [--mixamo <folder>] [--blender <path>] [--keep-pack] */
export function parseArgs(argv, exists = () => false) {
  const out = { pack: null, mixamo: null, blender: null, keepPack: false, unknown: [], extra: [] };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--keep-pack') { out.keepPack = true; continue; }
    if (a === '--mixamo' || a === '--blender') {
      const group = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) group.push(argv[++i]);
      const { value, rest } = takePath(group, exists);
      out[a.slice(2)] = value;
      positional.push(...rest);
      continue;
    }
    if (a.startsWith('--')) { out.unknown.push(a); continue; }
    positional.push(a);
  }
  if (positional.length) {
    const { value, rest } = takePath(positional, exists);
    out.pack = value;
    out.extra = rest;
  }
  return out;
}

export const expandHome = (p, home) => p.replace(/^~(?=$|[/\\])/, home);

/** Last part of a path, whichever separator it uses. */
export const baseName = (p) => String(p ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '';

// ---------- Blender ----------

export const MIN_BLENDER = [4, 2];

/** "Blender 4.2.3 LTS\n…" → { major: 4, minor: 2, patch: 3, text: 'Blender 4.2.3 LTS' }. Looks at every line. */
export function parseBlenderVersion(output) {
  const m = /Blender\s+(\d+)\.(\d+)(?:\.(\d+))?[^\r\n]*/i.exec(String(output ?? ''));
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: m[3] ? +m[3] : 0, text: m[0].trim() };
}

export function versionAtLeast(v, [major, minor] = MIN_BLENDER) {
  return !!v && (v.major > major || (v.major === major && v.minor >= minor));
}

/**
 * What the user gave as --blender, made into the program to run:
 * a macOS app bundle (Blender.app) → its Contents/MacOS/Blender; a Windows folder → its blender.exe.
 */
export function resolveBlenderPath(p, { platform = process.platform, exists = () => false, isDir = () => false } = {}) {
  if (!p) return p;
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  const trimmed = p.replace(/[\\/]+$/, '');
  if (platform === 'darwin' && (/\.app$/i.test(trimmed) || isDir(trimmed))) {
    const bin = join(trimmed, 'Contents', 'MacOS', 'Blender');
    if (/\.app$/i.test(trimmed) || exists(bin)) return bin;
  }
  if (platform === 'win32' && isDir(trimmed)) return join(trimmed, 'blender.exe');
  if (platform === 'linux' && isDir(trimmed)) return join(trimmed, 'blender');
  return trimmed;
}

/** "Blender 4.10" sorts after "Blender 4.2": newest first. */
export function newestFirst(names) {
  const nums = (s) => (String(s).match(/\d+/g) ?? []).map(Number);
  return [...names].sort((a, b) => {
    const x = nums(a), y = nums(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (y[i] ?? -1) - (x[i] ?? -1);
      if (d) return d;
    }
    return String(b).localeCompare(String(a));
  });
}

/** Steam library folders listed in steamapps/libraryfolders.vdf ("path" "D:\\SteamLibrary"). */
export function steamLibraries(vdf) {
  const out = [];
  for (const m of String(vdf ?? '').matchAll(/"path"\s+"([^"]+)"/g)) out.push(m[1].replace(/\\\\/g, '\\'));
  return out;
}

/**
 * Where Blender is usually installed, best first. `readdir` and `readFile` return [] / '' when a folder or file
 * can't be read. PATH is searched separately (which / where).
 */
export function blenderCandidates({ platform = process.platform, env = process.env, home = '', readdir = () => [], readFile = () => '' } = {}) {
  const tries = [];
  if (platform === 'darwin') {
    tries.push('/Applications/Blender.app/Contents/MacOS/Blender', path.posix.join(home, 'Applications/Blender.app/Contents/MacOS/Blender'));
    // Steam on macOS
    tries.push(path.posix.join(home, 'Library/Application Support/Steam/steamapps/common/Blender/Blender.app/Contents/MacOS/Blender'));
  } else if (platform === 'win32') {
    const j = path.win32.join;
    const pf = env.ProgramFiles || 'C:\\Program Files';
    const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    for (const root of [j(pf, 'Blender Foundation'), j(pf86, 'Blender Foundation')]) {
      for (const d of newestFirst(readdir(root))) tries.push(j(root, d, 'blender.exe'));
    }
    // Steam: the default library, then any other library folder
    const steamRoots = [j(pf86, 'Steam'), j(pf, 'Steam')];
    const libs = new Set(steamRoots);
    for (const s of steamRoots) for (const l of steamLibraries(readFile(j(s, 'steamapps', 'libraryfolders.vdf')))) libs.add(l);
    for (const l of libs) tries.push(j(l, 'steamapps', 'common', 'Blender', 'blender.exe'));
    // Microsoft Store: the app installs under WindowsApps (not readable) and adds this alias
    if (env.LOCALAPPDATA) tries.push(j(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'blender.exe'));
  } else {
    tries.push('/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender', '/var/lib/flatpak/exports/bin/org.blender.Blender',
      path.posix.join(home, '.local/share/flatpak/exports/bin/org.blender.Blender'));
  }
  return tries;
}

// ---------- folders ----------

/** Folders macOS (privacy settings) or Windows may refuse to list. */
export const isDenied = (err) => ['EACCES', 'EPERM'].includes(err?.code);

/** readdirSync that returns [] for a folder it can't read, and tells onSkip why (once per folder). */
export function safeReaddir(fs, dir, onSkip = () => {}, opts) {
  try {
    return fs.readdirSync(dir, opts);
  } catch (err) {
    if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') onSkip(dir, err);
    return [];
  }
}

/** A short, human reason for a skipped folder. */
export function skipReason(err, platform = process.platform) {
  if (isDenied(err)) {
    return platform === 'darwin'
      ? 'macOS did not allow reading it (System Settings → Privacy & Security → Files and Folders, or give the pack\'s path)'
      : 'no permission to read it';
  }
  return err?.code ?? String(err?.message ?? err);
}
