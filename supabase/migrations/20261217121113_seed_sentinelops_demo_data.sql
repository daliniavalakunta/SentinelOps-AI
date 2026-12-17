/*
# Seed SentinelOps demo data (marked DEMO DATA in the UI)

1. Purpose
- Provides the 10 demonstration scenarios from the product spec: db connection pool
  exhaustion, API gateway failure, deployment config failure, circular dependencies,
  duplicate code debt, failed integration test, exposed secret, slow API, repeated
  incident, plus knowledge records, security findings and performance metrics.
- A historical VERIFIED memory record for db pool exhaustion enables the
  "learning cycle" demo: a new unverified incident of the same category can recall it.

2. Tables modified
- incidents, memory_records, debt_items, security_findings, knowledge_entries,
  test_artifacts, performance_runs, architecture_analyses, requirement_analyses,
  audit_log.

3. Security
- No changes; inserts only.
*/

INSERT INTO incidents (title, service, environment, severity, status, description, raw_log, verified_cause, resolution, confirmed_by_engineer, created_at) VALUES
(
  'Database connection pool exhausted on checkout service',
  'checkout-service', 'production', 'critical', 'resolved',
  'Checkout API began returning HTTP 500 after a marketing campaign increased traffic. Pool wait times spiked before errors appeared.',
  E'2026-12-15T09:02:11Z INFO  pool: acquired connection (active=48/50)\n2026-12-15T09:02:14Z WARN  pool: wait queue timeout after 5000ms (active=50/50)\n2026-12-15T09:02:16Z ERROR TimeoutError: acquiring connection from pool timed out\n2026-12-15T09:02:19Z ERROR sqlalchemy.exc.OperationalError: (psycopg2.OperationalError) connection pool exhausted\n2026-12-15T09:02:31Z ERROR HTTP 500 GET /api/checkout 503ms',
  'A scheduled reporting job opened long-lived transactions that held pool connections during peak traffic, exhausting the 50-connection pool.',
  'Moved the reporting job to a separate read replica pool and lowered statement timeout; pool wait queue returned to normal.',
  true, now() - interval '2 days'
),
(
  'API gateway 503s after config deploy',
  'api-gateway', 'production', 'high', 'investigating',
  'Gateway returns intermittent 503s for ~10% of requests after a route configuration rollout.',
  E'2026-12-17T08:41:02Z ERROR upstream connection refused for payments-service:8080\n2026-12-17T08:41:05Z WARN  health check failed for upstream payments-service (attempt 3/3)\n2026-12-17T08:41:06Z ERROR 503 Service Unavailable returned to client 10.2.4.19\n2026-12-17T08:41:20Z INFO  route /v1/payments/** reloaded with 0 errors\n2026-12-17T08:41:22Z ERROR upstream connection refused for payments-service:8080',
  NULL, NULL, false, now() - interval '5 hours'
),
(
  'Deployment failure: missing environment variable in staging',
  'deploy-pipeline', 'staging', 'medium', 'resolved',
  'Staging rollout of order-service crashed at boot; pod restart loop for 6 minutes.',
  E'2026-12-16T14:12:00Z INFO  deploy order-service@2.14.0 to staging\n2026-12-16T14:12:09Z ERROR FATAL: required env var ORDER_TAX_PROVIDER_URL is not set\n2026-12-16T14:12:10Z ERROR process exited with code 1 (restart 1/5)\n2026-12-16T14:12:44Z INFO  deploy aborted by pipeline guard',
  'The 2.14.0 release added a new required env var that was not added to the staging config manifest.',
  'Added ORDER_TAX_PROVIDER_URL to the staging manifest and re-ran the rollout.',
  true, now() - interval '1 day'
),
(
  'Checkout 500 spike (recurrence) — similar to Dec 15 pool exhaustion',
  'checkout-service', 'production', 'high', 'investigating',
  'Second 500 spike on checkout in three days. Error signatures match the December 15 pool exhaustion incident.',
  E'2026-12-17T10:15:41Z WARN  pool: wait queue timeout after 5000ms (active=50/50)\n2026-12-17T10:15:44Z ERROR TimeoutError: acquiring connection from pool timed out\n2026-12-17T10:15:50Z ERROR HTTP 500 GET /api/checkout 512ms\n2026-12-17T10:16:02Z ERROR sqlalchemy.exc.OperationalError: (psycopg2.OperationalError) connection pool exhausted',
  NULL, NULL, false, now() - interval '2 hours'
);

