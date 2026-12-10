// The Mixamo clips the premium office plays, and the one rule for turning a file or clip name into a key.
// Shared by build.mjs (which files to pick), mixamo_to_synty.py (gets the keys from build.mjs as the clip names)
// and the app (premium-app/src/scene/SyntyAvatar.tsx, which finds clips by key). Node built-ins only.

/** Mixamo's own names for the clips (search these on mixamo.com). */
export const CLIPS = ['Breathing Idle', 'Typing', 'Sitting Idle', 'Sitting Talking', 'Walking', 'Running', 'Talking', 'Waving', 'Drinking', 'Clapping', 'Jumping'];

/** "Breathing-Idle", "breathing_idle", " Breathing  Idle " → "breathing_idle". */
export function clipKey(name) {
  return String(name ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '_').replace(/^_+|_+$/g, '');
}

const KEYS = new Map(CLIPS.map((c) => [clipKey(c), c]));

/**
 * The clip a file holds, or null when it is not one of CLIPS. Exact match after clipKey, so
 * "Walking Backwards.fbx" is not "Walking"; a browser's duplicate suffix ("Typing (1).fbx", "Typing_2.fbx") is allowed.
 */
export function clipOfFile(file) {
  const base = String(file ?? '').split(/[\\/]/).pop() ?? '';
  if (!/\.fbx$/i.test(base)) return null;
  const key = clipKey(base.slice(0, -4).replace(/\s*\(\d+\)\s*$/, '')).replace(/_\d+$/, '');
  return KEYS.get(key) ?? null;
}
