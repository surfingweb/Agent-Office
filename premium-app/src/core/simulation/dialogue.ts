// Demo chat: answers built from the agent's real simulated state (task, progress, queue, bugs).
// A real adapter would send the question to a model instead.
import type { OfficeSnapshot } from '../adapter';
import type { AgentId, Task } from '../types';
import { PROFILES, STATUS_LABEL } from '../agents';

export type ChatAction = { type: 'assign'; title: string } | { type: 'pause' } | { type: 'resume' };
export interface Reply { text: string; action?: ChatAction }

const INTENTS: [string, RegExp][] = [
  ['assign', /^(task|new task)\s*[:\-]\s*(.+)$/i],
  ['pause', /\b(pause|stop)\w*/i],
  ['resume', /\b(resume|continue)\w*/i],
  ['problem', /\b(problem|issue|bug|error|blocker|stuck)\w*/i],
  ['progress', /\b(progress|percent|how far|how much|done yet)\w*/i],
  ['eta', /\b(when|eta|how long|finish)\w*/i],
  ['next', /\b(next|after that)\w*/i],
  ['team', /\b(team|who|colleague)\w*/i],
  ['done', /\b(finished|completed|results?|did you do)\w*/i],
  ['doing', /\b(doing|working on|status|up to)\w*/i],
  ['help', /\b(help|what can you)\w*/i],
  ['thanks', /\b(thanks|thank you)\w*/i],
  ['greet', /\b(hi|hello|hey)\w*/i],
];

export function replyTo(id: AgentId, raw: string, s: OfficeSnapshot, tasks: Task[]): Reply {
  const text = raw.trim();
  const me = s.agents[id];
  const name = PROFILES[id].name;
  const mine = tasks.filter((t) => t.assignee === id);
  const current = mine.find((t) => t.id === me.currentTaskId);
  const queued = mine.filter((t) => t.status === 'queued');
  const done = mine.filter((t) => t.status === 'completed');
  const openBug = tasks.find((t) => t.source === 'qa' && t.status !== 'completed');
  const pct = current ? Math.round(current.progress) : 0;
  const etaSec = current ? Math.max(5, Math.round(((100 - current.progress) / 100) * current.effort * 1.1)) : 0;
  const intent = INTENTS.find(([, re]) => re.test(text))?.[0] ?? 'default';

  if (intent === 'assign') {
    const title = text.match(INTENTS[0][1])![2].trim();
    return { text: `Got it: "${title}". It's in my queue.`, action: { type: 'assign', title } };
  }
  if (intent === 'pause') return { text: 'Okay, pausing now.', action: { type: 'pause' } };
  if (intent === 'resume') return { text: 'Back to work.', action: { type: 'resume' } };

  if (me.status === 'paused' && intent !== 'thanks' && intent !== 'greet') {
    return { text: "I'm paused right now. Say \"resume\" and I'll continue." };
  }

  switch (intent) {
    case 'greet':
      return { text: `Hi! I'm ${name}, the ${PROFILES[id].role}. ${current ? `I'm working on "${current.title}".` : "I'm free right now."}` };
    case 'doing':
      if (me.place === 'meeting') return { text: "We're in the meeting room, going through the plan." };
      if (me.place === 'coffee') return { text: "I'm on a coffee break, back at my desk in a minute." };
      if (me.place === 'security') return { text: "I'm in Cyber Security, looking at the threat map. Back at my desk soon." };
      if (current) return { text: `I'm working on "${current.title}". About ${pct}% done.` };
      return { text: `No active task (${STATUS_LABEL[me.status]}). ${queued.length ? `${queued.length} task(s) queued, waiting for the previous step.` : 'Give me a task and I start right away.'}` };
    case 'progress':
      if (current) return { text: `"${current.title}" is ${pct}% done. Finished so far: ${done.length}.` };
      return { text: `No active task. Finished so far: ${done.length}.` };
    case 'problem':
      if (id === 'developer' && openBug) return { text: `Yes, QA found a bug: ${openBug.title.replace(/^Fix: /, '')}. ${openBug.status === 'running' ? "I'm fixing it now." : "It's next in my queue."}` };
      if (id === 'qa' && openBug) return { text: `One open bug, the developer is fixing it. I'll re-test after.` };
      if (me.status === 'error') return { text: "Yes, I'm on an error right now, fixing it shortly." };
      if (!current && queued.length) return { text: 'No real problem, just waiting for the previous step.' };
      return { text: 'No problems so far, everything is on track.' };
    case 'eta':
      if (current) return { text: `I'm ${pct}% in, ${etaSec < 25 ? 'wrapping up shortly' : 'should be done in a bit'}.` };
      return { text: 'No active task right now.' };
    case 'next':
      if (queued.length) return { text: `Next up: "${queued[0].title}".` };
      return { text: 'Nothing else in my queue.' };
    case 'done':
      if (done.length) return { text: 'Done so far: ' + done.slice(-3).map((t) => `"${t.title}"`).join(', ') + '.' };
      return { text: "I haven't finished a task yet." };
    case 'team':
      return { text: 'Team: ' + Object.values(PROFILES).map((p) => `${p.name} (${p.role.replace(' Agent', '')})`).join(', ') + '.' };
    case 'help':
      return { text: 'Ask me about status, progress, problems or my next task. Give a task with "task: ...". "Pause" and "resume" work too.' };
    case 'thanks':
      return { text: "Anytime! I'm right here if you need me." };
    default:
      return { text: `Understood. ${current ? `I'm on "${current.title}" (${pct}%).` : "I'm free right now."} Ask me about status, problems or my next task for details.` };
  }
}