INSERT INTO memory_records (project, service, environment, error_category, summary, evidence, hypotheses, confirmed_cause, resolution, verification_status, last_verified_at, times_recalled, times_confirmed, created_at) VALUES
(
  'demo', 'checkout-service', 'production', 'resource-exhaustion',
  'Connection pool exhaustion on checkout-service caused HTTP 500s during peak traffic.',
  '["pool wait queue timeout after 5000ms", "TimeoutError acquiring connection", "active=50/50 connections"]'::jsonb,
  '["Long-lived transactions holding connections", "Connection leak in un-closed sessions", "Traffic spike exceeding pool size"]'::jsonb,
  'Scheduled reporting job held long transactions against the primary pool during peak traffic.',
  'Moved reporting job to a read-replica pool; added statement timeout; verified pool wait queue stayed under 200ms for 24h.',
  'verified', now() - interval '2 days', 1, 1, now() - interval '2 days'
);

INSERT INTO memory_records (project, service, environment, error_category, summary, evidence, hypotheses, verification_status, created_at) VALUES
(
  'demo', 'api-gateway', 'production', 'connectivity',
  'Gateway 503s after route config rollout; payments-service upstream refused connections.',
  '["upstream connection refused for payments-service:8080", "health check failed attempt 3/3"]'::jsonb,
  '["payments-service not listening on :8080 after deploy", "Network policy blocking gateway to service", "Service scaled to zero"]'::jsonb,
  'unverified', now() - interval '5 hours'
);

INSERT INTO debt_items (title, language, module, code_snippet, findings, severity, status, created_at) VALUES
(
  'Duplicated pricing calculation in checkout and invoices',
  'python', 'billing',
  E'def calc_total_cart(items, coupon=None):\n    t = 0\n    for i in items:\n        t = t + (i["price"] * i["qty"])  # duplicated rounding logic\n    if coupon:\n        t = t - coupon["amount"]\n    return round(t, 2)\n\ndef calc_total_invoice(lines, discount=None):\n    t = 0\n    for l in lines:\n        t = t + (l["price"] * l["qty"])  # same logic copy-pasted\n    if discount:\n        t = t - discount["amount"]\n    return round(t, 2)',
  '[{"rule":"duplicated-code","severity":"high","message":"calc_total_cart and calc_total_invoice implement identical pricing logic; tax/coupon fixes must be applied twice.","evidence":"two functions with matching bodies"},{"rule":"long-function","severity":"low","message":"Both functions will grow complex as pricing rules expand."}]'::jsonb,
  'high', 'open', now() - interval '3 days'
);

INSERT INTO security_findings (kind, title, severity, component, evidence, recommendation, status, created_at) VALUES
(
  'secret', 'Hardcoded database password in deployed log sample',
  'critical', 'checkout-service logs',
  'Evidence redacted: password=******** (string literal matching credential pattern in log line 4 of submitted sample)',
  'Rotate the exposed credential immediately, remove it from logs by redacting before persistence, and move the secret to a secret manager.',
  'open', now() - interval '1 day'
),
(
  'code', 'SQL built via string concatenation in legacy report endpoint',
  'high', 'reports-api',
  'Pattern detected: cursor.execute(f"SELECT ... WHERE id = {user_input}") — string interpolation into SQL',
  'Use parameterized queries / bound arguments instead of f-string interpolation.',
  'open', now() - interval '4 days'
);

INSERT INTO knowledge_entries (kind, title, content, tags, created_at) VALUES
(
  'decision', 'Adopt read-replica pool for analytical jobs',
  '{"context":"Reporting jobs exhausted the primary connection pool during peak traffic.","decision":"All analytical/reporting jobs must use a dedicated read-replica connection pool.","alternatives":["Increase primary pool size (rejected: shifts the bottleneck to the database)","Queue-based job scheduling (deferred: adds infra complexity)"],"consequences":"Reporting latency slightly higher; primary pool stable at peak. Reviewed quarterly."}'::jsonb,
  ARRAY['database','capacity'], now() - interval '2 days'
),
(
  'handover', 'Payments platform handover — December sprint',
  '{"completed":["New refund flow shipped to production","Chargeback webhook retries hardened"],"pending":["3DS2 migration for EU cards (design approved, not started)","Deprecate legacy /v0/charges endpoint (waiting on 2 merchants)"],"known_problems":["payments-service occasionally drops below 2 replicas under burst traffic; HPA window being tuned"],"documentation":["Runbook: payments on-call (wiki/payments-runbook)","Architecture diagram: wiki/payments-arch"]}'::jsonb,
  ARRAY['payments','handover'], now() - interval '6 days'
),
(
  'discussion', 'Incident review — API gateway 503 rollout',
  '{"decisions":["All gateway route changes require a canary with 5% traffic for 15 minutes","Health-check failure threshold raised from 3 to 5 during deploys"],"action_items":["Add payments-service readiness probe to gateway deploy checklist (owner: Priya)","Document rollback procedure for route configs (owner: Marcus)"],"unresolved":["Why did payments-service refuse connections rather than returning errors — investigate startup ordering"]}'::jsonb,
  ARRAY['incidents','gateway'], now() - interval '5 hours'
);

