/*
# SentinelOps AI - initial schema (single-tenant, no auth)

1. New Tables
- `incidents` — incident investigations: title, service, severity, status, description,
  raw log, analysis result (jsonb), verified cause, resolution, ai/human confirmation flags.
- `investigations` — AI assistant conversations: question, answer (jsonb), category,
  model used, saved flag, feedback.
- `requirement_analyses` — requirements intel reports: original/updated requirements,
  clarifications, scope impact, tasks, effort estimate (all jsonb).
- `architecture_analyses` — architecture snapshots: components/dependencies jsonb,
  computed graph analysis, risks, blast radius sets.
- `debt_items` — technical debt register: language, code snippet, findings jsonb,
  severity, status, refactor proposal.
- `test_artifacts` — testing intel: kind (generated cases / failure analysis / api scenarios),
  input, output jsonb.
- `security_findings` — secret/code/dependency findings: type, severity, component,
  evidence (redacted), recommendation, verification status.
- `performance_runs` — performance analyses: metrics jsonb, anomalies, bottlenecks.
- `knowledge_entries` — team knowledge: kind (decision / handover / discussion summary),
  title, content jsonb, tags.
- `memory_records` — Hindsight-style long-term engineering memory: incident ref,
  error category, evidence, hypotheses, confirmed cause, resolution, verification status,
  last verified date, times recalled, times confirmed.
- `audit_log` — audit trail of important actions: action, entity, detail jsonb.

2. Security
- RLS enabled on every table; this is a single-tenant demo workspace with no sign-in,
  so policies allow anon + authenticated with USING(true)/WITH CHECK(true) — intentional
  shared workspace data.
- Full CRUD grants to anon + authenticated; audit_log is insert+select only.
- Indexes on timestamp and filter columns used by list views.
*/

CREATE TABLE IF NOT EXISTS incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  service text NOT NULL DEFAULT 'unknown',
  environment text NOT NULL DEFAULT 'production',
  severity text NOT NULL DEFAULT 'medium',
  status text NOT NULL DEFAULT 'open',
  description text NOT NULL DEFAULT '',
  raw_log text NOT NULL DEFAULT '',
  analysis jsonb,
  verified_cause text,
  resolution text,
  confirmed_by_engineer boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS investigations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question text NOT NULL,
  answer jsonb NOT NULL DEFAULT '{}'::jsonb,
  category text NOT NULL DEFAULT 'general',
  model text NOT NULL DEFAULT 'local-heuristic',
  saved boolean NOT NULL DEFAULT false,
  feedback text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS requirement_analyses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_name text NOT NULL DEFAULT 'Untitled project',
  original_requirements text NOT NULL DEFAULT '',
  updated_requirements text,
  business_objectives text,
  constraints text,
  clarifier jsonb,
  scope_impact jsonb,
  tasks jsonb,
  effort jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS architecture_analyses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL DEFAULT 'Untitled architecture',
  description text NOT NULL DEFAULT '',
  components jsonb NOT NULL DEFAULT '[]'::jsonb,
  analysis jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS debt_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  language text NOT NULL DEFAULT 'unknown',
  module text,
  code_snippet text NOT NULL DEFAULT '',
  findings jsonb NOT NULL DEFAULT '[]'::jsonb,
  severity text NOT NULL DEFAULT 'medium',
  status text NOT NULL DEFAULT 'open',
  refactor_proposal jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS test_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  title text NOT NULL DEFAULT 'Untitled',
  input text NOT NULL DEFAULT '',
  output jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS security_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL DEFAULT 'code',
  title text NOT NULL,
  severity text NOT NULL DEFAULT 'medium',
  component text,
  evidence text NOT NULL DEFAULT '',
  recommendation text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS performance_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL DEFAULT 'Metric run',
  metrics jsonb NOT NULL DEFAULT '[]'::jsonb,
  anomalies jsonb NOT NULL DEFAULT '[]'::jsonb,
  bottlenecks jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS knowledge_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL DEFAULT 'decision',
  title text NOT NULL,
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  tags text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memory_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id uuid REFERENCES incidents(id) ON DELETE SET NULL,
  project text NOT NULL DEFAULT 'default',
  service text NOT NULL DEFAULT 'unknown',
  environment text NOT NULL DEFAULT 'production',
  error_category text NOT NULL DEFAULT 'general',
  summary text NOT NULL DEFAULT '',
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  hypotheses jsonb NOT NULL DEFAULT '[]'::jsonb,
  confirmed_cause text,
  resolution text,
  verification_status text NOT NULL DEFAULT 'unverified',
  last_verified_at timestamptz,
  times_recalled integer NOT NULL DEFAULT 0,
  times_confirmed integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action text NOT NULL,
  entity text NOT NULL DEFAULT '',
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE investigations ENABLE ROW LEVEL SECURITY;
ALTER TABLE requirement_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE architecture_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE debt_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE test_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE performance_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON incidents TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON investigations TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON requirement_analyses TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON architecture_analyses TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON debt_items TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON test_artifacts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON security_findings TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON performance_runs TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON knowledge_entries TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON memory_records TO anon, authenticated;
GRANT SELECT, INSERT ON audit_log TO anon, authenticated;

