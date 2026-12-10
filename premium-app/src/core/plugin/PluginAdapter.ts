// Live data source for the premium office inside the Agent Office plugin.
// It reads the plugin server's event stream (GET /events, same origin) — the same Claude Code hook
// events the free office shows — or a recorded session (?replay=file.json).
// The main session is the Manager; each sub-agent's tool calls show on its own seat (see team.ts).
//
// Sub-agent tasks are tracked by the spawn's tool_use_id (several can share a seat), per session, the
// same way the free office does it (app/src/live.js): a foreground sub-agent ends at its spawn's
// PostToolUse, a background one (async) at SubagentStop. Anything left over is closed when the turn
// ends, on SessionStart, on reconnect (Snapshot) or after a long silence, so nobody stays "working".
import type { AdapterContext, AgentDataAdapter } from '../adapter';
import type { Agent, AgentId, LogKind, Project, Task } from '../types';
import { uid } from '../types';
import { PROFILES } from '../agents';
import { applyTeam, isVacant, knownSeat, seatFor, type TeamRole } from './team';

/** Severity levels the plugin computes (plugin/office/severity.mjs). */
export type Level = 'info' | 'minor' | 'moderate' | 'major' | 'critical';
const LEVELS: Level[] = ['info', 'minor', 'moderate', 'major', 'critical'];
const isLevel = (s: unknown): s is Level => typeof s === 'string' && (LEVELS as string[]).includes(s);
const rank = (s: Level) => LEVELS.indexOf(s);
/** Older events carry only `level` (info | warn | error). */
const fromLegacy = (level: unknown): Level => (level === 'error' ? 'moderate' : level === 'warn' ? 'minor' : 'info');

interface SeverityPrefs { panicAt: Level; feedMin: Level }

export interface HookEvent {
  hook: string;
  tool?: string;
  input?: Record<string, unknown>;
  prompt?: string;
  agent_type?: string;
  agent_id?: string;
  tool_use_id?: string;
  session_id?: string;
  error?: string;
  is_interrupt?: boolean;
  stderr?: string;
  stderr_severity?: string;
  stderr_level?: string;
  team?: TeamRole[];
  project?: string;
  text?: string;
  /** A level on Log / Service / failure events; a settings object on Settings and Snapshot. */
  severity?: unknown;
  level?: string;
  name?: string;
  state?: string;
  detail?: string;
  agent?: string;
  id?: string;
  key?: string;
  count?: number;
  ts?: number;
  async?: boolean;
  logs?: HookEvent[];
  /** Snapshot (1.9+): what happened before this page connected. */
  history?: HookEvent[];
  /** Snapshot (1.9+): true when `history` holds only what this page missed (a reconnect). */
  resume?: boolean;
  services?: HookEvent[];
  /** Notification: Claude is waiting for the user. */
  message?: string;
  title?: string;
  notification_type?: string;
  /** 'codex' for events from the Codex CLI hook; Claude Code events have none. */
  source?: string;
}

// Claude's Notification types that mean "a person must act now" (the free office's NEEDS_KIND, minus
// the quiet idle prompt)
const WAIT_KIND: Record<string, 'approval' | 'question'> = {
  permission_prompt: 'approval', elicitation_dialog: 'question', elicitation_url_dialog: 'question', agent_needs_input: 'question',
};
const waitKind = (ev: HookEvent) =>
  WAIT_KIND[ev.notification_type ?? ''] ?? (!ev.notification_type && /permission/i.test(ev.message ?? '') ? 'approval' : null);
/** Events that end any wait in their session, and events that show one agent is moving again. */
const SESSION_RESET = new Set(['UserPromptSubmit', 'Stop', 'StopFailure', 'SessionStart', 'SessionEnd']);
const ACTOR_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'SubagentStop']);

/** One running sub-agent (keyed by its spawn's tool_use_id). */
interface OpenTask {
  key: string;
  task: Task;
  seat: AgentId;
  session: string;
  async: boolean;
  /** Claude Code's id for the sub-agent, learned at SubagentStart. */
  agentId?: string;
  /** The spawn came without a tool_use_id: the key is made up, so a later event may match it by session. */
  generatedKey: boolean;
  lastSeen: number;
}

type Outcome = 'ok' | 'error' | 'quiet';

const SPAWN = new Set(['Task', 'Agent']);
/** A sub-agent (or a Manager stuck "working") with no news for this long is let go. */
export const STALE_MS = 20 * 60_000;
const SWEEP_MS = 30_000;
const MAX_SEEN_LOGS = 500;

