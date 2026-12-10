import { create } from 'zustand';
import { personName, crewFor, setCustomLooks } from './crew.js';
import { str, num } from './safe.js';
import { tr, LOCALE } from './i18n.js';
import { buildLayout, kindOf, KIND_COLOR, prettyName } from './layout.js';
import { findPath } from './pathfinding.js';
import { skyFor } from './sun.js';
import { alarmSound, chimeSound } from './sound.js';
import { clock, now } from './clock.js';
import { rank, maxSev, bump, normalize, serviceSeverity, mergeSettings, loadLocalSettings, saveLocalSettings, atLeast, LEVELS } from './severity.js';

// Positions change every frame, so they live here rather than in the store (grid coordinates).
export const positions = {};

export const DEFAULT_TEAM = [
  { id: 'backend', name: 'Backend', kind: 'backend' },
  { id: 'frontend', name: 'Frontend', kind: 'frontend' },
  { id: 'devops', name: 'DevOps', kind: 'devops' },
];
const EXTRA = ['#14b8a6', '#f59e0b', '#8b5cf6', '#ef4444', '#22c55e', '#06b6d4'];
export const BAD = new Set(['down', 'unhealthy', 'restarting']);
const QUIET_MS = 120_000; // an error quiet for 2 minutes starts to lose severity
const DECAY_STEP_MS = 20_000; // then one level every 20 seconds
const PANIC_MS = 7000;
export const REMOVED_MS = 20_000; // how long a removed service stays listed

// A Service event with safe field types, or null when it has neither id nor name.
const agentId = (v) => str(v).split(':').pop();
function cleanService(ev) {
  if (!ev || typeof ev !== 'object') return null;
  const name = str(ev.name) || str(ev.id);
  const id = str(ev.id) || name;
  if (!id) return null;
  return {
    ...ev, id, name,
    agent: agentId(ev.agent) || 'devops',
    state: str(ev.state) || 'unknown',
    kind: str(ev.kind),
    detail: str(ev.detail),
    restarts: num(ev.restarts, 0),
    exitCode: num(ev.exitCode),
  };
}
// States that are only ever shown sitting at one's own desk. An agent who is somewhere else
// (lounge, couch, coffee) and gets one of these walks to the desk first, so nobody ends up
// typing on a chair that is not there.
const DESK_STATES = new Set(['working', 'thinking']);

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
// Team entries come from the project config: drop entries without an id, coerce the rest.
export const normTeam = (team) => (Array.isArray(team) ? team : [])
  .filter((r) => r && typeof r === 'object' && str(r.id).trim())
  .map((r, i) => {
    const id = str(r.id).trim();
    const kind = str(r.kind) || kindOf(id);
    const color = HEX.test(str(r.color)) ? r.color : KIND_COLOR[kind] || EXTRA[i % EXTRA.length];
    return { ...r, id, kind, name: str(r.name) || prettyName(id), color };
  });

// Fields of an agent that follow its team entry (name and look may come from the config).
const fromDef = (def) => ({ name: personName(def.id), title: def.name, color: def.color, kind: def.kind, look: crewFor(def.id) });

function makeAgent(def, L, index, inLounge) {
  const deskId = def.id === 'manager' ? 'manager' : (L.desks[def.id] ? def.id : null);
  const spots = L.lounge.spots;
  const start = def.spawn ?? (inLounge && def.id !== 'manager' ? spots[index % spots.length] : L.desks[deskId]?.seat ?? spots[0]);
  positions[def.id] = { x: start[0], z: start[1], rot: Math.PI };
  const atDesk = !def.spawn && !(inLounge && def.id !== 'manager') && !!L.desks[deskId];
  return {
    id: def.id, ...fromDef(def), role: def.role ?? def.kind,
    deskId, index,
    state: inLounge && def.id !== 'manager' ? 'idle' : 'working',
    task: inLounge ? '' : tr('Starting work'),
    bubble: '', bubbleUntil: 0, bubbleKind: '',
    path: [], pathId: 0, after: null,
    dest: atDesk ? 'desk' : 'lounge', // where the agent is, or is walking to: 'desk' | 'lounge' | 'couch' | 'spot'
    activeAt: 0, // last time live work was seen for this agent (see live.js finishSub)
    log: [], alarm: null, down: null, errors: 0, resume: null, calmState: 'idle', sev: 'info',
    needs: null, // { kind: 'approval' | 'question' | 'input', text, at, session } — Claude is waiting for you
    files: [], // recently touched files, newest first: { name, path, tool, time }
    tools: {}, // tool name -> calls seen
    changed: {}, // files this agent wrote or edited: path -> true (for the stats)
    seenAt: 0, // time of this agent's last live event (see activity.js: "no activity for …")
  };
}

