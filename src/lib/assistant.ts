import type { LogAnalysis, MetricPoint, RequirementResult } from './types';
import { analyzeLog } from './engines';
import { analyzeRequirements } from './analysis';
import { callAIKind } from './supabase';

// Assistant categorization and answer composition. Uses the Groq-backed gateway
// when configured; otherwise composes a structured answer from the local engines.

const CATEGORIES: { id: string; label: string; patterns: RegExp }[] = [
  { id: 'incident', label: 'Incident / failure diagnosis', patterns: /500|503|error|crash|fail|down|incident|exception|traceback|downtime|outage/i },
  { id: 'performance', label: 'Performance & scalability', patterns: /slow|latency|lag|bottleneck|scal|throughput|cpu|memory|optimi[sz]e/i },
  { id: 'security', label: 'Security & privacy', patterns: /security|vulnerab|secrets?|leak|injection|xss|csrf|privacy|exposed|attack/i },
  { id: 'architecture', label: 'Architecture & coupling', patterns: /architect|coupl|dependency|microservice|monolith|circular|design|module|structure/i },
  { id: 'requirements', label: 'Requirements & scope', patterns: /requirement|scope|feature creep|deadline|estimate|spec|backlog|sprint/i },
  { id: 'testing', label: 'Testing & quality', patterns: /test|regression|coverage|flaky|integration test|unit test/i },
  { id: 'database', label: 'Database & data layer', patterns: /database|sql|connection pool|query|deadlock|migration|replica|postgres|mysql/i },
  { id: 'devops', label: 'Deploy & infrastructure', patterns: /deploy|pipeline|ci\/cd|docker|kubernetes|server|infra|environment|config/i },
];

export function categorize(question: string): { id: string; label: string } {
  for (const c of CATEGORIES) if (c.patterns.test(question)) return { id: c.id, label: c.label };
  return { id: 'general', label: 'General engineering' };
}

const SUGGESTED_PROMPTS = [
  'Why is my application returning 500 errors?',
  'Why is my database connection pool exhausted?',
  'How can I reduce tightly coupled components?',
  'What are the risks of adding this feature?',
  'Why are my integration tests failing?',
  'How can I identify security problems in this code?',
  'Why is my application slow?',
  'How can I improve this project architecture?',
];

const CONTEXT_NEEDED: Record<string, string[]> = {
  incident: ['The error output or log excerpt (paste it — it stays local unless you enable AI mode)', 'When it started and what changed just before', 'Which service and environment'],
  performance: ['Response-time or resource metrics over time', 'Traffic pattern around the slowdown', 'What "slow" means numerically for your users'],
  security: ['The code or config snippet in question (secrets redacted)', 'Where it runs (public internet, internal network)'],
  architecture: ['Component list and their dependencies', 'Team ownership boundaries', 'Change frequency of each component'],
  requirements: ['The original requirement text', 'The updated requirement text', 'Business objective it serves'],
  testing: ['The failing test name and error output', 'Whether it fails consistently or intermittently'],
  database: ['Engine and version (Postgres, MySQL...)', 'Slow query text and table sizes', 'Connection pool configuration'],
  devops: ['Pipeline output around the failure', 'What the deploy changed'],
  general: ['What you have already tried', 'The exact error or symptom'],
};

function localAnswer(question: string, memory: { id: string; summary: string; similarity: number; resolution?: string }[]): string {
  const cat = categorize(question);
  const lines: string[] = [];
  lines.push(`Category: ${cat.label}.`);
  lines.push('');
  lines.push('Structured local analysis (heuristic engine, no external AI configured):');
  lines.push('');
  lines.push('1) What this category typically involves');
  const expl: Record<string, string> = {
    incident: 'Start from the error signature, not the symptom. Group the errors by type and time, then ask what changed at the boundary where they appear.',
    performance: 'Measure before reasoning. Identify which resource or wait-state dominates (CPU, memory, DB wait, network) before choosing a fix.',
    security: 'Focus on trust boundaries: anything that crosses them (input, auth, network, dependencies) is where risk concentrates.',
    architecture: 'Coupling problems show up as components that always change together. Map dependencies, find the hubs, and reduce fan-in where it hurts.',
    requirements: 'Ambiguity is the top requirement risk. Convert vague adjectives into measurable acceptance criteria before estimating.',
    testing: 'Flaky and failing tests usually point at shared state, timing, or an external dependency; reproduce in isolation first.',
    database: 'Pool exhaustion, slow queries and deadlocks are capacity-and-design problems. Look at wait events before adding hardware.',
    devops: 'Deployment failures are usually config drift or missing prerequisites. Diff the environment, not just the code.',
    general: 'Describe the symptom precisely, list what changed recently, and gather evidence before forming hypotheses.',
  };
  lines.push(expl[cat.id] ?? expl.general);
  lines.push('');
  if (question.match(/500|503|pool|connection|exhaust/i)) {
    const a = analyzeLog(question);
    if (a.detected_problems.length) {
      lines.push('2) Signals detected in your message text');
      lines.push(...a.detected_problems.map((p) => `- ${p}`));
      lines.push('');
    }
  }
  lines.push('2) Recommended investigation order');
  lines.push('- Capture exact error output and the time window.');
  lines.push('- Diff recent changes (deploys, config, scaling) against the last known-good period.');
  lines.push('- Form one hypothesis at a time and verify it with a minimal, reversible check.');
  lines.push('- Record the confirmed cause in Hindsight memory so the next incident starts ahead.');
  if (memory.length) {
    lines.push('');
    lines.push('3) Related verified experience from engineering memory');
    for (const m of memory.slice(0, 3)) {
      lines.push(`- ${m.summary}${m.resolution ? ` Resolution: ${m.resolution}` : ''} (similarity ${(m.similarity * 100).toFixed(0)}%)`);
    }
  }
  lines.push('');
  lines.push('Limitations: this is deterministic local analysis of your message only. It has not inspected your code, infrastructure or metrics. Paste logs or connect AI mode for deeper analysis.');
  return lines.join('\n');
}

export async function answerQuestion(question: string, memory: { id: string; summary: string; similarity: number; resolution?: string }[]) {
  const cat = categorize(question);
  const gateway = await callAIKind('assistant', { question, category: cat.label, memory });
  let content: string;
  let model: string;
  if (gateway && gateway.provider === 'groq') {
    content = gateway.content;
    model = gateway.model;
  } else {
    content = localAnswer(question, memory);
    model = 'local-heuristic';
  }
  const hypotheses = memory.slice(0, 3).map((m) => ({
    text: m.summary,
    confidence: m.similarity,
    evidence: [m.resolution ? `Verified resolution on record: ${m.resolution.slice(0, 120)}` : 'Unverified memory record'],
  }));
  return { category: cat.id, categoryLabel: cat.label, content, model, hypotheses, context_needed: CONTEXT_NEEDED[cat.id] ?? CONTEXT_NEEDED.general, disclaimer: model === 'local-heuristic' ? 'Local heuristic engine. Enable Groq in Settings for LLM reasoning.' : `Reasoning by ${model} via the AI gateway.` };
}

export function refineWithAI(kind: string, payload: Record<string, unknown>) {
  return callAIKind(kind, payload);
}

// memory similarity: token overlap in [0,1]
export function memorySimilarity(aText: string, bText: string): number {
  const norm = (s: string) => new Set(s.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  const a = norm(aText);
  const b = norm(bText);
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / Math.max(a.size, b.size);
}

export { SUGGESTED_PROMPTS };

export type { LogAnalysis, MetricPoint, RequirementResult };
