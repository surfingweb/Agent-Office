// Everything the simulated agents say to each other.
import type { AgentId } from '../types';
import { PROFILES } from '../agents';

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const n = (id: AgentId) => PROFILES[id].name;

type Lines = {
  received: (p: string) => string;
  planReady: (count: number) => string;
  meetingCall: string;
  assign: Record<Exclude<AgentId, 'manager'>, (task: string) => string>;
  ack: Record<Exclude<AgentId, 'manager'>, string>;
  kickoffEnd: string;
  start: Record<AgentId, (task: string) => string>;
  activity: Record<AgentId, string[]>;
  handoff: {
    research: string;
    system: string;
    design: (f: string) => string;
    build: (f: string) => string;
    testOk: (f: string) => string;
    bug: (f: string, bug: string) => string;
    fixed: (f: string) => string;
  };
  devError: (bug: string) => string;
  checkIn: (who: AgentId, task: string) => string;
  checkReply: (pct: number, task: string) => string;
  checkDone: (task: string) => string;
  board: string;
  coffee: string[];
  security: string[];
  done: (p: string, tasks: number) => string;
  userAssigned: (who: AgentId, task: string) => string;
  userAck: (task: string) => string;
  paused: string;
  resumed: string;
  result: Record<string, (f?: string) => string>;
};

export const LINES: Lines = {
  received: (p) => `New project received: "${p}". Planning it now.`,
  planReady: (c) => `Plan is ready: ${c} tasks. Everyone to the meeting room!`,
  meetingCall: 'Quick kickoff, two minutes.',
  assign: {
    research: (t) => `${n('research')}, you start: ${t}.`,
    designer: (t) => `${n('designer')}, after the research: ${t}.`,
    developer: (t) => `${n('developer')}, you build each feature as soon as its design is ready. First up: ${t}.`,
    qa: (t) => `${n('qa')}, test every feature when it's built. First: ${t}.`,
  },
  ack: {
    research: 'On it. Requirements in the chat soon.',
    designer: "I'll prepare the UI design for it.",
    developer: "Got it. I'll start coding as soon as the design lands.",
    qa: "Once the code is ready, I'll test it.",
  },
  kickoffEnd: "Let's go. I'll keep the whiteboard updated.",
  start: {
    manager: (t) => `Starting: ${t}.`,
    research: (t) => `Starting: ${t}.`,
    designer: (t) => `Started on ${t}.`,
    developer: (t) => `Started working on ${t}.`,
    qa: (t) => `Testing now: ${t}.`,
  },
  activity: {
    manager: ['Reviewing deliverables', 'Checking every acceptance criterion', 'Writing the delivery notes'],
    research: ['Reviewing competitor sites', 'Collecting user requirements', 'Summarizing findings', 'Writing the requirements doc'],
    designer: ['Sketching the wireframe', 'Choosing colors and type', 'Building components', 'Designing mobile states'],
    developer: ['Setting up components', 'Writing the API calls', 'Handling form validation', 'Writing unit tests', 'Refactoring the state'],
    qa: ['Writing test cases', 'Running happy-path tests', 'Testing edge cases', 'Checking mobile layout'],
  },
  handoff: {
    research: `Research is done: key requirements are in the doc. ${n('designer')}, you can start.`,
    system: 'Design system is ready: colors, type, spacing, components.',
    design: (f) => `${n('developer')}, the ${f} design is ready for you.`,
    build: (f) => `${n('qa')}, ${f} is ready for testing.`,
    testOk: (f) => `${f} passed all tests ✅`,
    bug: (f, b) => `${n('developer')}, found a bug in ${f}: ${b}.`,
    fixed: (f) => `Fixed. ${n('qa')}, please re-test ${f}.`,
  },
  devError: (b) => `Error reproduced: ${b}. Fixing it now.`,
  checkIn: (who, t) => `${n(who)}, how is "${t}" going?`,
  checkReply: (p, t) => `About ${p}% done on ${t}. ${p > 60 ? 'Almost there.' : 'Moving steadily.'}`,
  checkDone: (t) => `Just finished ${t} ✅`,
  board: 'Updated the whiteboard with the latest progress.',
  coffee: ['Coffee break, back in a minute.', 'Grabbing a coffee.', 'Two minutes at the coffee bar.'],
  security: ['Popping into Cyber Security for a minute.', 'Going to look at the threat map.', 'Checking the security wall, back soon.'],
  done: (p, c) => `Project "${p}" is completed: ${c} tasks done. Great work, team! ✅`,
  userAssigned: (who, t) => `New task from the user for ${n(who)}: "${t}".`,
  userAck: (t) => `Got it, "${t}" is in my queue.`,
  paused: 'Paused. Waiting for your signal.',
  resumed: 'Back to work.',
  result: {
    research: () => 'Requirements doc: competitor notes, user needs, scope',
    system: () => 'Design system: palette, type scale, 14 components',
    design: (f) => `UI mockups for ${f}: desktop + mobile`,
    build: (f) => `${f} implemented with tests`,
    test: (f) => `${f}: test report`,
    fix: (f) => `Bug fix merged for ${f}`,
    review: () => 'Delivery notes and final checklist',
    user: () => 'Done',
  },
};

export { pick };
