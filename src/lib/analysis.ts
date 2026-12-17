import type {
  Anomaly, EffortEstimate, GeneratedTask, MetricPoint, PerformanceAnalysis, RequirementResult, ScopeImpact,
} from './types';

// ---------- requirements intelligence ----------

const AMBIGUOUS_WORDS = [
  'fast', 'slow', 'scalable', 'user-friendly', 'easy', 'flexible', 'robust', 'some', 'several',
  'as needed', 'etc', 'and so on', 'appropriate', 'reasonable', 'better', 'improved', 'modern',
  'integrate', 'support', 'handle', 'various', 'multiple', 'large', 'small', 'quickly', 'soon',
];

const CONFLICT_PAIRS: [RegExp, RegExp, string][] = [
  [/simplify|reduce complexity|minimal/i, /additional feature|new feature|expand|more capabilities|add /i, 'The text both asks to reduce complexity and adds new capability — these pull in opposite directions.'],
  [/12 months|annual/i, /6 months|biannual/i, 'Two different values for the same policy (e.g. expiration period) appear in the text.'],
  [/read[- ]only/i, /redeem|write|purchase from/i, 'A read-only statement conflicts with a write/redeem capability.'],
  [/no new infra|existing infra/i, /new service|new database|new queue|separate pool/i, 'Constraint forbids new infrastructure while the requirements introduce one.'],
];

