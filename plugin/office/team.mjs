// Office team: decides which roles get a room built.
//  1) "team" in <project>/.agent-office.json
//  2) else <project>/.claude/agents/*.md (name: field) and .codex/agents/*.toml (name = "...")
//  3) else the default: backend, frontend, devops
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_TEAM = [
  { id: 'backend', name: 'Backend', kind: 'backend' },
  { id: 'frontend', name: 'Frontend', kind: 'frontend' },
  { id: 'devops', name: 'DevOps', kind: 'devops' },
];

function frontmatter(text) {
  const m = text.match(/^---\s*\n([\s\S]*?)\n---/);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, '').trim();
  }
  return out;
}

// Codex agent: name = "..." and description = "..." inside .codex/agents/<name>.toml
function tomlFields(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const kv = line.match(/^\s*(name|description)\s*=\s*(["'])(.*)\2\s*(#.*)?$/);
    if (kv && out[kv[1]] === undefined) out[kv[1]] = kv[3].trim();
  }
  return out;
}

const AGENT_DIRS = [
  { parts: ['.claude', 'agents'], ext: '.md', read: frontmatter },
  { parts: ['.codex', 'agents'], ext: '.toml', read: tomlFields },
];

export function projectAgents(projectDir) {
  const seen = new Map();
  for (const { parts, ext, read } of AGENT_DIRS) {
    const dir = path.join(projectDir, ...parts);
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith(ext)); } catch { continue; }
    for (const f of files) {
      try {
        const fm = read(fs.readFileSync(path.join(dir, f), 'utf8'));
        const id = fm.name || f.slice(0, -ext.length);
        if (!seen.has(id)) seen.set(id, { id, description: fm.description });
      } catch {}
    }
  }
  return [...seen.values()];
}

export function computeTeam(projectDir, config) {
  if (Array.isArray(config.team) && config.team.length) {
    return config.team.map((r) => (typeof r === 'string' ? { id: r } : r)).filter((r) => r.id && r.id !== 'manager');
  }
  const agents = projectAgents(projectDir);
  if (agents.length) return agents;
  return DEFAULT_TEAM;
}

// A "signature" to detect that the config or agents folder changed
export function signature(projectDir) {
  const parts = [];
  for (const f of [path.join(projectDir, '.agent-office.json')]) {
    try { parts.push(`${f}:${fs.statSync(f).mtimeMs}`); } catch { parts.push(`${f}:-`); }
  }
  for (const { parts: sub } of AGENT_DIRS) {
    const dir = path.join(projectDir, ...sub);
    try {
      for (const f of fs.readdirSync(dir).sort()) {
        try { parts.push(`${sub[0]}/${f}:${fs.statSync(path.join(dir, f)).mtimeMs}`); } catch {}
      }
    } catch {}
  }
  return parts.join('|');
}
