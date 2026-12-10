// The store's event reducer, kept free of React and the browser so it can be tested on its own.
// Lists are capped: finished tasks and projects are dropped oldest first, so a long session does not grow forever.
import type { Agent, AgentId, LogEntry, Message, OfficeEvent, Project, Task } from '../core/types';
import { initialAgents } from '../core/agents';

export const MAX_LOGS = 500;
export const MAX_MESSAGES = 400;
export const MAX_TASKS = 200;
export const MAX_PROJECTS = 50;

export interface OfficeData {
  agents: Record<AgentId, Agent>;
  tasks: Record<string, Task>;
  projects: Record<string, Project>;
  messages: Message[];
  logs: LogEntry[];
  activeProjectId: string | null;
}

export const blankData = (): OfficeData => ({ agents: initialAgents(), tasks: {}, projects: {}, messages: [], logs: [], activeProjectId: null });

const finished = (t: Task) => t.status === 'completed' || t.status === 'error';

/**
 * Drops the oldest finished tasks until at most `max` are left. Running, queued and paused tasks and the ones
 * in `keep` (an agent's current task) always stay. Mutates and returns `tasks` (a fresh copy made by the caller).
 */
export function pruneTasks(tasks: Record<string, Task>, keep: Set<string>, max = MAX_TASKS) {
  let extra = Object.keys(tasks).length - max;
  if (extra <= 0) return tasks;
  // object keys keep insertion order: oldest first
  for (const id of Object.keys(tasks)) {
    if (extra <= 0) break;
    const t = tasks[id];
    if (t && finished(t) && !keep.has(id)) { delete tasks[id]; extra--; }
  }
  return tasks;
}

/** Drops the oldest completed projects until at most `max` are left; the active one always stays. */
export function pruneProjects(projects: Record<string, Project>, activeId: string | null, max = MAX_PROJECTS) {
  let extra = Object.keys(projects).length - max;
  if (extra <= 0) return projects;
  for (const id of Object.keys(projects)) {
    if (extra <= 0) break;
    if (id !== activeId && projects[id]?.status === 'completed') { delete projects[id]; extra--; }
  }
  return projects;
}

/** The part of the state one event changes. */
export function reduce(s: OfficeData, ev: OfficeEvent): Partial<OfficeData> {
  switch (ev.type) {
    case 'reset':
      return blankData();
    case 'agent.patch': {
      const prev = s.agents[ev.id];
      if (!prev) return {};
      return { agents: { ...s.agents, [ev.id]: { ...prev, ...ev.patch } } };
    }
    case 'task.upsert': {
      const isNew = !(ev.task.id in s.tasks);
      const tasks = { ...s.tasks, [ev.task.id]: ev.task };
      if (!isNew) return { tasks };
      const keep = new Set<string>();
      for (const a of Object.values(s.agents)) if (a.currentTaskId) keep.add(a.currentTaskId);
      keep.add(ev.task.id);
      return { tasks: pruneTasks(tasks, keep) };
    }
    case 'project.upsert': {
      // a new project becomes the active one; an update to an older one (e.g. it completes later) does not
      const isNew = !(ev.project.id in s.projects);
      const activeProjectId = isNew || !s.activeProjectId ? ev.project.id : s.activeProjectId;
      const projects = { ...s.projects, [ev.project.id]: ev.project };
      return { projects: pruneProjects(projects, activeProjectId), activeProjectId };
    }
    case 'message':
      return { messages: [...s.messages, ev.message].slice(-MAX_MESSAGES) };
    case 'log':
      return { logs: [...s.logs, ev.entry].slice(-MAX_LOGS) };
  }
  return {};
}