export function analyzeRequirements(
  original: string,
  updated: string | null,
  objectives: string,
  constraints: string,
): RequirementResult {
  const ambiguities: string[] = [];
  const missing: string[] = [];
  const conflicts: string[] = [];
  const questions: string[] = [];

  const all = [original, updated ?? '', objectives, constraints].filter(Boolean).join('\n');

  for (const w of AMBIGUOUS_WORDS) {
    const re = new RegExp(`\\b${w.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\w*\\b`, 'i');
    const m = original.match(re);
    if (m) ambiguities.push(`The term "${m[0]}" is subjective — different readers will implement it differently. Define it with a measurable criterion.`);
  }
  ambiguities.splice(4);

  if (!/\b(?:refund|cancel|reversal|rollback)\b/i.test(all)) missing.push('No statement about refund/cancellation/reversal handling — nearly every transactional feature needs one.');
  if (!/\b(?:error|failure|retry|fallback|degrade)\b/i.test(all)) missing.push('No failure-mode behavior defined (what happens when an integration is down?).');
  if (!/\b(?:privacy|pii|gdpr|consent|compliance|audit)\b/i.test(all)) missing.push('No privacy/compliance note for data handling or consent.');
  if (!/\b(?:test|acceptance|qa|verify)\b/i.test(all)) missing.push('No acceptance or verification criteria stated.');
  if (!/\b(?:latency|performance|throughput|volume|users|rps)\b/i.test(all)) missing.push('No volume/performance expectation (how many users, events, or requests?).');
  missing.splice(3);

  for (const [a, b, why] of CONFLICT_PAIRS) {
    if (a.test(all) && b.test(all)) conflicts.push(why);
  }

  // clarification questions from ambiguity + structure
  const bullets = [...original.split('\n'), ...(updated ?? '').split('\n')]
    .map((l) => l.replace(/^[-*\d.\s]+/, '').trim())
    .filter((l) => l.length > 10);
  for (const b of bullets.slice(0, 5)) {
    questions.push(`"${b.slice(0, 80)}" — what is the exact acceptance criterion for this statement, and which edge cases are out of scope?`);
  }
  if (updated) questions.push('Which changes in the updated requirements are firm versus exploratory?');
  questions.push('Who signs off that a requirement is "done", and what evidence do they need?');

  // scope impact
  const scope: ScopeImpact = {
    added_features: [],
    changed_features: [],
    expansion_estimate: '',
    affected_modules: [],
  };
  if (updated) {
    const origLines = new Set(original.split('\n').map((l) => l.replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean));
    for (const raw of updated.split('\n')) {
      const line = raw.replace(/\s+/g, ' ').trim();
      if (!line) continue;
      const norm = line.toLowerCase();
      const isMarkedNew = /^(?:new|added)[:-]/i.test(norm) || /(?:^|\s)new:?\s/i.test(norm);
      const isMarkedChanged = /^(?:changed|modified|updated)[:-]/i.test(norm);
      const origMatch = [...origLines].find((o) => o.length > 8 && similarity(norm, o) > 0.75);
      if (isMarkedChanged || (!isMarkedNew && !origLines.has(norm) && !origMatch && norm.length > 12 && !origMatch)) {
        if (isMarkedNew || !origMatch) {
          scope.added_features.push({ name: line, impact: guessImpact(line), modules: guessModules(norm) });
        }
      } else if (origMatch && similarity(norm, origMatch) > 0.75 && norm !== origMatch) {
        scope.changed_features.push({ name: `${origMatch.slice(0, 60)} → ${line.slice(0, 60)}`, impact: guessImpact(norm), modules: guessModules(norm) });
      }
    }
    const featureCount = scope.added_features.length + scope.changed_features.length;
    scope.expansion_estimate = featureCount === 0
      ? 'No material scope change detected between the two versions.'
      : `The update introduces ${scope.added_features.length} new item(s) and ${scope.changed_features.length} changed item(s). As a rough planning signal, each high-impact addition typically expands original scope by 30–60%; this is an AI-assisted estimate, not a commitment.`;
    scope.affected_modules = [...new Set([...scope.added_features, ...scope.changed_features].flatMap((f) => f.modules))];
  }

  // task generation
  const tasks: GeneratedTask[] = [];
  const sources = (updated ?? original).split('\n').map((l) => l.replace(/^[-*\d.\s]+/, '').trim()).filter((l) => l.length > 10);
  sources.forEach((s, i) => {
    const norm = s.toLowerCase();
    const risk = /payment|money|ledger|privacy|consent|auth|fraud|identity|delete/i.test(norm) ? 'high' : /integration|migration|expire|policy|change/i.test(norm) ? 'medium' : 'low';
    tasks.push({
      title: titleCase(s.slice(0, 90)),
      risk,
      order: i + 1,
      depends_on: i > 0 && risk === 'high' ? [titleCase(sources[i - 1].slice(0, 90))] : [],
      acceptance: [
        `Behavior implemented matches "${s.slice(0, 70)}" with a written acceptance test.`,
        'Edge cases and error paths documented and covered by tests.',
      ],
    });
  });
  // dependency pass: later tasks referencing earlier keywords
  for (let i = 1; i < tasks.length; i++) {
    for (let j = 0; j < i; j++) {
      const shared = keywordOverlap(tasks[i].title, tasks[j].title);
      if (shared && !tasks[i].depends_on.includes(tasks[j].title)) tasks[i].depends_on.push(tasks[j].title);
    }
  }

  // effort
  const ranges = tasks.map((t) => {
    const base = t.risk === 'high' ? [6, 14] : t.risk === 'medium' ? [3, 8] : [2, 5];
    return { task: t.title, low_days: base[0], high_days: base[1], why: `${t.risk}-risk item: ${t.risk === 'high' ? 'touches money/identity/consent and needs deep testing' : t.risk === 'medium' ? 'integration or behavior change with regression risk' : 'focused change with limited blast radius'}` };
  });
  const effort: EffortEstimate = {
    assumptions: [
      'Team has existing familiarity with the codebase and no blocking dependencies on other teams.',
      'Estimates include implementation and basic testing, not discovery spikes or cross-team coordination.',
      'Scope is frozen at analysis time; new requirement changes reset affected estimates.',
    ],
    ranges,
    high_risk: tasks.filter((t) => t.risk === 'high').map((t) => t.title),
    disclaimer: 'AI-assisted ranges for planning conversations only. They are not commitments and must be calibrated by the owning team.',
  };

  return {
    clarifier: { ambiguities, missing, conflicts, questions },
    scope_impact: scope,
    tasks,
    effort,
    model: 'local-heuristic',
    disclaimer: 'Generated by deterministic requirement heuristics. Treat outputs as structured starting points for human review, not final documents.',
  };
}