function agentsFor(team, L, inLounge) {
  const defs = [{ id: 'manager', name: 'Manager', kind: 'manager', color: '#e0a03a', role: tr('Main Claude') }, ...team];
  return Object.fromEntries(defs.map((d, i) => [d.id, makeAgent(d, L, i, inLounge)]));
}

// Day / Night look, remembered between visits. Older versions saved the visitor's location; drop it.
const THEME_KEY = 'agent-office-theme';
const savedTheme = (() => { try { localStorage.removeItem('agent-office-location'); return localStorage.getItem(THEME_KEY) === 'night' ? 'night' : 'day'; } catch { return 'day'; } })();

// Opened from an office server (not the Vite dev server, a file or a recording): start in Live,
// because the server is right there. ?mode=sim or ?mode=live picks one explicitly.
export function startModeFor(loc, replayGlobal) {
  try {
    const q = new URLSearchParams(loc.search);
    const forced = q.get('mode');
    if (forced === 'sim' || forced === 'live') return forced;
    const served = !(loc.port === '5173' || loc.protocol === 'file:');
    return served && !(q.get('replay') || replayGlobal) ? 'live' : 'sim';
  } catch { return 'sim'; }
}
export const START_MODE = startModeFor(typeof location !== 'undefined' ? location : { search: '', protocol: 'file:' },
  typeof window !== 'undefined' ? window.__AO_REPLAY : null);

// Small UI preferences remembered in this browser
const PREF = 'agent-office-ui';
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREF) || '{}') || {}; } catch { return {}; } };
const savePrefs = (p) => { try { localStorage.setItem(PREF, JSON.stringify({ ...loadPrefs(), ...p })); } catch {} };
const prefs = loadPrefs();
const TABS = ['team', 'events', 'services'];

