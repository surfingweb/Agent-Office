import type { AgentId } from '../types';

export interface PlannedTask {
  key: string;
  assignee: AgentId;
  title: string;
  effort: number;
  after: string[];
  /** Feature this task belongs to, used for handoff messages and bugs. */
  feature?: string;
  kind: 'research' | 'system' | 'design' | 'build' | 'test' | 'review';
}

interface Blueprint {
  match: RegExp;
  features: string[];
}

const BLUEPRINTS: Blueprint[] = [
  {
    match: /e-?commerce|shop|store|market/i,
    features: ['Product catalog', 'Cart & checkout', 'Login page'],
  },
  {
    match: /landing|promo|portfolio/i,
    features: ['Hero section', 'Pricing section', 'Contact form'],
  },
  {
    match: /dashboard|admin|crm|analytics|panel/i,
    features: ['Login page', 'KPI charts', 'Data table'],
  },
  {
    match: /mobile|ios|android/i,
    features: ['Onboarding', 'Home screen', 'Profile screen'],
  },
  {
    match: /api|backend|server|bot/i,
    features: ['Data model', 'REST endpoints', 'Auth'],
  },
  {
    match: /blog|news|journal/i,
    features: ['Post list', 'Post page', 'Admin editor'],
  },
];

const DEFAULT_FEATURES = ['Login page', 'Main page', 'Settings'];

const jitter = (n: number) => Math.round(n * (0.85 + Math.random() * 0.3));

/** Splits a brief into role-based tasks with dependencies. */
export function planProject(brief: string): PlannedTask[] {
  const bp = BLUEPRINTS.find((b) => b.match.test(brief));
  const features = bp ? bp.features : DEFAULT_FEATURES;
  const t = { research: 'Research: competitors & requirements', system: 'Design system & wireframes', design: 'UI design', build: 'Build', test: 'Test', review: 'Final review & delivery' };

  const tasks: PlannedTask[] = [
    { key: 'research', assignee: 'research', title: t.research, effort: jitter(14), after: [], kind: 'research' },
    { key: 'system', assignee: 'designer', title: t.system, effort: jitter(11), after: ['research'], kind: 'system' },
  ];
  features.forEach((f, i) => {
    tasks.push({ key: `design${i}`, assignee: 'designer', title: `${t.design}: ${f}`, effort: jitter(9), after: ['system'], feature: f, kind: 'design' });
    tasks.push({ key: `build${i}`, assignee: 'developer', title: `${t.build}: ${f}`, effort: jitter(15), after: [`design${i}`], feature: f, kind: 'build' });
    tasks.push({ key: `test${i}`, assignee: 'qa', title: `${t.test}: ${f}`, effort: jitter(8), after: [`build${i}`], feature: f, kind: 'test' });
  });
  tasks.push({ key: 'review', assignee: 'manager', title: t.review, effort: jitter(6), after: features.map((_, i) => `test${i}`), kind: 'review' });
  return tasks;
}

export const BUGS: string[] = [
  'the session token expires after 1 minute',
  'the form submits twice on a slow network',
  'the layout breaks on screens under 375px',
  'the total ignores the discount code',
];
