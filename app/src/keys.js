// Keyboard shortcuts outside boss mode. keyAction() is pure (easy to test); runAction() applies
// the result to the store. The single key listener lives in Boss.jsx, which already guards typing
// and browser/OS shortcuts and handles the boss-mode keys itself.
import { useOffice } from './store.js';
import { jumpRooms } from './layout.js';

export const SHORTCUTS = [
  ['?', 'Show or hide this list'],
  ['1 – 9', 'Jump to a room'],
  ['0', 'Back to the overview'],
  ['[  ]', 'Previous / next agent'],
  ['F', 'Follow the selected agent'],
  ['/', 'Search the events'],
  ['H', 'Hide or show the panel'],
  ['A', 'All offices on this computer'],
  ['T', 'Timeline and events'],
  ['N', 'Day / night'],
  ['M', 'Mute alarms'],
  ['B', 'Boss mode (walk with WASD)'],
  ['C', 'Cinema camera'],
  ['Esc', 'Close, stop following, deselect'],
];

// k: lower-cased KeyboardEvent.key. s: the store state. Returns an action or null.
export function keyAction(k, s) {
  if (s.boss) return null; // boss mode has its own keys
  if (k === '?') return { type: 'help' };
  if (k === 'escape') {
    if (s.helpOpen || s.settingsOpen || s.overviewOpen) return { type: 'close' };
    if (s.follow) return { type: 'unfollow' };
    if (s.selected) return { type: 'deselect' };
    return null;
  }
  if (k === 'b') return { type: 'boss' };
  if (k === 'c') return { type: 'cinema' };
  if (s.cinema) return null; // the cinema camera owns the view
  if (/^[1-9]$/.test(k)) {
    const room = jumpRooms(s.layout)[Number(k) - 1];
    return room ? { type: 'room', id: room.id } : null;
  }
  if (k === '0') return { type: 'overview' };
  if (k === '[' || k === ']') {
    const ids = Object.keys(s.agents);
    if (!ids.length) return null;
    const i = ids.indexOf(s.selected);
    const next = i < 0 ? (k === ']' ? 0 : ids.length - 1) : (i + (k === ']' ? 1 : ids.length - 1)) % ids.length;
    return { type: 'inspect', id: ids[next] };
  }
  if (k === 'f') return s.selected ? { type: 'follow', id: s.selected } : null;
  if (k === '/') return { type: 'search' };
  if (k === 'h') return { type: 'panel' };
  if (k === 'a') return { type: 'offices' };
  if (k === 't') return { type: 'events' };
  if (k === 'n') return { type: 'theme' };
  if (k === 'm') return { type: 'mute' };
  return null;
}

export function runAction(act) {
  const s = useOffice.getState();
  switch (act.type) {
    case 'help': s.setHelpOpen(!s.helpOpen); break;
    case 'close': s.setHelpOpen(false); s.setSettingsOpen(false); s.setOverviewOpen(false); break;
    case 'offices': s.setOverviewOpen(!s.overviewOpen); break;
    case 'events': s.setTab('events'); break;
    case 'unfollow': s.stopFollow(); break;
    case 'deselect': s.select(s.selected); break;
    case 'boss': s.setBoss(true); break;
    case 'cinema': s.setCinema(!s.cinema); break;
    case 'room': s.focusRoom(act.id); break;
    case 'overview': s.focusOverview(); break;
    case 'inspect': s.inspect(act.id); break;
    case 'follow':
      if (s.follow === act.id) s.stopFollow();
      else s.focusAgent(act.id, { follow: true });
      break;
    case 'search':
      s.setTab('events');
      // the input mounts with the tab
      setTimeout(() => document.getElementById('feed-search')?.focus(), 0);
      break;
    case 'panel': s.setPanelOpen(!s.panelOpen); break;
    case 'theme': s.setThemeMode(s.themeMode === 'night' ? 'day' : 'night'); break;
    case 'mute': s.toggleMute(); break;
    default: break;
  }
}