const FEED_MAX = 400;
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'apply_patch']);
const MARKS_MAX = 6000;
// Day/Night and the chime are shared by every office on this computer (the server keeps them in
// its run folder); localStorage is only per office, because each office has its own port.
let prefsBase = null; // the office server's address, once known
export function setPrefsBase(base) { prefsBase = base; }
function sharePrefs(p) {
  if (!prefsBase) return;
  fetch(`${prefsBase}/prefs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p) }).catch(() => {});
}
export function applySharedPrefs(p) {
  if (!p || typeof p !== 'object') return;
  const s = useOffice.getState();
  if (p.theme === 'day' || p.theme === 'night') s.setThemeMode(p.theme, { share: false });
  if (typeof p.chime === 'boolean' && p.chime !== s.chime) s.setChime(p.chime, { share: false });
}

const stamp = () => new Date(now()).toLocaleTimeString(LOCALE, { hour12: false });
const calmTimers = {};
const initialTeam = normTeam(DEFAULT_TEAM);
const initialLayout = buildLayout(initialTeam);

export const useOffice = create((set, get) => ({
  mode: START_MODE,
  conn: 'off',
  selected: null,
  team: initialTeam,
  layout: initialLayout,
  agents: agentsFor(initialTeam, initialLayout, START_MODE === 'live'),
  feed: [],
  services: {},
  project: '',
  muted: false,
  themeMode: savedTheme,
  sky: skyFor(savedTheme),
  replayInfo: null,
  // error severity
  serverSeverity: {},
  settings: mergeSettings({}, loadLocalSettings()),
  issues: {}, // key -> { key, agent, severity, text, source, count, lastAt, kind }
  setServerSeverity: (serverSeverity) => set({ serverSeverity, settings: mergeSettings(serverSeverity, loadLocalSettings()) }),
  setSetting: (k, v) => {
    const local = { ...loadLocalSettings(), [k]: v };
    saveLocalSettings(local);
    set({ settings: mergeSettings(get().serverSeverity, local) });
    for (const id of Object.keys(get().agents)) { get().recomputeSev(id); get().recomputeDown(id); }
  },
  resetSettings: () => {
    saveLocalSettings({});
    set({ settings: mergeSettings(get().serverSeverity, {}) });
    for (const id of Object.keys(get().agents)) { get().recomputeSev(id); get().recomputeDown(id); }
  },
  // boss mode
  boss: false,
  bossName: (() => { try { return localStorage.getItem('agent-office-boss') || tr('Boss'); } catch { return tr('Boss'); } })(),
  cinema: (() => { try { return new URLSearchParams(location.search).get('cinema') === '1'; } catch { return false; } })(),
  cinemaShot: null, // { kind: 'overview' } | { kind: 'follow', id, dist?, height? } — pins one shot
  setCinema: (cinema) => set({ cinema, cinemaShot: null }),
  setCinemaShot: (cinemaShot) => set({ cinemaShot }),
  nearScreen: null, // { kind: 'desk'|'services'|'feed', id, label }
  screenOpen: false,

  setMode: (mode) => {
    const L = get().layout;
    set({ mode, agents: agentsFor(get().team, L, mode === 'live'), feed: [], marks: [], services: {}, issues: {}, selected: null, follow: null, codexSeen: false, feedJump: null });
  },

  // ---------- panel ----------
  panelOpen: prefs.panelOpen !== false,
  tab: TABS.includes(prefs.tab) ? prefs.tab : 'team',
  settingsOpen: false,
  helpOpen: false,
  desktopAlerts: prefs.desktopAlerts === true,
  feedQuery: '',
  feedAgent: '', // '' = everyone
  feedPaused: false,
  setPanelOpen: (panelOpen) => { savePrefs({ panelOpen }); set({ panelOpen }); },
  setTab: (tab) => { if (!TABS.includes(tab)) return; savePrefs({ tab }); set({ tab, panelOpen: true }); },
  setSettingsOpen: (settingsOpen) => set({ settingsOpen, helpOpen: settingsOpen ? false : get().helpOpen }),
  setHelpOpen: (helpOpen) => set({ helpOpen, settingsOpen: helpOpen ? false : get().settingsOpen }),
  setDesktopAlerts: (desktopAlerts) => { savePrefs({ desktopAlerts }); set({ desktopAlerts }); },
  setFeedQuery: (feedQuery) => set({ feedQuery: str(feedQuery) }),
  setFeedAgent: (feedAgent) => set({ feedAgent: str(feedAgent) }),
  setFeedPaused: (feedPaused) => set({ feedPaused: !!feedPaused }),
  // a soft chime when someone starts waiting for you (separate from the alarm, which `muted` also silences)
  chime: prefs.chime !== false,
  setChime: (chime, { share = true } = {}) => { chime = !!chime; savePrefs({ chime }); set({ chime }); if (share) sharePrefs({ chime }); },

  // ---------- timeline ----------
  // marks: what happened when, for the timeline and the stats: { agent, ts, kind, text }
  // kind: 'tool' | 'prompt' | 'error' | 'needs' | 'done'
  marks: [],
  mark: (agent, kind, text = '') => {
    const m = { agent, ts: now(), kind, text: str(text).slice(0, 80) };
    set((s) => ({ marks: s.marks.length >= MARKS_MAX ? [...s.marks.slice(-(MARKS_MAX - 500)), m] : [...s.marks, m] }));
  },
  // a moment picked on the timeline: the feed scrolls to it
  feedJump: null, // { ts, nonce }
  jumpFeed: (ts) => set((s) => ({ feedJump: { ts, nonce: (s.feedJump?.nonce ?? 0) + 1 }, tab: 'events', panelOpen: true, feedQuery: '', feedAgent: '', feedPaused: false })),

  // ---------- recording ----------
  recording: null, // { since } while recording this session
  setRecording: (recording) => set({ recording }),

  // a recording opened from a file plays instead of the live office until it is closed
  replayFile: null,
  replayFrom: null,
  openRecording: (rec) => set({ replayFile: rec, replayFrom: get().replayFrom ?? get().mode, settingsOpen: false }),
  closeRecording: () => {
    const back = get().replayFrom ?? 'live';
    set({ replayFile: null, replayFrom: null, replayInfo: null });
    get().setMode(back);
  },

  // ---------- all offices ----------
  overviewOpen: false,
  setOverviewOpen: (overviewOpen) => set({ overviewOpen, settingsOpen: false, helpOpen: false }),

  // ---------- camera ----------
  // One request at a time for the camera director (Look.jsx): glide to an agent, a room or the
  // overview. `nonce` makes a repeated request (same agent twice) count again.
  camReq: null, // { kind: 'agent' | 'room' | 'overview', id?, nonce }
  follow: null, // agent id the camera keeps following, or null
  focusAgent: (id, { follow = false } = {}) => {
    if (!get().agents[id]) return;
    set((s) => ({ camReq: { kind: 'agent', id, nonce: (s.camReq?.nonce ?? 0) + 1 }, follow: follow ? id : null }));
  },
  focusRoom: (id) => {
    if (!get().layout.rooms.some((r) => r.id === id)) return;
    set((s) => ({ camReq: { kind: 'room', id, nonce: (s.camReq?.nonce ?? 0) + 1 }, follow: null }));
  },
  focusOverview: () => set((s) => ({ camReq: { kind: 'overview', nonce: (s.camReq?.nonce ?? 0) + 1 }, follow: null })),
  stopFollow: () => { if (get().follow) set({ follow: null }); },
  // pick an agent from the panel or the scene: select it and bring the camera to it
  inspect: (id) => {
    if (!get().agents[id]) return;
    set({ selected: id, tab: 'team', panelOpen: true });
    get().focusAgent(id, { follow: get().follow === id });
  },
  setConn: (conn) => set({ conn }),
  setThemeMode: (themeMode, { share = true } = {}) => {
    if (themeMode !== 'day' && themeMode !== 'night') return;
    try { localStorage.setItem(THEME_KEY, themeMode); } catch {}
    if (themeMode !== get().themeMode) set({ themeMode, sky: skyFor(themeMode) });
    if (share) sharePrefs({ theme: themeMode });
  },
  toggleMute: () => set({ muted: !get().muted }),
  select: (id) => set({ selected: get().selected === id ? null : id, follow: get().selected === id ? null : get().follow }),
  setBoss: (boss) => set({ boss, screenOpen: false, nearScreen: null, selected: null }),
  setBossName: (bossName) => { try { localStorage.setItem('agent-office-boss', bossName); } catch {} set({ bossName }); },
  setNearScreen: (nearScreen) => set({ nearScreen, ...(nearScreen ? {} : { screenOpen: false }) }),
  setScreenOpen: (screenOpen) => set({ screenOpen }),

  // The team changed (server, settings or a new agent appeared): only add
  setTeam: (incoming, { spawnAtEntrance = true, replace = false } = {}) => {
    if (replace) {
      // first load: the team is exactly the project's (default roles are dropped)
      const team = normTeam((Array.isArray(incoming) ? incoming : []).filter((r) => r?.id !== 'manager'));
      const same = team.map((r) => r.id).join() === get().team.map((r) => r.id).join();
      if (same) {
        const merged = get().team.map((c) => ({ ...c, ...team.find((t) => t.id === c.id) }));
        setCustomLooks(merged);
        const agents = { ...get().agents };
        for (const r of merged) if (agents[r.id]) agents[r.id] = { ...agents[r.id], ...fromDef(r) };
        set({ team: merged, agents });
        return;
      }
      setCustomLooks(team);
      const L = buildLayout(team);
      set({ team, layout: L, agents: agentsFor(team, L, get().mode === 'live'), services: {}, issues: {}, selected: null });
      return;
    }
    const cur = get().team;
    const clean = normTeam(incoming);
    const add = clean.filter((r, i) => r.id !== 'manager' && !cur.some((c) => c.id === r.id) && clean.findIndex((x) => x.id === r.id) === i);
    const updated = cur.map((c) => { const n = clean.find((r) => r.id === c.id); return n ? { ...c, ...n } : c; });
    if (!add.length && JSON.stringify(updated) === JSON.stringify(cur)) return;
    const team = [...updated, ...add];
    setCustomLooks(team);
    const L = buildLayout(team);
    const agents = { ...get().agents };
    let n = Object.keys(agents).length;
    for (const r of add) {
      agents[r.id] = makeAgent({ ...r, spawn: spawnAtEntrance ? [1, 10 + (n % 2)] : undefined }, L, n++, true);
    }
    // updated names/colours
    // (agent.name is the person's first name; the team entry's name is the role title)
    for (const r of updated) if (agents[r.id]) agents[r.id] = { ...agents[r.id], ...fromDef(r), deskId: L.desks[r.id] ? r.id : agents[r.id].deskId };
    set({ team, layout: L, agents });
    // newcomers come in through the door and walk to their room
    for (const r of add) {
      get().say(r.id, tr("Hi! I'm {name} 👋", { name: personName(r.id) }), 3500, 'ok');
      get().log(r.id, tr('Joined the team: {name}', { name: r.name }));
      setTimeout(() => get().goToDesk(r.id, { state: 'idle' }), 600);
    }
  },

  // An unknown agent appeared: add it to the team (the building grows)
  ensureAgent: (id) => {
    id = str(id);
    if (!id) return null;
    if (!get().agents[id]) get().setTeam([...get().team, { id }]);
    return get().agents[id];
  },

  patch: (id, p) => set((s) => (s.agents[id] ? { agents: { ...s.agents, [id]: { ...s.agents[id], ...p } } } : s)),
  isPanicking: (id) => { const a = get().agents[id]; return !!a?.alarm && a.alarm.until > Date.now(); },

  goTo: (id, cell, after = { state: 'idle' }, force = false, dest = 'spot') => {
    const a = get().agents[id];
    const pos = positions[id];
    if (!a || !pos) return;
    if (!force && a.down) return;
    if (!force && get().isPanicking(id)) { get().patch(id, { resume: { cell, after, dest } }); return; }
    const path = findPath(get().layout, [pos.x, pos.z], cell);
    get().patch(id, { path, pathId: a.pathId + 1, state: 'walking', after, dest });
  },
  hasDesk: (id) => { const a = get().agents[id]; return !!(a && get().layout.desks[a.deskId]); },
  goToDesk: (id, after = { state: 'working' }) => {
    const a = get().agents[id];
    const d = a && get().layout.desks[a.deskId];
    if (d) get().goTo(id, d.seat, { face: 'desk', ...after }, false, 'desk');
  },
  goToLounge: (id, after = { state: 'idle' }) => {
    const a = get().agents[id];
    if (!a) return;
    const spots = get().layout.lounge.spots;
    get().goTo(id, spots[a.index % spots.length], after, false, 'lounge');
  },
  arrived: (id) => {
    const a = get().agents[id];
    if (!a) return;
    const next = a.after?.state ?? 'idle';
    // safety net: a desk state may only start at the desk
    if (DESK_STATES.has(next) && a.dest !== 'desk' && get().hasDesk(id)) { get().goToDesk(id, { ...a.after, state: next }); return; }
    get().patch(id, { path: [], state: next, after: null });
  },
  setState: (id, state) => {
    const a = get().agents[id];
    if (!a || a.down) return;
    if (get().isPanicking(id)) { get().patch(id, { calmState: state }); return; }
    // working / thinking away from the desk (or on the way somewhere else): go to the desk first
    if (DESK_STATES.has(state) && a.dest !== 'desk' && get().hasDesk(id)) { get().goToDesk(id, { state }); return; }
    if (a.state === 'walking') get().patch(id, { after: { ...a.after, state } });
    else get().patch(id, { state });
  },

  // bubbles are for now: none while catching up on history
  say: (id, text, ms = 3500, kind = '') => { if (!clock.quiet) get().patch(id, { bubble: text, bubbleUntil: Date.now() + ms, bubbleKind: kind }); },

  // level: legacy name ('info'|'warn'|'error') or a severity ('minor'…'critical'). With a key, identical lines group into one entry.
  log: (id, text, level = 'info', source = '', { key = null, count = null } = {}) => {
    text = str(text); source = str(source); count = num(count);
    const time = stamp();
    const severity = LEVELS.includes(level) ? level : level === 'error' ? 'moderate' : level === 'warn' ? 'minor' : 'info';
    set((s) => {
      const a = s.agents[id];
      if (!a) return s;
      const entry = { time, ts: now(), text, level: severity, severity, source, key, count: count ?? 1 };
      const merge = (list, extra) => {
        if (key) {
          const i = list.findIndex((e) => e.key === key);
          if (i >= 0) {
            const old = list[i];
            const upd = { ...old, ...entry, ...extra, count: count ?? old.count + 1, severity: maxSev(old.severity, severity) };
            upd.level = upd.severity;
            return [upd, ...list.slice(0, i), ...list.slice(i + 1)];
          }
        }
        return [{ ...entry, ...extra }, ...list];
      };
      return {
        agents: { ...s.agents, [id]: { ...a, log: merge(a.log).slice(0, 60) } },
        feed: merge(s.feed, { who: a.name, color: a.color, agent: id }).slice(0, FEED_MAX),
      };
    });
  },

  // ---------- Claude is waiting for you ----------
  // needs: { kind: 'approval' | 'question' | 'input', text, session }. 'input' (idle, your turn) is
  // the quiet one: no ring pulse, no desktop alert.
  setNeeds: (id, needs) => {
    get().ensureAgent(id);
    const a = get().agents[id];
    if (!a) return;
    const n = { kind: needs.kind, text: str(needs.text), session: str(needs.session), at: now(), ...(needs.unsure ? { unsure: needs.unsure } : {}) };
    get().patch(id, { needs: n });
    get().mark(id, 'needs', n.text);
    // only for a real session: not the demo, not a recording
    if (n.kind !== 'input' && !clock.quiet && !get().muted && get().chime && get().mode === 'live' && !get().replayInfo) chimeSound();
    if (n.kind !== 'input') get().say(id, `✋ ${n.text || tr('Needs your OK')}`, 6000, 'needs');
    get().log(id, n.kind === 'input' ? tr('Waiting for your next message') : tr('Waiting for you: {text}', { text: n.text || tr('approval') }), 'info', 'Claude');
  },
  clearNeeds: (id) => { const a = get().agents[id]; if (a?.needs) get().patch(id, { needs: null }); },

  // a tool call seen for this agent: count it and remember the file it touched
  noteTool: (id, tool, input = {}) => {
    const a = get().agents[id];
    if (!a || !tool) return;
    const tools = { ...a.tools, [tool]: (a.tools[tool] ?? 0) + 1 };
    const path = str(input.file_path) || str(input.path) || str(input.notebook_path);
    let files = a.files;
    let changed = a.changed;
    if (path) {
      const name = path.split(/[\\/]/).pop() || path;
      files = [{ name, path, tool, time: stamp() }, ...a.files.filter((f) => f.path !== path)].slice(0, 12);
      if (WRITE_TOOLS.has(tool) && !changed[path] && Object.keys(changed).length < 2000) changed = { ...changed, [path]: true };
    }
    get().patch(id, { tools, files, changed });
    get().mark(id, 'tool', tool);
  },

  // ---------- Problems ----------
  // alert: a problem of any severity. Panic (jumping, siren, red) only from the configured threshold up.
  alert: (id, severity, text, source = '', { key = null, count = null, kind = 'log' } = {}) => {
    text = str(text); source = str(source); count = num(count);
    if (!severity || severity === 'info') { get().log(id, text, 'info', source, { key, count }); return; }
    get().ensureAgent(id);
    const s = get();
    const a = s.agents[id];
    if (!a) return;
    const k = key || `${id}|${source}|${normalize(text)}`;
    const prev = s.issues[k];
    const issue = {
      key: k, agent: id, text, source, kind,
      severity: prev ? maxSev(prev.severity, severity) : severity,
      count: count ?? (prev ? prev.count + 1 : 1),
      lastAt: now(), firstAt: prev?.firstAt ?? now(),
    };
    set({ issues: { ...s.issues, [k]: issue } });
    s.log(id, text, issue.severity, source, { key: k, count: issue.count });
    if (!prev) s.patch(id, { errors: a.errors + 1 }); // a new problem, not a repeat
    get().recomputeSev(id);

    const st = get().settings;
    const panicNow = atLeast(issue.severity, st.panicAt);
    // a repeated (grouped) line does not panic every time: only a new error or a raised severity
    if (!prev) get().mark(id, 'error', text); // one per problem, like the error badge
    // a repeated line, or one replayed from history, does not panic or beep
    const fresh = !clock.quiet && (!prev || rank(issue.severity) > rank(prev.severity) || now() - prev.lastAt > 30_000);
    if (panicNow && fresh) get().startPanic(id, text, issue.severity);
    else if (fresh && st.colorMode === 'status') get().say(id, `${issue.severity === 'minor' ? '⚠' : '❗'} ${text}`, 3500, `sev-${issue.severity}`);
    if (fresh && !get().muted && atLeast(issue.severity, st.sound)) alarmSound(issue.severity);
  },
  // legacy API: panic(id, text) → at least the panic threshold severity
  panic: (id, text, source = '') => get().alert(id, maxSev('major', get().settings.panicAt), text, source),

  startPanic: (id, text, severity) => {
    const s = get();
    const a = s.agents[id];
    if (!a) return;
    const was = s.isPanicking(id);
    const calmState = was ? a.calmState : (a.state === 'walking' ? (a.after?.state ?? 'idle') : a.state);
    const resume = was ? a.resume : (a.state === 'walking' && a.path.length ? { cell: a.path[a.path.length - 1], after: a.after } : null);
    const ms = severity === 'critical' ? PANIC_MS + 3000 : PANIC_MS;
    s.patch(id, {
      alarm: { until: Date.now() + ms, text, severity },
      calmState: a.down ? 'down' : calmState,
      resume,
      ...(a.down ? {} : { state: 'panic', path: [] }),
    });
    s.say(id, `${severity === 'critical' ? '🚨' : '🔥'} ${text}`, 5000, `sev-${severity}`);
    clearTimeout(calmTimers[id]);
    calmTimers[id] = setTimeout(() => get().calm(id), ms + 50);
  },

  // the agent's current severity: the highest of its active problems and services
  recomputeSev: (id) => {
    const a = get().agents[id];
    if (!a) return;
    let sev = 'info';
    for (const is of Object.values(get().issues)) if (is.agent === id) sev = maxSev(sev, is.severity);
    for (const sv of Object.values(get().services)) if (sv.agent === id) sev = maxSev(sev, sv.severity ?? 'info');
    if (sev !== a.sev) get().patch(id, { sev });
  },

  // slow decay: after 2 quiet minutes, one level every 20 seconds
  decayTick: () => {
    const now = Date.now();
    const issues = { ...get().issues };
    const touched = new Set();
    let changed = false;
    for (const [k, is] of Object.entries(issues)) {
      if (is.kind !== 'log') continue;
      const quiet = now - is.lastAt;
      if (quiet < QUIET_MS) continue;
      const steps = Math.floor((quiet - QUIET_MS) / DECAY_STEP_MS) + 1;
      const target = LEVELS[Math.max(0, rank(is.peak ?? is.severity) - steps)];
      if (target === 'info') { delete issues[k]; changed = true; touched.add(is.agent); }
      else if (target !== is.severity) { issues[k] = { ...is, peak: is.peak ?? is.severity, severity: target }; changed = true; touched.add(is.agent); }
    }
    if (changed) { set({ issues }); for (const id of touched) get().recomputeSev(id); }
  },
  clearIssues: (id) => {
    const issues = Object.fromEntries(Object.entries(get().issues).filter(([, is]) => is.agent !== id));
    set({ issues });
    get().patch(id, { errors: 0 });
    get().recomputeSev(id);
  },

  calm: (id) => {
    const a = get().agents[id];
    if (!a || !a.alarm || a.alarm.until > Date.now()) return;
    get().patch(id, { alarm: null });
    if (a.down) return;
    if (a.resume) {
      get().patch(id, { resume: null, state: 'idle' });
      // work that came in during the panic wins over the old destination
      if (DESK_STATES.has(a.calmState) && get().hasDesk(id)) get().goToDesk(id, { state: a.calmState });
      else get().goTo(id, a.resume.cell, a.resume.after, false, a.resume.dest);
    } else {
      const state = a.calmState === 'panic' ? 'idle' : a.calmState;
      if (DESK_STATES.has(state) && a.dest !== 'desk' && get().hasDesk(id)) { get().patch(id, { state: 'idle' }); get().goToDesk(id, { state }); }
      else get().patch(id, { state });
    }
  },
  clearErrors: (id) => get().clearIssues(id),

  setService: (raw) => {
    const ev = cleanService(raw);
    if (!ev) return;
    const id = ev.agent;
    get().ensureAgent(id);
    const prev = get().services[ev.id];
    // older servers send no severity: derive it from the state
    const severity = LEVELS.includes(ev.severity) ? ev.severity : serviceSeverity(ev.state, { restarts: ev.restarts ?? 0, exitCode: ev.exitCode ?? (ev.state === 'down' ? 1 : null) });
    const at = Date.now();
    set({ services: { ...get().services, [ev.id]: { ...ev, agent: id, severity, at } } });
    // a removed service lingers briefly in the list, then goes away
    if (ev.state === 'removed') {
      setTimeout(() => {
        const cur = get().services[ev.id];
        if (!cur || cur.state !== 'removed' || cur.at !== at) return;
        const services = { ...get().services };
        delete services[ev.id];
        set({ services });
        get().recomputeSev(cur.agent);
        get().recomputeDown(cur.agent);
      }, REMOVED_MS);
    }
    const icon = ev.kind === 'docker' ? '🐳' : ev.kind === 'terminal' ? '⌨' : '📄';
    if (!prev || prev.state !== ev.state || prev.severity !== severity) {
      const text = `${icon} ${ev.name}: ${ev.state}${ev.detail ? ` (${ev.detail})` : ''}`;
      get().log(id, text, severity, ev.name);
      if (rank(severity) > 0 && !get().muted && atLeast(severity, get().settings.sound) && rank(severity) > rank(prev?.severity ?? 'info')) alarmSound(severity);
    }
    get().recomputeSev(id);
    get().recomputeDown(id, ev);
  },
  recomputeDown: (id, trigger) => {
    // only a service failure at or above the panic threshold sends the agent to the lounge
    const panicAt = get().settings.panicAt;
    const bad = Object.values(get().services)
      .filter((sv) => sv.agent === id && BAD.has(sv.state) && atLeast(sv.severity ?? 'major', panicAt))
      .sort((x, y) => rank(y.severity) - rank(x.severity));
    const a = get().agents[id];
    if (!a) return;
    if (bad.length && !a.down) {
      const sv = bad[0];
      const why = sv.state === 'unhealthy' ? tr('is unhealthy') : sv.state === 'restarting' ? tr('keeps crashing') : tr('went down');
      get().patch(id, { down: { service: sv.name, reason: why, severity: sv.severity }, alarm: null, path: [], resume: null });
      get().say(id, `💥 ${sv.name} ${why}`, 6000, `sev-${sv.severity ?? 'major'}`);
      const seats = get().layout.lounge.couchSeats;
      get().goTo(id, seats[a.index % seats.length], { face: 'desk', state: 'down' }, true, 'couch');
    } else if (!bad.length && a.down) {
      get().patch(id, { down: null });
      get().say(id, tr('✅ {name} is back', { name: trigger?.name ?? tr('service') }), 4000, 'ok');
      get().goToDesk(id, { state: get().mode === 'sim' ? 'working' : 'idle' });
    } else if (bad.length && a.down && a.down.service !== bad[0].name) {
      get().patch(id, { down: { ...a.down, service: bad[0].name, severity: bad[0].severity } });
    }
  },
}));

// decay timer
setInterval(() => useOffice.getState().decayTick(), 5000);
