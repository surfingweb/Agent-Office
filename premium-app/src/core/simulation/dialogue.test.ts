import { describe, expect, it } from 'vitest';
import { replyTo } from './dialogue';
import { planProject, BUGS } from './planner';
import { LINES } from './lines';
import { blankData } from '../../store/reduce';
import type { Task } from '../types';

const task = (over: Partial<Task> = {}): Task => ({
  id: 't1', projectId: 'p1', title: 'Build: Login page', assignee: 'developer', status: 'running',
  progress: 40, dependsOn: [], effort: 10, createdAt: 0, source: 'plan', ...over,
});

describe('demo chat (English only)', () => {
  it('reads the intent of an English question and answers from the agent state', () => {
    const s = blankData();
    const t = task();
    s.agents.developer = { ...s.agents.developer, currentTaskId: t.id };
    expect(replyTo('developer', 'What are you doing now?', s, [t]).text).toBe('I\'m working on "Build: Login page". About 40% done.');
    expect(replyTo('developer', 'How far along are you?', s, [t]).text).toBe('"Build: Login page" is 40% done. Finished so far: 0.');
  });

  it('turns "task: ..." into an assign action and pause/resume into actions', () => {
    const s = blankData();
    expect(replyTo('qa', 'task: check the cart', s, []).action).toEqual({ type: 'assign', title: 'check the cart' });
    expect(replyTo('qa', 'pause', s, []).action).toEqual({ type: 'pause' });
    expect(replyTo('qa', 'resume', s, []).action).toEqual({ type: 'resume' });
  });

  it('plans a project in English, picking features from the brief', () => {
    const plan = planProject('an online shop');
    expect(plan.map((t) => t.title)).toContain('UI design: Cart & checkout');
    expect(plan[0].title).toBe('Research: competitors & requirements');
    expect(planProject('something else').map((t) => t.feature).filter(Boolean)).toContain('Settings');
  });

  it('has one English set of lines and bugs', () => {
    expect(LINES.received('Shop')).toBe('New project received: "Shop". Planning it now.');
    expect(BUGS.length).toBeGreaterThan(0);
    expect(BUGS.every((b) => typeof b === 'string')).toBe(true);
  });
});