const short = (s: unknown, n: number) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const firstLine = (s: unknown) => String(s ?? '').split('\n').find((l) => l.trim()) ?? '';
/** Last part of a path, whichever separator it uses. */
export const baseName = (p: unknown) => String(p ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '';
export function describe(tool = '', input: Record<string, unknown> = {}) {
  if (input.file_path) return `${tool} ${baseName(input.file_path)}`;
  if (input.command) return `${tool} ${short(input.command, 60)}`;
  if (input.pattern) return `${tool} "${short(input.pattern, 30)}"`;
  if (input.url) return `${tool} ${short(input.url, 40)}`;
  if (input.query) return `${tool} "${short(input.query, 36)}"`;
  return tool || 'action';
}

export const replayUrl = () => { try { return new URLSearchParams(location.search).get('replay'); } catch { return null; } };

// In render mode (?render=…, frames stepped by hand) a recording plays on the render clock instead of
// real timers, so every video frame shows exactly the events that happened by then.
const RENDER_MODE = (() => { try { return new URLSearchParams(location.search).has('render'); } catch { return false; } })();
const queue: { at: number; fire: () => void }[] = [];
const later: { at: number; fire: () => void }[] = [];
let renderMs = 0, recordedAt = 0;
/** The adapter's clock: real time, or in render mode the recording's own time (so a slow render changes nothing). */
const now = () => (RENDER_MODE ? recordedAt + renderMs : Date.now());
/** A timer on the adapter's clock. Returns a function that cancels it. */
function after(ms: number, fn: () => void): () => void {
  if (!RENDER_MODE) { const h = setTimeout(fn, ms); return () => clearTimeout(h); }
  const entry = { at: renderMs + ms, fire: fn };
  later.push(entry);
  later.sort((a, b) => a.at - b.at);
  return () => { const i = later.indexOf(entry); if (i >= 0) later.splice(i, 1); };
}
/** Called by RenderController with the render time in seconds. */
export function replayAdvance(t: number) {
  renderMs = t * 1000;
  for (;;) {
    const q = queue[0], l = later[0];
    const next = q && q.at <= renderMs && (!l || l.at > renderMs || q.at <= l.at) ? queue : l && l.at <= renderMs ? later : null;
    if (!next) break;
    next.shift()!.fire();
  }
}

export class PluginAdapter implements AgentDataAdapter {
  readonly kind = 'claude-code' as const;
  readonly label = 'Claude Code (Agent Office plugin)';
  readonly isSimulated = false;
  readonly can = { submit: false, assign: false, pause: false, chat: false, speed: false };

  private ctx!: AdapterContext;
  private es: EventSource | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  /** Cancel functions of every pending after() timer; disconnect() runs them. */
  private pending = new Set<() => void>();
  private disposed = false;
  /** Running sub-agents by spawn tool_use_id, in spawn order. */
  private open = new Map<string, OpenTask>();
  /** The current request (project) of each session ('' = events without a session id). */
  private projects = new Map<string, Project>();
  /** Every project not completed yet, by id (an earlier request can still have a background sub-agent). */
  private live = new Map<string, Project>();
  /** Projects whose turn has ended (Stop / StopFailure / interrupt / a newer prompt). */
  private turnEnded = new Set<string>();
  private calm = new Map<AgentId, object>();
  private prefs: SeverityPrefs = { panicAt: 'major', feedMin: 'info' };
  private seenLogs = new Set<string>();
  /** Spawn ids seen in this connection (bounded): a PostToolUse for one of them never guesses another task. */
  private knownIds = new Set<string>();
  private services = new Map<string, string>();
  private lastEventAt = 0;
  onStatus?: (s: 'connecting' | 'open' | 'error') => void;
  onTeam?: () => void;

  connect(ctx: AdapterContext) {
    this.ctx = ctx;
    this.disposed = false;
    ctx.emit({ type: 'reset' });
    this.onStatus?.('connecting');
    this.lastEventAt = now();
    this.later(SWEEP_MS, () => this.sweep());
    const replay = replayUrl();
    if (replay) { void this.replay(replay); return; }
    fetch('/team').then((r) => r.json()).then((j) => { if (!this.disposed && Array.isArray(j.team)) this.team(j.team); }).catch(() => {});
    this.es = new EventSource('/events');
    this.es.onopen = () => this.onStatus?.('open');
    this.es.onerror = () => this.onStatus?.('error');
    this.es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        for (const ev of Array.isArray(data) ? data : [data]) this.handle(ev);
      } catch { /* ignore malformed */ }
    };
  }

  private async replay(file: string) {
    try {
      const rec = await fetch(file).then((r) => r.json());
      if (this.disposed) return;
      recordedAt = Date.parse(rec.recordedAt) || Date.now();
      this.onStatus?.('open');
      // real gaps can be milliseconds; stretch them so people have time to walk
      let at = 0, prev = 0;
      for (const { t, ev } of rec.events as { t: number; ev: HookEvent }[]) {
        const gap = Math.min(Math.max(t - prev, ev.hook === 'PreToolUse' ? 900 : 300), 6000);
        prev = t; at += gap;
        if (RENDER_MODE) queue.push({ at, fire: () => this.handle(ev) });
        else this.timers.push(setTimeout(() => this.handle(ev), at));
      }
    } catch { this.onStatus?.('error'); }
  }

  disconnect() {
    this.disposed = true;
    this.es?.close();
    this.es = null;
    this.timers.forEach(clearTimeout);
    this.timers = [];
    for (const cancel of this.pending) cancel();
    this.pending.clear();
  }

  submitProject() {}
  assignTask() {}
  pauseAgent() {}
  resumeAgent() {}
  async ask(id: AgentId, _text: string) {
    const st = this.ctx.getState();
    const a = st.agents[id];
    if (!a) return 'Nobody sits here.';
    const t = a.currentTaskId ? st.tasks[a.currentTaskId] : null;
    return t ? `I'm ${a.name}. I'm working on "${t.title}" right now. My orders come from Claude Code or Codex in your terminal.` : `I'm ${a.name}. I'm free right now: Claude Code or Codex in your terminal hands out the work.`;
  }

  // ---------- small helpers ----------

  /** A tracked timer: cancelled by disconnect(), a no-op once the adapter is gone. */
  private later(ms: number, fn: () => void) {
    const token = { cancel: () => {} };
    token.cancel = after(ms, () => {
      this.pending.delete(token.cancel);
      if (!this.disposed) fn();
    });
    this.pending.add(token.cancel);
  }

  private team(team: TeamRole[]) {
    const seats = applyTeam(team);
    for (const id of seats) {
      const p = PROFILES[id];
      this.ctx.emit({ type: 'agent.patch', id, patch: { name: p.name, role: p.role, color: p.color, bio: p.bio, vacant: isVacant(id) } });
    }
    this.onTeam?.();
  }

  /** a sub-agent the team file did not list just got a seat: show it */
  private fill(seat: AgentId) {
    const a = this.ctx.getState().agents[seat];
    if (!a?.vacant) return;
    const p = PROFILES[seat];
    this.patch(seat, { name: p.name, role: p.role, color: p.color, bio: p.bio, vacant: false });
    this.onTeam?.();
  }

  private log(agentId: AgentId, kind: LogKind, text: string) {
    this.ctx.emit({ type: 'log', entry: { id: uid('log'), ts: now(), agentId, kind, text } });
  }
  private patch(id: AgentId, patch: Partial<Agent>) { this.ctx.emit({ type: 'agent.patch', id, patch }); }
  private say(from: AgentId, text: string, to: AgentId | 'all' | 'user' = 'all') {
    this.ctx.emit({ type: 'message', message: { id: uid('msg'), ts: now(), from, to, text, channel: 'team' } });
  }
  /** Patch an agent after a pause, unless something newer happened to it meanwhile. */
  private settle(id: AgentId, ms: number, patch: Partial<Agent> | (() => Partial<Agent>)) {
    const token = {};
    this.calm.set(id, token);
    this.later(ms, () => { if (this.calm.get(id) === token) this.patch(id, typeof patch === 'function' ? patch() : patch); });
  }

  private plain(o: OpenTask): Task { return { ...o.task }; }
  private seatTasks(seat: AgentId) { return [...this.open.values()].filter((o) => o.seat === seat); }
  private sameSession(ev: HookEvent) { return (o: OpenTask) => !ev.session_id || !o.session || o.session === ev.session_id; }
  private lastOpen(ev: HookEvent, keep: (o: OpenTask) => boolean = () => true) {
    return [...this.open.values()].filter(this.sameSession(ev)).filter(keep).at(-1);
  }
  /** Who did this? agent_type when it is there; otherwise the running foreground sub-agent, else the Manager. */
  private actor(ev: HookEvent): AgentId {
    if (ev.agent_type) return seatFor(ev.agent_type);
    return this.lastOpen(ev, (o) => !o.async)?.seat ?? 'manager';
  }
  private touch(seat: AgentId) { const t = now(); for (const o of this.open.values()) if (o.seat === seat) o.lastSeen = t; }
  private managerBusy() {
    for (const p of this.projects.values()) if (this.live.has(p.id) && !this.turnEnded.has(p.id)) return true;
    return false;
  }
  /** What an agent goes back to after a red flash. */
  private calmStatus(id: AgentId): Partial<Agent> {
    return { status: this.seatTasks(id).length || (id === 'manager' && this.managerBusy()) ? 'working' : 'idle' };
  }

  // ---------- tasks and projects ----------

  private emitProject(p: Project) { this.ctx.emit({ type: 'project.upsert', project: { ...p, taskIds: [...p.taskIds] } }); }

  private finish(o: OpenTask, outcome: Outcome, why = '') {
    if (!this.open.delete(o.key)) return;
    const seat = o.seat;
    const t = o.task;
    const status = outcome === 'error' ? 'error' : 'completed';
    this.ctx.emit({ type: 'task.upsert', task: { ...t, status, progress: outcome === 'quiet' ? t.progress : 100, completedAt: now(), ...(why ? { result: why } : {}) } });
    const rest = this.seatTasks(seat);
    if (rest.length) {
      // another sub-agent still works at this seat: show its task
      this.patch(seat, { status: 'working', currentTaskId: rest.at(-1)!.task.id });
    } else if (outcome === 'ok') {
      this.patch(seat, { status: 'completed', currentTaskId: null, place: 'desk' });
      // after a finished job: a coffee, then back to the desk
      this.settle(seat, 2500, { status: 'idle', place: 'coffee' });
    } else if (outcome === 'error') {
      this.patch(seat, { status: 'error', currentTaskId: null, place: 'desk' });
      this.settle(seat, 6000, () => this.calmStatus(seat));
    } else {
      this.calm.delete(seat);
      this.patch(seat, { status: 'idle', currentTaskId: null });
    }
    if (outcome === 'ok') {
      this.log(seat, 'result', `Done: ${t.title}`);
      this.say(seat, `Done: ${t.title} ✅`, 'manager');
    } else if (outcome === 'error') {
      this.log(seat, 'error', `Failed: ${t.title}${why ? ` (${why})` : ''}`);
      this.say(seat, `I hit a problem on "${t.title}".`, 'manager');
    } else {
      this.log(seat, 'status', `${why || 'Stopped'}: ${t.title}`);
    }
    if (t.projectId) this.projectProgress(t.projectId);
  }

  /** Close every open task that matches (e.g. a session's foreground leftovers when its turn ends). */
  private closeWhere(keep: (o: OpenTask) => boolean, why: string) {
    for (const o of [...this.open.values()]) if (keep(o)) this.finish(o, 'quiet', why);
  }

  /** A project's progress; it completes once its turn has ended and none of its sub-agents is left. */
  private projectProgress(id: string) {
    const p = this.live.get(id);
    if (!p) return;
    const running = [...this.open.values()].filter((o) => o.task.projectId === id).length;
    if (this.turnEnded.has(id) && !running) {
      p.status = 'completed'; p.progress = 100; p.completedAt = now();
      this.live.delete(id);
      this.turnEnded.delete(id);
    } else if (p.taskIds.length) {
      p.progress = Math.min(95, Math.round((100 * (p.taskIds.length - running)) / p.taskIds.length));
    }
    this.emitProject(p);
  }

  /** The main turn of a session ended (normally, by error, by Esc or because a new prompt came). */
  private endTurn(ev: HookEvent, why: string) {
    // foreground sub-agents cannot outlive the turn; background ones keep going until SubagentStop
    this.closeWhere((o) => !o.async && this.sameSession(ev)(o), why);
    const p = this.projects.get(ev.session_id ?? '');
    if (!p || !this.live.has(p.id)) return;
    this.turnEnded.add(p.id);
    this.projectProgress(p.id);
  }

  private spawn(ev: HookEvent, src: 'claude' | 'codex') {
    const key = ev.tool_use_id || uid('spawn');
    if (this.open.has(key)) return; // the same spawn reported twice
    if (ev.tool_use_id) {
      this.knownIds.add(ev.tool_use_id);
      if (this.knownIds.size > 1000) this.knownIds.delete(this.knownIds.values().next().value!);
    }
    const session = ev.session_id ?? '';
    // Claude Code runs a general-purpose agent when no type is given (same default as the free office)
    const seat = seatFor(String(ev.input?.subagent_type ?? '') || 'general-purpose');
    this.fill(seat);
    this.mark(seat, src);
    this.mark('manager', src);
    const boss = ev.agent_type ? seatFor(ev.agent_type) : 'manager';
    const title = short(ev.input?.description ?? ev.input?.prompt, 70) || 'Sub-agent task';
    const project = this.projects.get(session) ?? null;
    const task: Task = {
      id: uid('task'), projectId: project?.id ?? null, title, assignee: seat, status: 'running', progress: 10,
      dependsOn: [], effort: 0, createdAt: now(), startedAt: now(), source: 'plan',
    };
    this.open.set(key, { key, task, seat, session, async: false, generatedKey: !ev.tool_use_id, lastSeen: now() });
    if (project) {
      project.taskIds.push(task.id);
      // a sub-agent spawned after the turn ended (e.g. a background one reporting back) reopens the project
      if (!this.live.has(project.id)) { project.status = 'running'; delete project.completedAt; this.live.set(project.id, project); }
      this.projectProgress(project.id);
    }
    this.ctx.emit({ type: 'task.upsert', task: { ...task } });
    this.calm.delete(seat);
    this.patch(seat, { status: 'working', currentTaskId: task.id, place: 'desk' });
    if (boss !== seat) this.patch(boss, { status: 'working' });
    this.say(boss, `${PROFILES[seat].name}, ${title}`, seat);
    this.log(boss, 'task', `→ ${PROFILES[seat].name}: ${title}`);
  }

  /** A log line with a severity: shown in the feed (unless below feedMin), red flash from panicAt up. */
  private alert(who: AgentId, sev: Level, text: string) {
    if (rank(sev) < rank(this.prefs.feedMin)) return;
    this.log(who, rank(sev) >= rank('moderate') ? 'error' : 'status', text);
    if (rank(sev) >= rank(this.prefs.panicAt)) {
      this.patch(who, { status: 'error' });
      this.settle(who, 4000, () => this.calmStatus(who));
    }
  }

  private setPrefs(s: unknown) {
    if (!s || typeof s !== 'object') return;
    const o = s as Record<string, unknown>;
    if (isLevel(o.panicAt)) this.prefs.panicAt = o.panicAt;
    if (isLevel(o.feedMin)) this.prefs.feedMin = o.feedMin;
  }

  /** False if this exact log line was shown already (the server repeats its recent lines on every reconnect). */
  private firstSight(ev: HookEvent) {
    const k = JSON.stringify([ev.source, ev.agent, ev.key, ev.count, ev.text, ev.ts]);
    if (this.seenLogs.has(k)) return false;
    this.seenLogs.add(k);
    if (this.seenLogs.size > MAX_SEEN_LOGS) this.seenLogs.delete(this.seenLogs.values().next().value!);
    return true;
  }

  private logEvent(ev: HookEvent) {
    if (!this.firstSight(ev)) return;
    const who = knownSeat(ev.agent) ?? 'manager';
    const sev = isLevel(ev.severity) ? ev.severity : fromLegacy(ev.level);
    this.alert(who, sev, short(ev.text, 110));
  }

  private serviceEvent(ev: HookEvent) {
    const id = ev.id ?? ev.name ?? '';
    if (this.services.get(id) === ev.state) return; // nothing new (e.g. the same list again after a reconnect)
    this.services.set(id, ev.state ?? '');
    const who = knownSeat(ev.agent) ?? 'manager';
    // the watcher computes the level; older events only have the state
    const sev = isLevel(ev.severity) ? ev.severity : ev.state && ev.state !== 'up' ? 'moderate' : 'info';
    this.alert(who, sev, `${ev.name ?? id}: ${ev.state ?? '?'}${ev.detail && ev.state !== 'up' ? ` (${short(ev.detail, 60)})` : ''}`);
  }

  /** Lets go of sub-agents (and a Manager) that have not been heard from in a long time. */
  private sweep() {
    const t = now();
    this.closeWhere((o) => t - o.lastSeen > STALE_MS, 'No news for a long time');
    if (t - this.lastEventAt > STALE_MS) {
      const m = this.ctx.getState().agents.manager;
      if (m && (m.status === 'working' || m.status === 'thinking')) this.patch('manager', { status: 'idle' });
    }
    this.later(SWEEP_MS, () => this.sweep());
  }

  // Which tool each seat last worked for. The CLAUDE / CODEX tag is sent only once Codex has been
  // seen, so a Claude-only office looks exactly as before.
  private sources = new Map<AgentId, 'claude' | 'codex'>();
  private codexSeen = false;
  private mark(id: AgentId, src: 'claude' | 'codex') {
    const changed = this.sources.get(id) !== src;
    this.sources.set(id, src);
    if (this.codexSeen && changed) this.patch(id, { source: src });
  }
  private noteSource(ev: HookEvent) {
    if (ev.source !== 'codex' || this.codexSeen) return;
    this.codexSeen = true;
    for (const [id, s] of this.sources) this.patch(id, { source: s });
  }

  // ---------- waiting for the user ----------
  // seat -> session it waits in; session -> seat of its newest tool call (the one a permission prompt blocks)
  private waits = new Map<AgentId, string>();
  private lastToolSeat = new Map<string, AgentId>();
  private wait(seat: AgentId, session: string, kind: 'approval' | 'question', text: string, at = now()) {
    this.waits.set(seat, session);
    this.patch(seat, { needs: { kind, text, at } });
  }
  private unwait(seat: AgentId) {
    if (!this.waits.delete(seat)) return;
    this.patch(seat, { needs: null });
  }
  private clearWaits(ev: HookEvent) {
    if (!this.waits.size) return;
    const session = ev.session_id ?? '';
    if (SESSION_RESET.has(ev.hook)) {
      for (const [seat, s] of [...this.waits]) if (!session || !s || s === session) this.unwait(seat);
    } else if (ACTOR_EVENTS.has(ev.hook)) {
      const who = ev.hook === 'SubagentStop' ? (ev.agent_type ? seatFor(ev.agent_type) : undefined) : this.actor(ev);
      if (who && this.waits.get(who) !== undefined && (!session || !this.waits.get(who) || this.waits.get(who) === session)) this.unwait(who);
    }
  }
  /** After a reload: who was still waiting when the page opened (from the server's history). */
  private restoreWaits(history: HookEvent[]) {
    const open = new Map<string, { seat: AgentId; kind: 'approval' | 'question'; text: string; at: number } | null>();
    const lastSeat = new Map<string, AgentId>();
    for (const e of history) {
      const s = e.session_id ?? '';
      if (e.hook === 'PreToolUse' && !SPAWN.has(e.tool ?? '')) lastSeat.set(s, e.agent_type ? seatFor(e.agent_type) : 'manager');
      if (e.hook === 'Notification') {
        const kind = waitKind(e);
        if (kind) open.set(s, { seat: lastSeat.get(s) ?? 'manager', kind, text: short(e.message || e.title || '', 120), at: e.ts ?? now() });
      } else if (SESSION_RESET.has(e.hook) || ACTOR_EVENTS.has(e.hook)) open.set(s, null);
    }
    for (const [session, w] of open) if (w) this.wait(w.seat, session, w.kind, w.text, w.at);
  }

  // ---------- events ----------

  /** Public for tests and recordings: one hook event from the plugin server. */
  handle(ev: HookEvent) {
    if (this.disposed || !ev || typeof ev.hook !== 'string') return;
    const tool = ev.tool ?? '';
    const src = ev.source === 'codex' ? 'codex' : 'claude';
    const session = ev.session_id ?? '';
    this.noteSource(ev);
    // only Claude Code / Codex session events count as activity (not log watchers or settings)
    if (!['Snapshot', 'Settings', 'Team', 'Log', 'Service'].includes(ev.hook)) this.lastEventAt = now();
    if (ev.hook !== 'Notification') this.clearWaits(ev);
    switch (ev.hook) {
      case 'Snapshot': {
        // sent on every (re)connect: whatever was running may have ended while we were away
        this.closeWhere(() => true, 'Lost track (reconnected)');
        this.setPrefs(ev.severity);
        if (Array.isArray(ev.team)) this.team(ev.team);
        for (const sv of ev.services ?? []) this.serviceEvent(sv);
        // servers before 1.9 send recent logs; 1.9+ sends its history (logs included)
        const history = Array.isArray(ev.history) ? ev.history.filter((e) => e && typeof e === 'object') : [];
        const logs = [...(ev.logs ?? []), ...history.filter((e) => e.hook === 'Log')];
        for (const l of logs.slice(-15)) this.logEvent(l);
        if (ev.resume) {
          // a reconnect: the waits we know stand; the missed events can open or end them
          for (const e of history) {
            if (e.hook === 'Notification') this.handle(e);
            else this.clearWaits(e);
            if (e.hook === 'Log') this.logEvent(e);
          }
          return;
        }
        for (const seat of [...this.waits.keys()]) this.unwait(seat);
        this.restoreWaits(history);
        return;
      }
      case 'Notification': {
        const kind = waitKind(ev);
        if (!kind) return; // the quiet "your turn" and other notices: nothing to show here
        const seat = this.lastToolSeat.get(session) ?? this.actor(ev);
        this.fill(seat);
        const text = short(ev.message || ev.title || '', 120);
        this.wait(seat, session, kind, text);
        this.log(seat, 'status', `Waiting for you: ${text || (kind === 'approval' ? 'approval' : 'a question')}`);
        return;
      }
      case 'Team':
        if (Array.isArray(ev.team)) this.team(ev.team);
        return;
      case 'Settings':
        this.setPrefs(ev.severity);
        return;
      case 'SessionStart':
        // this session (re)starts: its sub-agents are gone; other sessions may still be working
        this.closeWhere(this.sameSession(ev), 'Session restarted');
        this.mark('manager', src);
        this.calm.delete('manager');
        this.patch('manager', { status: 'idle', place: 'desk' });
        this.log('manager', 'status', 'Session started');
        return;
      case 'SessionEnd':
        this.closeWhere(this.sameSession(ev), 'Session closed');
        this.endTurn(ev, 'Session closed');
        this.patch('manager', { status: 'idle' });
        this.log('manager', 'status', 'Session closed');
        return;
      case 'UserPromptSubmit': {
        // a background sub-agent reporting back arrives as a prompt; it is not a new request
        if (/^\s*<(task-notification|agent-message)\b/.test(ev.prompt ?? '')) { this.log('manager', 'status', 'A sub-agent reported back'); return; }
        // a new prompt means the last turn is over (e.g. after Esc, which sends no Stop)
        this.endTurn(ev, 'Ended with the last request');
        const title = short(ev.prompt, 90) || 'New request';
        this.mark('manager', src);
        const project: Project = { id: uid('prj'), title, status: 'running', progress: 0, createdAt: now(), taskIds: [] };
        this.projects.set(session, project);
        this.live.set(project.id, project);
        this.emitProject(project);
        this.ctx.emit({ type: 'message', message: { id: uid('msg'), ts: now(), from: 'user', to: 'manager', text: title, channel: 'team' } });
        this.calm.delete('manager');
        this.patch('manager', { status: 'thinking', place: 'desk' });
        this.log('manager', 'task', `Request: ${title}`);
        return;
      }
      case 'SubagentStart': {
        if (!ev.agent_type) return;
        const seat = seatFor(ev.agent_type);
        this.fill(seat);
        this.mark(seat, src);
        // remember Claude Code's id for it, so its SubagentStop closes this very task
        const o = ev.agent_id ? [...this.open.values()].find((x) => x.seat === seat && !x.agentId && this.sameSession(ev)(x)) : undefined;
        if (o) o.agentId = ev.agent_id;
        this.touch(seat);
        this.calm.delete(seat);
        this.patch(seat, { status: 'working', place: 'desk' });
        return;
      }
      case 'PreToolUse': {
        if (SPAWN.has(tool)) { this.spawn(ev, src); return; }
        const who = this.actor(ev);
        this.lastToolSeat.set(session, who);
        this.fill(who);
        this.mark(who, src);
        this.touch(who);
        const o = this.seatTasks(who).at(-1);
        if (o) {
          o.task.progress = Math.min(92, o.task.progress + 9);
          this.ctx.emit({ type: 'task.upsert', task: this.plain(o) });
        }
        this.calm.delete(who);
        this.patch(who, { status: 'working', place: 'desk' });
        this.log(who, 'action', describe(tool, ev.input));
        return;
      }
      case 'PostToolUse': {
        if (SPAWN.has(tool)) {
          const o = ev.tool_use_id ? this.open.get(ev.tool_use_id) : undefined;
          if (ev.async) {
            // launched in the background: it keeps working and ends with SubagentStop
            if (o) { o.async = true; o.lastSeen = now(); this.log('manager', 'status', `${PROFILES[o.seat].name} works in the background: ${o.task.title}`); }
            return;
          }
          // no id match: the last foreground spawn of this session that had no id of its own (older events),
          // preferring the same sub-agent type. A known id that is not open was already closed (e.g. on reconnect).
          const type = String(ev.input?.subagent_type ?? '');
          const guess = (x: OpenTask) => !x.async && x.generatedKey && (!ev.tool_use_id || !this.knownIds.has(ev.tool_use_id));
          const done = o ?? (type ? this.lastOpen(ev, (x) => guess(x) && x.seat === seatFor(type)) : undefined) ?? this.lastOpen(ev, guess);
          if (done) this.finish(done, 'ok');
          return;
        }
        const who = this.actor(ev);
        this.touch(who);
        if (ev.stderr) {
          const sev = isLevel(ev.stderr_severity) ? ev.stderr_severity : fromLegacy(ev.stderr_level ?? 'warn');
          this.alert(who, sev, `stderr: ${short(ev.stderr, 100)}`);
        }
        return;
      }
      case 'PostToolUseFailure': {
        // a sub-agent that failed or was interrupted is no longer running: forget it first,
        // or later main-thread tool calls would be credited to it
        const o = SPAWN.has(tool) && ev.tool_use_id ? this.open.get(ev.tool_use_id) : undefined;
        if (ev.is_interrupt) {
          // Esc: not an error. Claude Code sends no Stop after it, so the turn ends here.
          if (o) this.finish(o, 'quiet', 'Interrupted');
          const who = this.actor(ev);
          if (!this.seatTasks(who).length) { this.calm.delete(who); this.patch(who, { status: 'idle' }); }
          if (!this.lastOpen(ev, (x) => !x.async)) {
            this.endTurn(ev, 'Interrupted');
            this.calm.delete('manager');
            this.patch('manager', { status: 'idle' });
            this.log('manager', 'status', 'Interrupted');
          }
          return;
        }
        const err = short(firstLine(ev.error), 90);
        if (o) {
          this.finish(o, 'error', err || `${tool} failed`);
          return;
        }
        const who = this.actor(ev);
        const sev = isLevel(ev.severity) ? ev.severity : tool === 'Bash' ? 'major' : 'moderate';
        this.log(who, rank(sev) >= rank('moderate') ? 'error' : 'status', `${tool} failed${err ? `: ${err}` : ''}`);
        if (rank(sev) >= rank('moderate')) {
          this.patch(who, { status: 'error' });
          this.settle(who, 4000, () => this.calmStatus(who));
        }
        return;
      }
      case 'SubagentStop': {
        const seat = ev.agent_type ? seatFor(ev.agent_type) : this.lastOpen(ev)?.seat;
        if (!seat) return;
        // a background sub-agent finishes here (a foreground one finishes at its PostToolUse)
        const mine = [...this.open.values()].filter((x) => x.seat === seat && x.async && this.sameSession(ev)(x));
        const o = mine.find((x) => ev.agent_id && x.agentId === ev.agent_id) ?? mine[0];
        if (o) { this.finish(o, 'ok'); return; }
        // its task is closed, or closes at PostToolUse: just make sure nobody is left "working"
        if (seat !== 'manager' && !this.seatTasks(seat).length) this.settle(seat, 800, () => this.calmStatus(seat));
        return;
      }
      case 'Stop':
        if (ev.is_interrupt) {
          // Codex: the turn was interrupted
          this.endTurn(ev, 'Interrupted');
          this.calm.delete('manager');
          this.patch('manager', { status: 'idle' });
          this.log('manager', 'status', 'Interrupted');
          return;
        }
        this.endTurn(ev, 'Ended with the turn');
        this.calm.delete('manager');
        this.patch('manager', { status: 'completed' });
        this.log('manager', 'result', 'Answer ready');
        this.settle('manager', 3000, () => this.calmStatus('manager'));
        return;
      case 'StopFailure': {
        // the turn ended on an API error: the Manager shows it instead of "thinking" forever
        this.endTurn(ev, 'Ended with an error');
        const err = short(firstLine(ev.error), 80) || 'API error';
        this.calm.delete('manager');
        this.patch('manager', { status: 'error' });
        this.log('manager', 'error', `Answer failed: ${err}`);
        this.say('manager', `I could not finish: ${err}`, 'user');
        this.settle('manager', 10_000, () => this.calmStatus('manager'));
        return;
      }
      case 'Log':
        this.logEvent(ev);
        return;
      case 'Service':
        this.serviceEvent(ev);
        return;
    }
  }
}