DROP POLICY IF EXISTS "incidents_select" ON incidents;
CREATE POLICY "incidents_select" ON incidents FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "incidents_insert" ON incidents;
CREATE POLICY "incidents_insert" ON incidents FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "incidents_update" ON incidents;
CREATE POLICY "incidents_update" ON incidents FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "incidents_delete" ON incidents;
CREATE POLICY "incidents_delete" ON incidents FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "investigations_select" ON investigations;
CREATE POLICY "investigations_select" ON investigations FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "investigations_insert" ON investigations;
CREATE POLICY "investigations_insert" ON investigations FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "investigations_update" ON investigations;
CREATE POLICY "investigations_update" ON investigations FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "investigations_delete" ON investigations;
CREATE POLICY "investigations_delete" ON investigations FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "req_select" ON requirement_analyses;
CREATE POLICY "req_select" ON requirement_analyses FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "req_insert" ON requirement_analyses;
CREATE POLICY "req_insert" ON requirement_analyses FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "req_update" ON requirement_analyses;
CREATE POLICY "req_update" ON requirement_analyses FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "req_delete" ON requirement_analyses;
CREATE POLICY "req_delete" ON requirement_analyses FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "arch_select" ON architecture_analyses;
CREATE POLICY "arch_select" ON architecture_analyses FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "arch_insert" ON architecture_analyses;
CREATE POLICY "arch_insert" ON architecture_analyses FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "arch_update" ON architecture_analyses;
CREATE POLICY "arch_update" ON architecture_analyses FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "arch_delete" ON architecture_analyses;
CREATE POLICY "arch_delete" ON architecture_analyses FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "debt_select" ON debt_items;
CREATE POLICY "debt_select" ON debt_items FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "debt_insert" ON debt_items;
CREATE POLICY "debt_insert" ON debt_items FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "debt_update" ON debt_items;
CREATE POLICY "debt_update" ON debt_items FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "debt_delete" ON debt_items;
CREATE POLICY "debt_delete" ON debt_items FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "tests_select" ON test_artifacts;
CREATE POLICY "tests_select" ON test_artifacts FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "tests_insert" ON test_artifacts;
CREATE POLICY "tests_insert" ON test_artifacts FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "tests_update" ON test_artifacts;
CREATE POLICY "tests_update" ON test_artifacts FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "tests_delete" ON test_artifacts;
CREATE POLICY "tests_delete" ON test_artifacts FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "sec_select" ON security_findings;
CREATE POLICY "sec_select" ON security_findings FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "sec_insert" ON security_findings;
CREATE POLICY "sec_insert" ON security_findings FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "sec_update" ON security_findings;
CREATE POLICY "sec_update" ON security_findings FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "sec_delete" ON security_findings;
CREATE POLICY "sec_delete" ON security_findings FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "perf_select" ON performance_runs;
CREATE POLICY "perf_select" ON performance_runs FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "perf_insert" ON performance_runs;
CREATE POLICY "perf_insert" ON performance_runs FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "perf_update" ON performance_runs;
CREATE POLICY "perf_update" ON performance_runs FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "perf_delete" ON performance_runs;
CREATE POLICY "perf_delete" ON performance_runs FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "know_select" ON knowledge_entries;
CREATE POLICY "know_select" ON knowledge_entries FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "know_insert" ON knowledge_entries;
CREATE POLICY "know_insert" ON knowledge_entries FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "know_update" ON knowledge_entries;
CREATE POLICY "know_update" ON knowledge_entries FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "know_delete" ON knowledge_entries;
CREATE POLICY "know_delete" ON knowledge_entries FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "memory_select" ON memory_records;
CREATE POLICY "memory_select" ON memory_records FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "memory_insert" ON memory_records;
CREATE POLICY "memory_insert" ON memory_records FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "memory_update" ON memory_records;
CREATE POLICY "memory_update" ON memory_records FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "memory_delete" ON memory_records;
CREATE POLICY "memory_delete" ON memory_records FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "audit_select" ON audit_log;
CREATE POLICY "audit_select" ON audit_log FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "audit_insert" ON audit_log;
CREATE POLICY "audit_insert" ON audit_log FOR INSERT TO anon, authenticated WITH CHECK (true);

CREATE INDEX IF NOT EXISTS idx_incidents_created ON incidents (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_memory_service ON memory_records (service);
CREATE INDEX IF NOT EXISTS idx_memory_category ON memory_records (error_category);
CREATE INDEX IF NOT EXISTS idx_sec_severity ON security_findings (severity);
CREATE INDEX IF NOT EXISTS idx_debt_status ON debt_items (status);