function similarity(a: string, b: string): number {
  const wa = new Set(a.split(/\W+/).filter((w) => w.length > 2));
  const wb = new Set(b.split(/\W+/).filter((w) => w.length > 2));
  if (wa.size === 0 || wb.size === 0) return 0;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  return inter / Math.max(wa.size, wb.size);
}

function keywordOverlap(a: string, b: string): boolean {
  const stop = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'new', 'use', 'user']);
  const wa = a.toLowerCase().split(/\W+/).filter((w) => w.length > 3 && !stop.has(w));
  const wb = new Set(b.toLowerCase().split(/\W+/));
  return wa.some((w) => wb.has(w));
}

function guessImpact(line: string): string {
  const norm = line.toLowerCase();
  if (/payment|money|ledger|privacy|consent|auth|fraud|identity|expiration|policy/.test(norm)) return 'high';
  if (/integration|api|wallet|mobile|report/.test(norm)) return 'medium';
  return 'low';
}

const MODULE_MAP: [RegExp, string][] = [
  [/point|ledger|balance|redeem|expir/i, 'points-ledger'],
  [/account|family|profile/i, 'accounts'],
  [/mobile|wallet|app/i, 'mobile-api'],
  [/payment|charge|checkout/i, 'payments'],
  [/notif|email|alert/i, 'notifications'],
  [/fraud|risk|abuse/i, 'fraud'],
  [/report|analytic|admin/i, 'admin-console'],
  [/auth|login|session/i, 'auth'],
  [/search|catalog|inventory/i, 'catalog'],
];

function guessModules(norm: string): string[] {
  const mods = MODULE_MAP.filter(([re]) => re.test(norm)).map(([, m]) => m);
  return mods.length ? mods : ['core-api'];
}

function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------- performance / anomaly detection ----------