INSERT INTO test_artifacts (kind, title, input, output, created_at) VALUES
(
  'failure-analysis', 'Integration test failure: checkout API returns 500',
  E'FAILED tests/integration/test_checkout.py::test_checkout_with_coupon -\nassert 500 == 200\n+  where 500 = response.status_code\nE  sqlalchemy.exc.OperationalError: connection pool exhausted',
  '{"failures":[{"test":"test_checkout_with_coupon","error_type":"OperationalError","message":"connection pool exhausted","likely_causes":["Shared test database pool saturated by parallel workers","Session not closed in fixture, leaking connections"],"debug_steps":["Run the failing test alone with -p no:randomly to rule out ordering","Add pool size logging in the test fixture teardown","Check for unclosed sessions in the coupon code path"]}],"summary":1}'::jsonb,
  now() - interval '1 day'
);

INSERT INTO performance_runs (name, metrics, anomalies, bottlenecks, created_at) VALUES
(
  'checkout-service API latency (DEMO DATA)',
  '[{"ts":"2026-12-16T00:00:00Z","p95_ms":210,"cpu_pct":41,"mem_pct":55,"db_wait_ms":12},{"ts":"2026-12-16T06:00:00Z","p95_ms":230,"cpu_pct":44,"mem_pct":56,"db_wait_ms":15},{"ts":"2026-12-16T12:00:00Z","p95_ms":310,"cpu_pct":58,"mem_pct":61,"db_wait_ms":38},{"ts":"2026-12-17T00:00:00Z","p95_ms":380,"cpu_pct":63,"mem_pct":66,"db_wait_ms":52},{"ts":"2026-12-17T06:00:00Z","p95_ms":460,"cpu_pct":71,"mem_pct":72,"db_wait_ms":88},{"ts":"2026-12-17T12:00:00Z","p95_ms":640,"cpu_pct":84,"mem_pct":79,"db_wait_ms":140}]'::jsonb,
  '[{"metric":"p95_ms","index":5,"value":640,"zscore":2.9,"note":"p95 latency 3.0x baseline, sustained upward trend"},{"metric":"db_wait_ms","index":5,"value":140,"zscore":3.1,"note":"Database wait time climbing faster than CPU — DB-side contention"}]'::jsonb,
  '[{"bottleneck":"database connection wait","evidence":"db_wait_ms grows superlinearly while cpu_pct grows linearly","recommendation":"Inspect pool sizing and long transactions before scaling app tier"}]'::jsonb,
  now() - interval '3 hours'
);

INSERT INTO architecture_analyses (name, description, components, analysis, created_at) VALUES
(
  'E-commerce platform (DEMO DATA)',
  'Core services for storefront, checkout, payments and supporting infrastructure.',
  '[{"id":"gateway","label":"API Gateway","type":"edge","deps":["auth","catalog","checkout"]},{"id":"auth","label":"Auth Service","type":"service","deps":["users-db"]},{"id":"catalog","label":"Catalog Service","type":"service","deps":["catalog-db","search"]},{"id":"checkout","label":"Checkout Service","type":"service","deps":["orders-db","payments","inventory"]},{"id":"payments","label":"Payments Service","type":"service","deps":["ledger-db","fraud"]},{"id":"inventory","label":"Inventory Service","type":"service","deps":["orders-db"]},{"id":"fraud","label":"Fraud Scoring","type":"service","deps":["ledger-db"]},{"id":"search","label":"Search Indexer","type":"service","deps":["catalog-db"]},{"id":"orders-db","label":"Orders DB","type":"datastore","deps":[]},{"id":"catalog-db","label":"Catalog DB","type":"datastore","deps":[]},{"id":"ledger-db","label":"Ledger DB","type":"datastore","deps":[]},{"id":"users-db","label":"Users DB","type":"datastore","deps":[]}]'::jsonb,
  '{"high_fan_in":[{"id":"orders-db","in_degree":2},{"id":"catalog-db","in_degree":2}],"suggestions":["orders-db is shared by checkout and inventory — consider event-driven inventory updates to reduce coupling","ledger-db fan-in from payments and fraud is acceptable but both are on the checkout critical path"],"critical_path":["gateway","checkout","payments","ledger-db"]}'::jsonb,
  now() - interval '7 days'
);

