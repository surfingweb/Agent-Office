// node --test plugin/premium/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLIPS, clipKey, clipOfFile } from './clips.mjs';
import {
  parseArgs, expandHome, baseName, parseBlenderVersion, versionAtLeast, resolveBlenderPath, newestFirst,
  steamLibraries, blenderCandidates, safeReaddir, skipReason,
} from './lib.mjs';

test('clipKey normalises spaces, dashes and underscores the same way', () => {
  assert.equal(clipKey('Breathing Idle'), 'breathing_idle');
  assert.equal(clipKey('Breathing-Idle'), 'breathing_idle');
  assert.equal(clipKey('breathing_idle'), 'breathing_idle');
  assert.equal(clipKey('  Sitting -_ Talking '), 'sitting_talking');
});

test('clipOfFile picks only the expected clips', () => {
  assert.equal(clipOfFile('Breathing-Idle.fbx'), 'Breathing Idle');
  assert.equal(clipOfFile('breathing_idle.FBX'), 'Breathing Idle');
  assert.equal(clipOfFile('Typing (1).fbx'), 'Typing');
  assert.equal(clipOfFile('Typing_2.fbx'), 'Typing');
  assert.equal(clipOfFile('C:\\Users\\me\\mixamo\\Walking.fbx'), 'Walking');
  assert.equal(clipOfFile('Walking Backwards.fbx'), null);
  assert.equal(clipOfFile('Running Jump.fbx'), null);
  assert.equal(clipOfFile('Walking.zip'), null);
  assert.equal(clipOfFile('SK_Chr_Developer_Male_01.fbx'), null);
  for (const c of CLIPS) assert.equal(clipOfFile(`${c}.fbx`), c);
});

test('parseArgs: flags, booleans and the pack path', () => {
  assert.deepEqual(parseArgs(['pack.zip', '--mixamo', 'clips', '--keep-pack', '--blender', '/b']),
    { pack: 'pack.zip', mixamo: 'clips', blender: '/b', keepPack: true, unknown: [], extra: [] });
  // --keep-pack takes no value: the pack after it is still the pack
  assert.equal(parseArgs(['--keep-pack', 'pack.zip']).pack, 'pack.zip');
  assert.deepEqual(parseArgs(['--what']).unknown, ['--what']);
});

test('parseArgs rejoins an unquoted path with spaces when the joined path exists', () => {
  const real = new Set(['/Users/me/My Downloads/POLYGON Office.zip', '/Users/me/My Clips']);
  const exists = (p) => real.has(p);
  const a = parseArgs(['/Users/me/My', 'Downloads/POLYGON', 'Office.zip', '--mixamo', '/Users/me/My', 'Clips'], exists);
  assert.equal(a.pack, '/Users/me/My Downloads/POLYGON Office.zip');
  assert.equal(a.mixamo, '/Users/me/My Clips');
  // nothing exists: first token, the rest are reported as extra
  const b = parseArgs(['a', 'b']);
  assert.equal(b.pack, 'a');
  assert.deepEqual(b.extra, ['b']);
  // a value-flag followed by the pack (missing mixamo folder): the pack is not swallowed
  assert.equal(parseArgs(['--mixamo', 'nope', 'pack.zip'], (p) => p === 'pack.zip').pack, 'pack.zip');
});

test('expandHome and baseName', () => {
  assert.equal(expandHome('~/x', '/home/u'), '/home/u/x');
  assert.equal(expandHome('~', '/home/u'), '/home/u');
  assert.equal(expandHome('a~/x', '/home/u'), 'a~/x');
  assert.equal(baseName('C:\\a\\b\\file.ts'), 'file.ts');
  assert.equal(baseName('/a/b/file.ts'), 'file.ts');
});

