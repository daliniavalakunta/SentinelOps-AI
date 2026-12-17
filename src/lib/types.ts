export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type IncidentStatus = 'open' | 'investigating' | 'resolved';

export interface IncidentRow {
  id: string;
  title: string;
  service: string;
  environment: string;
  severity: Severity;
  status: IncidentStatus;
  description: string;
  raw_log: string;
  analysis: LogAnalysis | null;
  verified_cause: string | null;
  resolution: string | null;
  confirmed_by_engineer: boolean;
  created_at: string;
  updated_at: string;
}

export interface LogAnalysis {
  detected_problems: string[];
  exceptions: { type: string; count: number; sample: string }[];
  error_lines: string[];
  timestamps: string[];
  correlation: string[];
  hypotheses: { text: string; confidence: number; evidence: string[]; source: 'heuristic' | 'groq' | 'memory' }[];
  redactions: number;
  historical_matches: { id: string; summary: string; similarity: number; resolution?: string; verified: boolean }[];
  recommended_steps: string[];
  verification_checklist: string[];
  disclaimer: string;
}

export interface InvestigationResult {
  category: string;
  summary: string;
  hypotheses: { text: string; confidence: number; evidence: string[] }[];
  recommendations: string[];
  risks: string[];
  context_needed: string[];
  memory_used: { id: string; summary: string; similarity: number; resolution?: string }[];
  model: string;
  disclaimer: string;
}

export interface ClarifierResult {
  ambiguities: string[];
  missing: string[];
  conflicts: string[];
  questions: string[];
}

export interface ScopeImpact {
  added_features: { name: string; impact: string; modules: string[] }[];
  changed_features: { name: string; impact: string; modules: string[] }[];
  expansion_estimate: string;
  affected_modules: string[];
}

export interface GeneratedTask {
  title: string;
  risk: string;
  order: number;
  depends_on: string[];
  acceptance: string[];
}

export interface EffortEstimate {
  assumptions: string[];
  ranges: { task: string; low_days: number; high_days: number; why: string }[];
  high_risk: string[];
  disclaimer: string;
}

export interface RequirementResult {
  clarifier: ClarifierResult;
  scope_impact: ScopeImpact;
  tasks: GeneratedTask[];
  effort: EffortEstimate;
  model: string;
  disclaimer: string;
}

export interface GraphNode {
  id: string;
  label: string;
  type: string;
  deps: string[];
}

export interface GraphAnalysis {
  in_degree: { id: string; count: number }[];
  out_degree: { id: string; count: number }[];
  cycles: string[][];
  single_points_of_failure: string[];
  critical_path: string[];
  suggestions: string[];
}

export interface CodeFinding {
  rule: string;
  severity: Severity;
  message: string;
  evidence: string;
  line?: number;
}

export interface CodeAnalysis {
  findings: CodeFinding[];
  metrics: { lines: number; functions: number; max_function_lines: number; comment_ratio: number; duplication_score: number };
  refactor: { before: string; after: string; rationale: string; side_effects: string[] };
  explanation: string;
  disclaimer: string;
}

export interface SecretFinding {
  kind: string;
  severity: Severity;
  message: string;
  evidence: string;
  line?: number;
}

export interface MetricPoint {
  ts: string;
  p95_ms?: number;
  cpu_pct?: number;
  mem_pct?: number;
  db_wait_ms?: number;
  rps?: number;
}

export interface Anomaly {
  metric: string;
  index: number;
  ts: string;
  value: number;
  zscore: number;
  note: string;
}

export interface PerformanceAnalysis {
  trends: { metric: string; direction: string; change_pct: number; note: string }[];
  anomalies: Anomaly[];
  bottlenecks: { bottleneck: string; evidence: string; recommendation: string }[];
  model: string;
  disclaimer: string;
}

export interface MemoryRow {
  id: string;
  incident_id: string | null;
  project: string;
  service: string;
  environment: string;
  error_category: string;
  summary: string;
  evidence: unknown[];
  hypotheses: unknown[];
  confirmed_cause: string | null;
  resolution: string | null;
  verification_status: 'verified' | 'unverified' | 'superseded';
  last_verified_at: string | null;
  times_recalled: number;
  times_confirmed: number;
  created_at: string;
  updated_at: string;
}