function mean(xs: number[]): number { return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length); }
function stdev(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

const METRIC_KEYS = ['p95_ms', 'cpu_pct', 'mem_pct', 'db_wait_ms', 'rps'] as const;
const METRIC_LABELS: Record<string, string> = {
  p95_ms: 'p95 latency (ms)', cpu_pct: 'CPU %', mem_pct: 'Memory %', db_wait_ms: 'DB wait (ms)', rps: 'Requests/sec',
};

export function analyzePerformance(metrics: MetricPoint[]): PerformanceAnalysis {
  const trends: PerformanceAnalysis['trends'] = [];
  const anomalies: Anomaly[] = [];
  const bottlenecks: PerformanceAnalysis['bottlenecks'] = [];

  for (const key of METRIC_KEYS) {
    const vals = metrics.map((m) => m[key]).filter((v): v is number => typeof v === 'number');
    if (vals.length < 3) continue;
    const first = vals.slice(0, Math.max(1, Math.floor(vals.length / 3)));
    const last = vals.slice(-Math.max(1, Math.floor(vals.length / 3)));
    const base = mean(first);
    const recent = mean(last);
    const change = base > 0 ? ((recent - base) / base) * 100 : 0;
    if (Math.abs(change) > 15) {
      trends.push({
        metric: METRIC_LABELS[key],
        direction: change > 0 ? 'rising' : 'falling',
        change_pct: Math.round(change),
        note: `${METRIC_LABELS[key]} moved from ~${base.toFixed(0)} to ~${recent.toFixed(0)} across the supplied window (${change > 0 ? '+' : ''}${change.toFixed(0)}%).`,
      });
    }
    // z-score anomalies on the full series
    const sd = stdev(vals);
    if (sd > 0) {
      vals.forEach((v, i) => {
        const z = (v - mean(vals)) / sd;
        if (Math.abs(z) >= 2 && !anomalies.some((a) => a.metric === key && a.index === i)) {
          anomalies.push({
            metric: key, index: i, ts: metrics[i].ts, value: v, zscore: Math.round(z * 10) / 10,
            note: `${METRIC_LABELS[key]} = ${v} at ${metrics[i].ts} is ${z.toFixed(1)}σ from the series mean — statistically unusual.`,
          });
        }
      });
    }
  }

  // bottleneck reasoning
  const dbWait = metrics.map((m) => m.db_wait_ms).filter((v): v is number => typeof v === 'number');
  const cpu = metrics.map((m) => m.cpu_pct).filter((v): v is number => typeof v === 'number');
  const lat = metrics.map((m) => m.p95_ms).filter((v): v is number => typeof v === 'number');
  const mem = metrics.map((m) => m.mem_pct).filter((v): v is number => typeof v === 'number');

  if (dbWait.length >= 3 && cpu.length >= 3) {
    const dbTrend = dbWait[dbWait.length - 1] / Math.max(1, dbWait[0]);
    const cpuTrend = cpu[cpu.length - 1] / Math.max(1, cpu[0]);
    if (dbTrend > cpuTrend * 1.5) {
      bottlenecks.push({
        bottleneck: 'Database-side contention',
        evidence: `DB wait grew ${dbTrend.toFixed(1)}x while CPU grew only ${cpuTrend.toFixed(1)}x — latency is accumulating at the data layer, not the app tier.`,
        recommendation: 'Inspect slow queries, lock contention and pool sizing before scaling application instances.',
      });
    }
  }
  if (lat.length >= 3 && lat[lat.length - 1] > lat[0] * 2) {
    bottlenecks.push({
      bottleneck: 'Latency regression',
      evidence: `p95 grew from ${lat[0]}ms to ${lat[lat.length - 1]}ms (${(lat[lat.length - 1] / Math.max(1, lat[0])).toFixed(1)}x) across the window.`,
      recommendation: 'Profile the slowest endpoints in the same window; correlate with deploy and traffic records.',
    });
  }
  if (mem.length >= 3 && mem[mem.length - 1] > 85) {
    bottlenecks.push({
      bottleneck: 'Memory pressure',
      evidence: `Memory usage reached ${mem[mem.length - 1]}% — approaching OOM kill thresholds in most container setups.`,
      recommendation: 'Check for leaks (heap profile over time) and review memory limits vs working set.',
    });
  }
  if (cpu.length >= 3 && cpu[cpu.length - 1] > 80) {
    bottlenecks.push({
      bottleneck: 'CPU saturation risk',
      evidence: `CPU at ${cpu[cpu.length - 1]}% leaves little headroom for spikes.`,
      recommendation: 'Evaluate horizontal scaling and identify the hottest code paths before peak traffic.',
    });
  }
  if (bottlenecks.length === 0) bottlenecks.push({ bottleneck: 'No clear bottleneck in supplied data', evidence: 'Metrics show no dominant resource constraint.', recommendation: 'Continue monitoring; add tracing if latency complaints persist despite healthy metrics.' });

  return {
    trends, anomalies, bottlenecks,
    model: 'local-statistical (z-score + trend split)',
    disclaimer: 'Analysis of the metrics you supplied only. Observed trends are not predictions of future failures.',
  };
}

export function forecastRecurrence(memoryCategories: { category: string; count: number; services: string[] }[]) {
  const total = memoryCategories.reduce((a, b) => a + b.count, 0) || 1;
  return memoryCategories
    .map((c) => ({
      ...c,
      share_pct: Math.round((c.count / total) * 100),
      note: c.count > 1
        ? `${c.count} recorded incidents in category "${c.category}" (${c.services.join(', ')}). Historical pattern suggests elevated recurrence risk — the evidence is frequency, not certainty.`
        : `Single recorded incident in "${c.category}". Not enough history to call it a pattern.`,
    }))
    .sort((a, b) => b.count - a.count);
}