test('Blender version parsing and minimum', () => {
  assert.deepEqual(parseBlenderVersion('Blender 4.2.3 LTS\n\tbuild date: 2024'), { major: 4, minor: 2, patch: 3, text: 'Blender 4.2.3 LTS' });
  assert.equal(parseBlenderVersion('Read prefs: x\nBlender 3.6.0\n').major, 3);
  assert.equal(parseBlenderVersion('Blender 5.0').minor, 0);
  assert.equal(parseBlenderVersion('nothing here'), null);
  assert.equal(versionAtLeast(parseBlenderVersion('Blender 4.2.0')), true);
  assert.equal(versionAtLeast(parseBlenderVersion('Blender 4.1.1')), false);
  assert.equal(versionAtLeast(parseBlenderVersion('Blender 3.6.9')), false);
  assert.equal(versionAtLeast(parseBlenderVersion('Blender 5.0.1')), true);
  assert.equal(versionAtLeast(null), false);
});

test('resolveBlenderPath accepts Blender.app on macOS', () => {
  const mac = { platform: 'darwin', exists: () => false, isDir: () => true };
  assert.equal(resolveBlenderPath('/Applications/Blender.app', mac), '/Applications/Blender.app/Contents/MacOS/Blender');
  assert.equal(resolveBlenderPath('/Applications/Blender.app/', mac), '/Applications/Blender.app/Contents/MacOS/Blender');
  assert.equal(resolveBlenderPath('/Applications/Blender.app/Contents/MacOS/Blender', { platform: 'darwin', isDir: () => false }), '/Applications/Blender.app/Contents/MacOS/Blender');
  const win = { platform: 'win32', isDir: (p) => p === 'C:\\Blender' };
  assert.equal(resolveBlenderPath('C:\\Blender', win), 'C:\\Blender\\blender.exe');
  assert.equal(resolveBlenderPath('C:\\Blender\\blender.exe', win), 'C:\\Blender\\blender.exe');
});

test('newestFirst sorts version folders numerically', () => {
  assert.deepEqual(newestFirst(['Blender 4.2', 'Blender 4.10', 'Blender 3.6', 'Blender 4.1']), ['Blender 4.10', 'Blender 4.2', 'Blender 4.1', 'Blender 3.6']);
});

test('Windows Blender candidates: Program Files, Steam libraries and the Store alias', () => {
  const vdf = '"libraryfolders"\n{\n "0"\n {\n  "path"\t\t"C:\\\\Program Files (x86)\\\\Steam"\n }\n "1"\n {\n  "path"\t\t"D:\\\\SteamLibrary"\n }\n}';
  const tries = blenderCandidates({
    platform: 'win32',
    env: { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' },
    readdir: (d) => (d === 'C:\\Program Files\\Blender Foundation' ? ['Blender 4.1', 'Blender 4.2'] : []),
    readFile: (f) => (f === 'C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf' ? vdf : ''),
  });
  assert.equal(tries[0], 'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe');
  assert.equal(tries[1], 'C:\\Program Files\\Blender Foundation\\Blender 4.1\\blender.exe');
  assert.ok(tries.includes('C:\\Program Files (x86)\\Steam\\steamapps\\common\\Blender\\blender.exe'));
  assert.ok(tries.includes('D:\\SteamLibrary\\steamapps\\common\\Blender\\blender.exe'));
  assert.ok(tries.includes('C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\blender.exe'));
  assert.deepEqual(steamLibraries(vdf), ['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);
});

test('macOS candidates include /Applications and ~/Applications', () => {
  const tries = blenderCandidates({ platform: 'darwin', home: '/Users/me' });
  assert.equal(tries[0], '/Applications/Blender.app/Contents/MacOS/Blender');
  assert.ok(tries.includes('/Users/me/Applications/Blender.app/Contents/MacOS/Blender'));
});

test('safeReaddir skips unreadable folders with a note instead of throwing', () => {
  const denied = Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
  const missing = Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  const fakeFs = { readdirSync: (d) => { if (d === '/Desktop') throw denied; if (d === '/gone') throw missing; return ['a']; } };
  const notes = [];
  const onSkip = (d, e) => notes.push([d, e.code]);
  assert.deepEqual(safeReaddir(fakeFs, '/Desktop', onSkip), []);
  assert.deepEqual(safeReaddir(fakeFs, '/gone', onSkip), []);
  assert.deepEqual(safeReaddir(fakeFs, '/ok', onSkip), ['a']);
  assert.deepEqual(notes, [['/Desktop', 'EPERM']]);
  assert.match(skipReason(denied, 'darwin'), /Privacy/);
});