INSERT INTO requirement_analyses (project_name, original_requirements, updated_requirements, business_objectives, constraints, clarifier, scope_impact, tasks, effort, created_at) VALUES
(
  'Customer loyalty program (DEMO DATA)',
  E'- Customers earn 1 point per dollar on eligible purchases\n- Points can be redeemed for discounts at checkout\n- Points expire after 12 months of inactivity\n- Admin can adjust point balances manually',
  E'- Customers earn 1 point per dollar on eligible purchases\n- Points can be redeemed for discounts at checkout\n- Points expire after 12 months of inactivity\n- Admin can adjust point balances manually\n- NEW: Points can be gifted between family accounts\n- CHANGED: Expiration shortens to 6 months of inactivity\n- NEW: Integration with the mobile app wallet',
  'Increase repeat purchase rate by 15% in two quarters.',
  'Must run on existing orders database; mobile team has capacity in Q1 only.',
  '{"ambiguities":["Which purchases are eligible — is gift-card purchase excluded?","Do gifted points reset the expiration clock for the recipient?","Is wallet integration a read-only display or can customers redeem from the wallet?"],"missing":["No statement of refund handling for redeemed points","No compliance/privacy note for family account linking"],"conflicts":["Shortening expiration to 6 months conflicts with the goal of increasing repeat purchases for infrequent buyers — flag to business owner"],"questions":["Are points earned on tax or pre-tax amounts?","What happens to gifted points when one family account is closed?"]}'::jsonb,
  '{"added_features":[{"name":"Point gifting between family accounts","impact":"high","modules":["points-ledger","accounts","fraud"]},{"name":"Mobile wallet integration","impact":"medium","modules":["mobile-api","points-ledger"]}],"changed_features":[{"name":"Expiration 12 → 6 months","impact":"high","modules":["points-ledger","expiry-job","notifications"]}],"expansion_estimate":"Scope grew by roughly 60–80% versus the original feature set: two new features plus a behavioral change touching the ledger core.","affected_modules":["points-ledger","expiry-job","accounts","mobile-api","notifications","fraud"]}'::jsonb,
  '[{"title":"Model point gifting in the ledger (double-entry, source account, target account)","risk":"high","order":1,"depends_on":[],"acceptance":["Gifted points appear in both balances atomically","Ledger reversal works on refund"]},{"title":"Implement 6-month expiration policy with configurable parameter","risk":"medium","order":2,"depends_on":[],"acceptance":["Expiry job honors per-program configuration","Notifications fire 14 days before expiry"]},{"title":"Family account linking service with consent capture","risk":"high","order":2,"depends_on":[],"acceptance":["Link requires consent from both accounts","Unlink freezes pending gifts"]},{"title":"Wallet read API for mobile app","risk":"low","order":3,"depends_on":["Model point gifting in the ledger (double-entry, source account, target account)"],"acceptance":["Balance endpoint returns earned, gifted-in, expiring-soon buckets"]},{"title":"Wallet redemption flow (phase 2)","risk":"medium","order":4,"depends_on":["Wallet read API for mobile app"],"acceptance":["Redeem from wallet passes the same fraud checks as checkout"]}]'::jsonb,
  '{"assumptions":["Ledger supports double-entry without schema redesign","Mobile team delivers API contract by end of Q1"],"ranges":[{"task":"Model point gifting in the ledger (double-entry, source account, target account)","low_days":8,"high_days":15,"why":"Core money-movement logic; heavy testing burden"},{"task":"Implement 6-month expiration policy with configurable parameter","low_days":3,"high_days":6,"why":"Job change plus notification wiring"},{"task":"Family account linking service with consent capture","low_days":6,"high_days":12,"why":"New identity surface with privacy implications"},{"task":"Wallet read API for mobile app","low_days":3,"high_days":5,"why":"Thin read endpoint over existing balances"},{"task":"Wallet redemption flow (phase 2)","low_days":5,"high_days":10,"why":"Duplicates checkout redemption paths; fraud integration"}],"high_risk":["Family account linking service with consent capture","Model point gifting in the ledger (double-entry, source account, target account)"],"disclaimer":"AI-assisted ranges for planning only. Not commitments."}'::jsonb,
  now() - interval '4 days'
);

INSERT INTO audit_log (action, entity, detail) VALUES
('demo_seed', 'workspace', '{"note":"SentinelOps demo workspace initialized","data_label":"DEMO DATA"}'::jsonb);
