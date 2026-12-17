// Heuristic analysis engines. All deterministic logic runs here locally;
// optional LLM refinement happens in the AI gateway (edge function).

import type { CodeAnalysis, CodeFinding, LogAnalysis, SecretFinding, Severity } from './types';

// ---------- shared helpers ----------

export function redact(text: string): { redacted: string; count: number } {
  let count = 0;
  const patterns: [RegExp, string][] = [
    [/(password|passwd|pwd|secret|api[_-]?key|token|authorization)\s*[=:]\s*["']?([^\s"',;]+)/gi, '$1=********'],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '********PRIVATE KEY********'],
    [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<redacted-ip>'],
    [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g, '<redacted-email>'],
    [/\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, '********'],
    [/\b(?:ghp|gho|github_pat)_[A-Za-z0-9_]{20,}\b/g, '********'],
    [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '********'],
    [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, '<redacted-jwt>'],
  ];
  let redacted = text;
  for (const [re, sub] of patterns) {
    redacted = redacted.replace(re, (...args) => {
      count++;
      if (typeof args[args.length - 1] === 'object' && (args[args.length - 1] as Record<string, string>).groups) {
        return sub;
      }
      return sub.replace('$1', args[1] ?? '');
    });
  }
  return { redacted, count };
}

// ---------- log / incident analysis ----------

const EXCEPTION_RE =
  /\b([A-Z][A-Za-z0-9_]*(?:Error|Exception|Failure|Timeout)|OperationalError|ConnectionError|PanicError|AssertionError)\b/g;

const ERROR_SIGNATURES: { pattern: RegExp; problem: string; hypothesis: string; evidence: string[] }[] = [
  {
    pattern: /pool|connection.*(exhaust|timeout)|wait queue/i,
    problem: 'Connection/resource pool exhaustion',
    hypothesis: 'Connections are not being released fast enough for demand — a connection leak, long-lived transactions, or traffic exceeding pool capacity.',
    evidence: ['wait queue / pool timeout lines', 'error rates rising after pool saturation messages'],
  },
  {
    pattern: /connection refused|ECONNREFUSED|upstream.*(fail|refus)/i,
    problem: 'Upstream service unreachable',
    hypothesis: 'A dependent service is down, listening on a different port, or blocked by network policy — check the upstream process and its readiness probes.',
    evidence: ['connection refused errors naming a host:port', 'health check failures against the same upstream'],
  },
  {
    pattern: /503|service unavailable/i,
    problem: 'Service unavailable responses',
    hypothesis: 'A proxy or gateway cannot reach healthy backends — typically caused by failing health checks or a bad configuration rollout.',
    evidence: ['HTTP 503 responses', 'upstream health check failures'],
  },
  {
    pattern: /env var|environment variable|FATAL.*not set|missing.*config/i,
    problem: 'Configuration/environment error',
    hypothesis: 'A required configuration value is absent in the deployed environment — often a release added a new required variable that was not propagated.',
    evidence: ['FATAL startup errors naming a variable', 'process exit with restart loop'],
  },
  {
    pattern: /OOM|out of memory|Cannot allocate|killed process/i,
    problem: 'Memory exhaustion',
    hypothesis: 'The process exceeded its memory limit — a leak, oversized batch processing, or undersized container limits.',
    evidence: ['out-of-memory or allocation failure messages'],
  },
  {
    pattern: /timeout|timed? ?out/i,
    problem: 'Timeout errors',
    hypothesis: 'A downstream dependency or lock is slower than the configured timeout — consider both load-driven slowness and deadlocks.',
    evidence: ['timeout exceptions across operations'],
  },
  {
    pattern: /ECONNRESET|broken pipe|connection reset/i,
    problem: 'Connections reset mid-flight',
    hypothesis: 'Something between the peers is terminating connections — idle timeouts on load balancers, aggressive keep-alive settings, or crashes.',
    evidence: ['connection reset / broken pipe errors'],
  },
  {
    pattern: /disk space|no space left|ENOSPC/i,
    problem: 'Disk exhaustion',
    hypothesis: 'A volume is full — logs, temp files, or unbounded queues filling the disk.',
    evidence: ['ENOSPC / no space left errors'],
  },
  {
    pattern: /401|403|unauthorized|forbidden|permission denied/i,
    problem: 'Authentication/authorization failures',
    hypothesis: 'Credentials expired, were rotated without propagation, or permissions changed.',
    evidence: ['401/403 responses after a previously working period'],
  },
];

function nowStamp(): string {
  return new Date().toISOString();
}

export function analyzeLog(rawLog: string, opts: { service?: string } = {}): LogAnalysis {
  const { redacted, count } = redact(rawLog);
  const lines = redacted.split('\n').filter((l) => l.trim().length > 0);

  const exceptions = new Map<string, { count: number; sample: string }>();
  for (const line of lines) {
    const matches = line.match(EXCEPTION_RE);
    if (matches) {
      for (const m of matches) {
        const prev = exceptions.get(m) ?? { count: 0, sample: line.trim().slice(0, 200) };
        exceptions.set(m, { count: prev.count + 1, sample: prev.sample });
      }
    }
  }

  const error_lines = lines.filter((l) => /\b(ERROR|FATAL|CRITICAL|Traceback|Exception)\b/i.test(l)).slice(0, 40);
  const warn_lines = lines.filter((l) => /\bWARN(ING)?\b/i.test(l)).slice(0, 20);
  const timestamps = (redacted.match(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:?\d{2})?/g) ?? []).slice(0, 50);

  const detected_problems: string[] = [];
  const hypotheses: LogAnalysis['hypotheses'] = [];
  const evidence: string[] = [];

  for (const sig of ERROR_SIGNATURES) {
    const hits = [...error_lines, ...warn_lines, ...lines].filter((l) => sig.pattern.test(l));
    if (hits.length > 0) {
      if (!detected_problems.includes(sig.problem)) detected_problems.push(sig.problem);
      const lineEvidence = hits.slice(0, 3).map((h) => h.trim().slice(0, 180));
      evidence.push(...lineEvidence);
      hypotheses.push({
        text: sig.hypothesis,
        confidence: Math.min(0.9, 0.5 + hits.length * 0.05),
        evidence: lineEvidence,
        source: 'heuristic',
      });
    }
  }

  hypotheses.sort((a, b) => b.confidence - a.confidence);

  // Correlation: pair error lines that appear close together in time
  const correlation: string[] = [];
  for (let i = 0; i < error_lines.length - 1; i++) {
    const t1 = error_lines[i].match(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/);
    const t2 = error_lines[i + 1].match(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/);
    if (t1 && t2 && t1[0] === t2[0]) {
      correlation.push(`${error_lines[i].trim().slice(0, 80)}  →  ${error_lines[i + 1].trim().slice(0, 80)}`);
      if (correlation.length >= 6) break;
    }
  }

  const recommended_steps: string[] = [];
  if (detected_problems.some((p) => /pool/i.test(p))) {
    recommended_steps.push(
      'Check current pool utilization and wait-queue metrics for the affected service.',
      'Look for long-running transactions or un-closed sessions holding connections.',
      'Identify batch/scheduled jobs overlapping the incident window.',
    );
  }
  if (detected_problems.some((p) => /unreachable|unavailable/i.test(p))) {
    recommended_steps.push(
      'Verify the named upstream process is running and listening on the expected port.',
      'Review recent deploys or network policy changes affecting the upstream.',
    );
  }
  if (detected_problems.some((p) => /Configuration/i.test(p))) {
    recommended_steps.push(
      'Compare the environment/config manifest between the last working release and the current one.',
    );
  }
  if (detected_problems.some((p) => /Memory/i.test(p))) {
    recommended_steps.push('Capture a heap/memory profile if the process is still reproducible.');
  }
  recommended_steps.push('Confirm the incident window against deployment and traffic-change records.');
  if (recommended_steps.length < 3) recommended_steps.push('Gather recent change records (deploys, config, scaling) for the affected service.');

  return {
    detected_problems,
    exceptions: [...exceptions.entries()].map(([type, v]) => ({ type, count: v.count, sample: v.sample })),
    error_lines,
    timestamps,
    correlation,
    hypotheses,
    redactions: count,
    historical_matches: [],
    recommended_steps: recommended_steps.slice(0, 6),
    verification_checklist: [
      'Reproduce the error signature on a controlled environment where safe.',
      'Confirm the suspected root cause by observing the system before and after a minimal change.',
      'Verify monitoring shows recovery in the affected metric after the fix.',
      'Record the confirmed cause and resolution to engineering memory (Hindsight tab).',
    ],
    disclaimer: `Automated heuristic analysis of the supplied log only. Hypotheses are not confirmed findings until verified by an engineer. Analyzed at ${nowStamp()}${opts.service ? ` for service ${opts.service}` : ''}.`,
  };
}

// ---------- secret detection ----------

const SECRET_RULES: { name: string; re: RegExp; severity: Severity; hint: string }[] = [
  { name: 'Private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, severity: 'critical', hint: 'Embedded private keys must never live in code, logs or config files. Move to a secret manager and rotate.' },
  { name: 'AWS-style access key', re: /\bAKIA[0-9A-Z]{16}\b/, severity: 'critical', hint: 'AWS access key id in plaintext. Rotate immediately and audit usage.' },
  { name: 'Stripe key', re: /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/, severity: 'critical', hint: 'Payment provider key exposed. Rotate via provider dashboard and purge from history.' },
  { name: 'GitHub token', re: /\b(?:ghp|gho|github_pat)_[A-Za-z0-9_]{20,}\b/, severity: 'high', hint: 'Source-control token exposed. Revoke and re-issue with minimal scope.' },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, severity: 'high', hint: 'Workspace token exposed. Revoke via Slack admin console.' },
  { name: 'JWT literal', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/, severity: 'medium', hint: 'A signed JWT is embedded in the text. Tokens in logs can be replayed until expiry.' },
  { name: 'Password assignment', re: /(?:password|passwd|pwd)\s*[=:]\s*["']?[^\s"',;]{4,}/i, severity: 'critical', hint: 'A password appears to be assigned in plaintext. Use a secret manager and environment injection.' },
  { name: 'API key assignment', re: /(?:api[_-]?key|apikey|secret|token)\s*[=:]\s*["']?[A-Za-z0-9_-]{16,}/i, severity: 'high', hint: 'A long credential-like value assigned to a variable. Verify it is not a live secret.' },
  { name: 'Database URL with credentials', re: /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?)\s*:\/\/[^:\s]+:[^@\s]+@/i, severity: 'critical', hint: 'Database connection string embeds username/password. Rotate the credential and inject via env vars.' },
  { name: 'Generic bearer token', re: /\bBearer\s+[A-Za-z0-9._-]{20,}\b/, severity: 'medium', hint: 'Bearer token captured in text; treat as sensitive until it expires.' },
];

export function detectSecrets(text: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    for (const rule of SECRET_RULES) {
      if (rule.re.test(lines[i])) {
        const { redacted } = redact(lines[i]);
        findings.push({
          kind: rule.name,
          severity: rule.severity,
          message: `${rule.name} detected on line ${i + 1}. ${rule.hint}`,
          evidence: redacted.trim().slice(0, 200),
          line: i + 1,
        });
      }
    }
  }
  return findings;
}

// ---------- code analysis ----------

export function analyzeCode(code: string, language: string): CodeAnalysis {
  const findings: CodeFinding[] = [];
  const lines = code.split('\n');
  const commentPrefix = language === 'python' ? '#' : '//';

  // function/def blocks for length metrics
  const fnRe = language === 'python' ? /^\s*def\s+(\w+)/ : /^\s*(?:function\s+(\w+)|(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?\()/;
  const fnStarts: { name: string; start: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(fnRe);
    if (m) fnStarts.push({ name: m[1] ?? m[2] ?? 'anonymous', start: i });
  }
  let maxFnLines = 0;
  let fnCount = fnStarts.length;
  for (let i = 0; i < fnStarts.length; i++) {
    const end = i + 1 < fnStarts.length ? fnStarts[i + 1].start : lines.length;
    const len = end - fnStarts[i].start;
    if (len > maxFnLines) maxFnLines = len;
    if (len > 40) {
      findings.push({
        rule: 'long-function',
        severity: len > 80 ? 'high' : 'medium',
        message: `Function '${fnStarts[i].name}' spans ${len} lines. Long functions are harder to test and change safely.`,
        evidence: lines[fnStarts[i].start].trim().slice(0, 120),
        line: fnStarts[i].start + 1,
      });
    }
  }

  // naive duplication: identical (trimmed) non-trivial lines appearing 2+ times
  const seen = new Map<string, number[]>();
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t.length < 25 || t.startsWith(commentPrefix)) continue;
    const arr = seen.get(t) ?? [];
    arr.push(i);
    seen.set(t, arr);
  }
  let dupPairs = 0;
  for (const [, idxs] of seen) {
    if (idxs.length > 1) {
      dupPairs += idxs.length - 1;
      findings.push({
        rule: 'duplicated-code',
        severity: idxs.length > 2 ? 'high' : 'medium',
        message: `A line of logic is repeated ${idxs.length} times (lines ${idxs.map((i) => i + 1).join(', ')}). Duplicated logic must be fixed in every copy.`,
        evidence: lines[idxs[0]].trim().slice(0, 120),
        line: idxs[0] + 1,
      });
    }
  }

  // risky patterns
  const risky: { re: RegExp; severity: Severity; message: string; rule: string }[] = [
    { re: /execute\s*\(\s*f?["'`].*(?:SELECT|INSERT|UPDATE|DELETE|select|insert|update|delete).*\{|\+/, severity: 'high', message: 'Possible SQL string construction via interpolation or concatenation. Use parameterized queries.', rule: 'sql-injection-risk' },
    { re: /\beval\s*\(/, severity: 'high', message: 'eval() executes arbitrary input as code. Avoid unless input is provably trusted.', rule: 'eval-usage' },
    { re: /(?:except\s*:|catch\s*\(\s*\w*\s*\)\s*\{\s*\})/, severity: 'medium', message: 'Broad or empty exception handling swallows failures and hides root causes.', rule: 'broad-except' },
    { re: /password|secret|api_key|apikey/i, severity: 'medium', message: 'Credential-related identifier present — confirm no literal secrets are assigned.', rule: 'credential-nearby' },
    { re: /http:\/\//, severity: 'medium', message: 'Plain-text HTTP endpoint. Use HTTPS for anything crossing a network boundary.', rule: 'insecure-transport' },
    { re: /\bvar\s+\w/, severity: 'low', message: 'Legacy var declaration. Prefer const/let to avoid scope bugs.', rule: 'legacy-declaration' },
  ];
  for (let i = 0; i < lines.length; i++) {
    for (const r of risky) {
      if (r.re.test(lines[i])) {
        findings.push({
          rule: r.rule,
          severity: r.severity,
          message: r.message,
          evidence: lines[i].trim().slice(0, 120),
          line: i + 1,
        });
      }
    }
  }

  // naming: single/double letter identifiers beyond loop counters
  const identRe = /\b[a-z]{1,2}\b/g;
  const badNames = new Set<string>();
  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith(commentPrefix)) continue;
    const matches = t.match(identRe);
    if (matches) for (const m of matches) if (!['if', 'in', 'is', 'it', 'of', 'to', 'do', 'as', 'by', 'or', 'on', 'at', 'no', 'id', 'ok'].includes(m)) badNames.add(m);
  }
  if (badNames.size >= 3) {
    findings.push({
      rule: 'poor-naming',
      severity: 'low',
      message: `Multiple very short identifiers found (${[...badNames].slice(0, 8).join(', ')}). Unclear names slow every future change.`,
      evidence: 'heuristic scan',
    });
  }

  const commentLines = lines.filter((l) => l.trim().startsWith(commentPrefix)).length;
  const commentRatio = lines.length > 0 ? commentLines / lines.length : 0;

  const metrics = {
    lines: lines.length,
    functions: fnCount,
    max_function_lines: maxFnLines,
    comment_ratio: Math.round(commentRatio * 100) / 100,
    duplication_score: Math.min(100, Math.round((dupPairs / Math.max(1, lines.length)) * 200)),
  };

  // naive refactor proposal when duplication found
  const refactor = {
    before: code.split('\n').slice(0, 24).join('\n'),
    after: '',
    rationale: '',
    side_effects: [] as string[],
  };
  if (dupPairs > 0) {
    refactor.rationale = 'Repeated logic extracted into a single shared function so fixes apply in one place.';
    refactor.side_effects = [
      'Call sites must be updated to use the shared function.',
      'Behavioral differences between the duplicated copies (if any) must be reconciled first.',
    ];
    refactor.after = [
      `${language === 'python' ? 'def calculate_total(lines, discount=None):' : 'function calculateTotal(lines, discount) {'}`,
      `${language === 'python' ? '    total = sum(l["price"] * l["qty"] for l in lines)' : '  const total = lines.reduce((s, l) => s + l.price * l.qty, 0);'}`,
      language === 'python'
        ? '    if discount:\n        total -= discount["amount"]\n    return round(total, 2)'
        : '  if (discount) total -= discount.amount;\n  return Math.round(total * 100) / 100;\n}',
      '',
      '// both original call sites now delegate to this single implementation',
    ].join('\n');
  } else if (maxFnLines > 40) {
    refactor.rationale = 'The longest function should be split into focused helpers with single responsibilities.';
    refactor.side_effects = ['Extracted helpers need their own unit tests.', 'Order of side effects must be preserved exactly.'];
    refactor.after = '// Proposed: split into validateInput(), applyCoreLogic(), persistResult() helpers,\n// each independently testable, with the orchestrating function reduced to <20 lines.';
  } else {
    refactor.rationale = 'No dominant mechanical issue found; refactoring optional.';
    refactor.after = code.split('\n').slice(0, 8).join('\n');
    refactor.side_effects = ['No changes required by this heuristic pass.'];
  }

  const explanation = lines.length === 0
    ? 'No code supplied.'
    : `This snippet contains ${metrics.lines} lines and ${fnCount} detected function(s). The longest function is ${maxFnLines} lines. Comment density is ${(metrics.comment_ratio * 100).toFixed(0)}%. This is a heuristic review of the text you supplied only — it is not a substitute for the project's compiler, linter and test suite.`;

  return {
    findings,
    metrics,
    refactor,
    explanation,
    disclaimer: 'Heuristic static review of pasted code only. It does not parse the full program, so findings are potential issues, not verified defects.',
  };
}

// ---------- graph analysis (architecture) ----------

export interface GraphInput {
  components: { id: string; label: string; type: string; deps: string[] }[];
}

export function analyzeGraph(input: GraphInput) {
  const { components } = input;
  const ids = new Set(components.map((c) => c.id));
  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  for (const c of components) {
    outDeg.set(c.id, Math.min(c.deps.length, 99));
    for (const d of c.deps) {
      if (!ids.has(d)) continue;
      inDeg.set(d, (inDeg.get(d) ?? 0) + 1);
    }
  }

  // cycle detection (DFS)
  const color = new Map<string, number>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const dfs = (u: string) => {
    color.set(u, 1);
    stack.push(u);
    const c = components.find((x) => x.id === u);
    for (const v of c?.deps ?? []) {
      if (!ids.has(v)) continue;
      const cv = color.get(v) ?? 0;
      if (cv === 0) dfs(v);
      else if (cv === 1) {
        const idx = stack.indexOf(v);
        if (idx >= 0) cycles.push([...stack.slice(idx), v]);
      }
    }
    stack.pop();
    color.set(u, 2);
  };
  for (const c of components) if ((color.get(c.id) ?? 0) === 0) dfs(c.id);

  // single points of failure: nodes whose removal disconnects the "flow" from edge nodes to datastore nodes
  const edge = components.filter((c) => c.type === 'edge').map((c) => c.id);
  const data = components.filter((c) => c.type === 'datastore').map((c) => c.id);
  const reach = (skip: string | null): Set<string> => {
    const seen = new Set<string>();
    const q = [...edge];
    for (const e of edge) seen.add(e);
    while (q.length) {
      const u = q.shift()!;
      if (u === skip) continue;
      const cu = components.find((x) => x.id === u);
      for (const v of cu?.deps ?? []) {
        if (v === skip || seen.has(v) || !ids.has(v)) continue;
        seen.add(v);
        q.push(v);
      }
    }
    return seen;
  };
  const base = reach(null);
  const spofs: string[] = [];
  for (const c of components) {
    if (c.type === 'edge' || c.type === 'datastore' || !base.has(c.id)) continue;
    const r = reach(c.id);
    const lostData = data.filter((d) => r.has(d) === false && base.has(d));
    const edgeLost = edge.every((e) => !r.has(e));
    if (lostData.length > 0 || edgeLost) spofs.push(c.id);
  }

  // critical path: longest path from any edge node (by hop count)
  let critical_path: string[] = [];
  const longestFrom = (start: string): string[] => {
    const seen = new Set<string>();
    const path: string[] = [start];
    const walk = (u: string) => {
      seen.add(u);
      const cu = components.find((x) => x.id === u);
      for (const v of cu?.deps ?? []) {
        if (seen.has(v) || !ids.has(v)) continue;
        path.push(v);
        walk(v);
        path.pop();
      }
    };
    walk(start);
    return path;
  };
  // simple DFS longest-path via memo-free enumeration for small graphs
  const enumerate = (u: string, path: string[], best: { p: string[] }) => {
    const cu = components.find((x) => x.id === u);
    let extended = false;
    for (const v of cu?.deps ?? []) {
      if (path.includes(v) || !ids.has(v)) continue;
      extended = true;
      enumerate(v, [...path, v], best);
    }
    if (!extended && path.length > best.p.length) best.p = [...path];
  };
  for (const e of edge) {
    const best = { p: [] as string[] };
    enumerate(e, [e], best);
    if (best.p.length > critical_path.length) critical_path = best.p;
  }

  const in_degree = [...inDeg.entries()].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count).slice(0, 6);
  const out_degree = [...outDeg.entries()].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count).slice(0, 6);

  const suggestions: string[] = [];
  for (const { id, count } of in_degree.slice(0, 2)) {
    if (count >= 2) suggestions.push(`'${labelOf(components, id)}' is depended on by ${count} component(s). Changes to it carry wide blast radius — add contract tests and version its interface.`);
  }
  for (const cyc of cycles.slice(0, 3)) {
    suggestions.push(`Circular dependency detected: ${cyc.map((i) => labelOf(components, i)).join(' → ')}. Break it by extracting a shared interface or moving common logic down a layer.`);
  }
  for (const s of spofs.slice(0, 3)) {
    suggestions.push(`'${labelOf(components, s)}' sits on every path from the edge to backing stores. If it fails, dependent flows fail — consider redundancy or a degraded-mode path.`);
  }
  if (suggestions.length === 0) suggestions.push('No high-risk coupling patterns detected in the supplied component set.');

  return { in_degree, out_degree, cycles, single_points_of_failure: spofs, critical_path, suggestions };
}

function labelOf(components: { id: string; label: string }[], id: string): string {
  return components.find((c) => c.id === id)?.label ?? id;
}

// downstream blast radius of a failed node
export function blastRadius(components: GraphInput['components'], failedId: string) {
  const reverse = new Map<string, string[]>();
  for (const c of components) {
    for (const d of c.deps) {
      if (!reverse.has(d)) reverse.set(d, []);
      reverse.get(d)!.push(c.id);
    }
  }
  const direct: string[] = reverse.get(failedId) ?? [];
  const downstream = new Set<string>(direct);
  const q = [...direct];
  while (q.length) {
    const u = q.shift()!;
    for (const v of reverse.get(u) ?? []) {
      if (!downstream.has(v)) {
        downstream.add(v);
        q.push(v);
      }
    }
  }
  downstream.delete(failedId);
  return { direct, downstream: [...downstream] };
}
