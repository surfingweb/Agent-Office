import { describe, expect, it } from 'vitest';
import { CLIPS, clipKey, clipOfFile } from '../../../plugin/premium/clips.mjs';
import { CLIP_NAMES, pickClips } from './clipRoles';

describe('clip names: build and app agree', () => {
  it('every role\'s main clip is one the build downloads', () => {
    const keys = new Set(CLIPS.map(clipKey));
    for (const names of Object.values(CLIP_NAMES)) expect(keys.has(clipKey(names[0]!))).toBe(true);
  });

  it('"Breathing-Idle.fbx" works end to end', () => {
    const clip = clipOfFile('Breathing-Idle.fbx'); // build.mjs: which file
    expect(clip).toBe('Breathing Idle');
    const name = clipKey(clip); // the clip name build.mjs hands to mixamo_to_synty.py
    expect(pickClips([{ name }]).idle?.name).toBe(name); // the app finds it
  });

  it('accepts clips named by older builds (spaces → _, any case)', () => {
    const picked = pickClips([{ name: 'Breathing_Idle' }, { name: 'Typing' }, { name: 'Sitting_Idle' }, { name: 'Sitting_Talking' }, { name: 'Walking' }]);
    expect(picked.idle?.name).toBe('Breathing_Idle');
    expect(picked.type?.name).toBe('Typing');
    expect(picked.sit?.name).toBe('Sitting_Idle');
    expect(picked.sitTalk?.name).toBe('Sitting_Talking');
    expect(picked.walk?.name).toBe('Walking');
  });

  it('does not take "Sitting Talking" for the sitting pose', () => {
    expect(pickClips([{ name: 'sitting_talking' }]).sit).toBeUndefined();
  });

  it('accepts a duplicate suffix on the main name', () => {
    expect(pickClips([{ name: 'Typing_(1)' }]).type?.name).toBe('Typing_(1)');
  });
});
