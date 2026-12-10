// Which Mixamo clip plays which pose. Names are compared by clipKey from plugin/premium/clips.mjs, the same
// rule build.mjs uses to pick the files and name the clips, so the build and the app always agree.
import { clipKey } from '../../../plugin/premium/clips.mjs';

export type ClipRole = 'type' | 'sit' | 'sitTalk' | 'walk' | 'run' | 'idle' | 'talk' | 'wave' | 'drink' | 'clap' | 'jump';
/** Which clip plays each role: Mixamo names from clips.mjs CLIPS first, then a few other common names. */
export const CLIP_NAMES: Record<ClipRole, string[]> = {
  type: ['Typing'], sit: ['Sitting Idle', 'Sitting'], sitTalk: ['Sitting Talking'], walk: ['Walking', 'Walk'], run: ['Running', 'Run'],
  idle: ['Breathing Idle', 'Idle', 'Standing Idle'], talk: ['Talking'], wave: ['Waving', 'Wave'], drink: ['Drinking'], clap: ['Clapping', 'Clap'], jump: ['Jumping', 'Jump'],
};
/**
 * The clip for each role, by clipKey: an exact match on any of its names first, then (older builds that kept a
 * suffix such as "Typing_(1)") a clip whose key starts with the role's main name.
 */
export function pickClips<C extends { name: string }>(clips: C[]) {
  const out: Partial<Record<ClipRole, C>> = {};
  const keyed = clips.map((c) => ({ c, k: clipKey(c.name) }));
  for (const role of Object.keys(CLIP_NAMES) as ClipRole[]) {
    const names = CLIP_NAMES[role].map(clipKey);
    const main = names[0]!;
    const hit = names.map((n) => keyed.find((x) => x.k === n)).find(Boolean) ?? keyed.find((x) => x.k.startsWith(`${main}_`));
    if (hit) out[role] = hit.c;
  }
  return out;
}
