import { describe, expect, it } from 'vitest';
import { blankData, reduce, MAX_PROJECTS, MAX_TASKS, type OfficeData } from './reduce';
import type { OfficeEvent, Project, Task } from '../core/types';

const task = (i: number, status: Task['status'] = 'completed'): Task => ({
  id: `task_${i}`, projectId: null, title: `t${i}`, assignee: 'developer', status, progress: 100, dependsOn: [], effort: 0, createdAt: i, source: 'plan',
});
const project = (i: number, status: Project['status'] = 'completed'): Project => ({ id: `prj_${i}`, title: `p${i}`, status, progress: 100, createdAt: i, taskIds: [] });
const run = (s: OfficeData, evs: OfficeEvent[]) => evs.reduce((st, ev) => ({ ...st, ...reduce(st, ev) }), s);

describe('store caps', () => {
  it('keeps at most MAX_TASKS, dropping the oldest finished ones but never running or current tasks', () => {
    let s = blankData();
    s = run(s, [{ type: 'task.upsert', task: task(0, 'running') }, { type: 'task.upsert', task: task(1) }]);
    s = run(s, [{ type: 'agent.patch', id: 'developer', patch: { currentTaskId: 'task_1' } }]);
    s = run(s, Array.from({ length: MAX_TASKS + 50 }, (_, i) => ({ type: 'task.upsert', task: task(i + 2) }) as OfficeEvent));
    expect(Object.keys(s.tasks)).toHaveLength(MAX_TASKS);
    expect(s.tasks.task_0).toBeDefined(); // running
    expect(s.tasks.task_1).toBeDefined(); // an agent's current task
    expect(s.tasks.task_2).toBeUndefined(); // oldest finished
    expect(s.tasks[`task_${MAX_TASKS + 51}`]).toBeDefined(); // newest
  });

  it('updating an existing task does not prune', () => {
    let s = run(blankData(), [{ type: 'task.upsert', task: task(1, 'running') }]);
    s = run(s, [{ type: 'task.upsert', task: { ...task(1), progress: 50 } }]);
    expect(s.tasks.task_1!.progress).toBe(50);
  });

  it('keeps at most MAX_PROJECTS, never the active or a running one', () => {
    let s = run(blankData(), [{ type: 'project.upsert', project: project(0, 'running') }]);
    s = run(s, Array.from({ length: MAX_PROJECTS + 20 }, (_, i) => ({ type: 'project.upsert', project: project(i + 1) }) as OfficeEvent));
    expect(Object.keys(s.projects)).toHaveLength(MAX_PROJECTS);
    expect(s.projects.prj_0).toBeDefined();
    expect(s.activeProjectId).toBe(`prj_${MAX_PROJECTS + 20}`);
    expect(s.projects[s.activeProjectId!]).toBeDefined();
  });

  it('ignores a patch for an unknown agent', () => {
    const s = blankData();
    expect(reduce(s, { type: 'agent.patch', id: 'ghost' as never, patch: { status: 'idle' } })).toEqual({});
  });
});
