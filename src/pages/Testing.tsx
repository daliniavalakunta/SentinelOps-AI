import { useEffect, useState } from 'react';
import { Beaker, FlaskConical, Save, TestTube2, Webhook } from 'lucide-react';
import { supabase, audit, callAIKind } from '@/lib/supabase';
import { redact } from '@/lib/engines';
import { Badge, Card, DemoTag, EmptyState, PageHeader, Spinner, useToast, downloadJSON } from '@/components/ui';

interface TestCase { id: string; type: string; name: string; steps: string[]; expected: string }
interface FailureAnalysis { test: string; error_type: string; message: string; likely_causes: string[]; debug_steps: string[] }

const SAMPLE_FAILURE_LOG = `FAILED tests/integration/test_checkout.py::test_checkout_with_coupon -
assert 500 == 200
+  where 500 = response.status_code
E  sqlalchemy.exc.OperationalError: connection pool exhausted`;

function generateTestCases(requirements: string, endpoint: string, method: string): { cases: TestCase[]; missing: string[]; exampleCode: string } {
  const cases: TestCase[] = [];
  const reqs = requirements.split('\n').map((r) => r.replace(/^[-*\d.\s]+/, '').trim()).filter((r) => r.length > 4);
  let n = 1;
  const add = (type: string, name: string, steps: string[], expected: string) =>
    cases.push({ id: `TC-${String(n++).padStart(3, '0')}`, type, name, steps, expected });

  for (const r of reqs.slice(0, 6)) {
    add('positive', `Verify: ${r.slice(0, 60)}`,
      [`Set up state required by "${r.slice(0, 40)}"`, 'Execute the main flow exactly as specified', 'Observe the outcome'],
      'Behavior matches the requirement; result is correct and persisted where applicable.');
    add('negative', `Reject invalid input for: ${r.slice(0, 50)}`,
      ['Submit malformed, empty, or out-of-range input', 'Observe system response'],
      'Request is rejected with a validation error; no partial state is written.');
    add('boundary', `Boundary check: ${r.slice(0, 50)}`,
      ['Exercise the minimum and maximum allowed values', 'Exercise one value just below/above each limit'],
      'Limits behave exactly as specified; values just outside are rejected.');
  }
  add('edge', 'Concurrent duplicate submissions', ['Issue two simultaneous equivalent requests', 'Observe final state'], 'Exactly one logical effect occurs (idempotency or deduplication).');
  add('edge', 'Dependency unavailable', ['Simulate the external dependency failing or timing out', 'Observe system response'], 'Graceful degradation with a clear error; no data corruption; retry is safe.');

  const missing = [
    !/refund|cancel|revers/i.test(requirements) && 'No refund/cancellation scenario is derivable from the requirements — confirm if one exists.',
    !/auth|permission|role/i.test(requirements) && 'No authorization case specified — who may perform this action?',
    !/rate|limit|throttle/i.test(requirements) && 'No rate-limit case specified — what happens under burst traffic?',
    !/timeout|retry/i.test(requirements) && 'No timeout/retry behavior specified for external calls.',
  ].filter(Boolean) as string[];

  const ep = endpoint.trim() || '/api/example';
  const exampleCode = [
    method.trim().toUpperCase() || 'POST', `${ep}`,
    '',
    `describe('${ep}', () => {`,
    `  it('succeeds with valid input', async () => {`,
    `    const res = await request(app).${(method || 'post').toLowerCase()}('${ep}').send(validPayload);`,
    `    expect(res.status).toBe(200);`,
    `  });`,
    `  it('rejects invalid input with 400', async () => {`,
    `    const res = await request(app).${(method || 'post').toLowerCase()}('${ep}').send({});`,
    `    expect(res.status).toBe(400);`,
    `  });`,
    `  it('rejects unauthenticated requests with 401', async () => {`,
    `    const res = await request(app).${(method || 'post').toLowerCase()}('${ep}').unset('Authorization').send(validPayload);`,
    `    expect(res.status).toBe(401);`,
    `  });`,
    `});`,
  ].join('\n');

  return { cases, missing, exampleCode };
}

function analyzeFailureLog(log: string): FailureAnalysis[] {
  const lines = log.split('\n');
  const failures: FailureAnalysis[] = [];
  const knownErrors: [RegExp, string, string[], string[]][] = [
    [/OperationalError|pool exhausted/i, 'OperationalError',
      ['Shared test database pool saturated by parallel workers', 'Session not closed in a fixture, leaking connections'],
      ['Run the failing test alone to rule out ordering effects', 'Add pool-size logging in fixture teardown', 'Check for unclosed sessions in the code path under test']],
    [/TimeoutError|timed? ?out/i, 'TimeoutError',
      ['External dependency slower than the test timeout', 'Test environment undersized vs production timing'],
      ['Increase timeout temporarily to see if the test passes slowly', 'Check whether the dependency is mocked or real', 'Look for network latency in CI runners']],
    [/AssertionError/i, 'AssertionError',
      ['Actual behavior differs from the expected value', 'Test data drifted from what the assertion assumes'],
      ['Print/log the actual value before the assertion', 'Verify fixtures and seed data are current', 'Check for recent changes to the code under test']],
    [/401|403|forbidden|unauthorized/i, 'AuthError',
      ['Auth token missing or expired in the test setup', 'Permissions changed on the test account'],
      ['Verify token generation in the fixture', 'Check the test user\'s roles against the endpoint requirements']],
    [/404|not found/i, 'NotFound',
      ['Route or resource renamed/moved', 'Test hits an environment where the feature is not deployed'],
      ['Diff the route table against the test URL', 'Confirm the target environment has the latest build']],
    [/ECONNREFUSED|connection refused/i, 'ConnectionError',
      ['Target service not running in the test environment', 'Wrong port or hostname in test config'],
      ['Verify the service starts in the test harness', 'Check test configuration for host/port drift']],
  ];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const testName = line.match(/(?:FAILED|ERROR)\s+([\w/.:]+)/)?.[1];
    for (const [re, type, causes, steps] of knownErrors) {
      if (re.test(line)) {
        if (failures.some((f) => f.error_type === type && (!testName || f.test === testName))) continue;
        failures.push({
          test: testName ?? lines[Math.max(0, i - 1)].trim().slice(0, 60) ?? 'unknown test',
          error_type: type,
          message: line.trim().slice(0, 160),
          likely_causes: causes,
          debug_steps: steps,
        });
      }
    }
  }
  if (failures.length === 0 && log.trim()) {
    failures.push({ test: 'unparsed failure', error_type: 'Unknown', message: log.trim().slice(0, 160), likely_causes: ['Signature not in the local rule set — enable Groq in Settings for LLM interpretation.'], debug_steps: ['Isolate the failing test', 'Capture full stack trace', 'Compare against the last passing run'] });
  }
  return failures;
}

export function TestingPage() {
  const { push } = useToast();
  const [tab, setTab] = useState<'generator' | 'failures' | 'api'>('generator');
  const [requirements, setRequirements] = useState('');
  const [failureLog, setFailureLog] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [method, setMethod] = useState('POST');
  const [payload, setPayload] = useState('');
  const [cases, setCases] = useState<TestCase[] | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [exampleCode, setExampleCode] = useState('');
  const [failures, setFailures] = useState<FailureAnalysis[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [artifacts, setArtifacts] = useState<{ id: string; kind: string; title: string; created_at: string }[]>([]);

  const loadArtifacts = () =>
    supabase.from('test_artifacts').select('id,kind,title,created_at').order('created_at', { ascending: false }).limit(10)
      .then(({ data }) => setArtifacts(data ?? []));

  useEffect(() => { loadArtifacts(); }, []);

  const runGenerator = async () => {
    if (!requirements.trim()) { push('error', 'Enter requirements to generate test cases.'); return; }
    setBusy(true);
    try {
      const out = generateTestCases(requirements, endpoint, method);
      setCases(out.cases);
      setMissing(out.missing);
      setExampleCode(out.exampleCode);
      await supabase.from('test_artifacts').insert({
        kind: 'generated-cases', title: `Test cases for ${endpoint.trim() || 'requirements'}`,
        input: requirements.slice(0, 4000), output: { cases: out.cases, missing: out.missing } as unknown as Record<string, unknown>,
      });
      audit('test_cases_generated', 'test_artifacts', { count: out.cases.length });
      loadArtifacts();
      push('success', `${out.cases.length} test case(s) generated and saved.`);
    } finally { setBusy(false); }
  };

  const runFailureAnalysis = async () => {
    if (!failureLog.trim()) { push('error', 'Paste the failing test output.'); return; }
    setBusy(true);
    try {
      const local = analyzeFailureLog(redact(failureLog).redacted);
      setFailures(local);
      const gateway = await callAIKind('assistant', { question: `Explain these test failures and debugging steps: ${failureLog.slice(0, 2000)}`, extra: 'Respond concisely as a test failure analysis.' });
      if (gateway?.provider === 'groq' && gateway.content) {
        await supabase.from('test_artifacts').insert({
          kind: 'failure-analysis', title: 'Failure analysis (local + Groq)',
          input: redact(failureLog).redacted.slice(0, 4000),
          output: { failures: local, llm: gateway.content } as unknown as Record<string, unknown>,
        });
      } else {
        await supabase.from('test_artifacts').insert({
          kind: 'failure-analysis', title: 'Failure analysis (local)',
          input: redact(failureLog).redacted.slice(0, 4000),
          output: { failures: local } as unknown as Record<string, unknown>,
        });
      }
      audit('failure_analyzed', 'test_artifacts', { count: local.length });
      loadArtifacts();
      push('success', 'Failure analysis saved.');
    } finally { setBusy(false); }
  };

  const runApiAssistant = async () => {
    if (!endpoint.trim()) { push('error', 'Enter an endpoint path.'); return; }
    setBusy(true);
    try {
      const out = generateTestCases(payload || endpoint, endpoint, method);
      setCases(out.cases);
      setMissing(out.missing);
      setExampleCode(out.exampleCode);
      setTab('generator');
      await supabase.from('test_artifacts').insert({
        kind: 'api-scenarios', title: `${method} ${endpoint} scenarios`,
        input: `${method} ${endpoint}\n${payload.slice(0, 2000)}`,
        output: { cases: out.cases, missing: out.missing, code: out.exampleCode } as unknown as Record<string, unknown>,
      });
      loadArtifacts();
      push('success', 'API test scenarios generated.');
    } finally { setBusy(false); }
  };

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Testing Intelligence"
        subtitle="Generate test scenarios from requirements, analyze failing test output, and design API test coverage. This tool never invents execution results — it plans and explains."
        right={<DemoTag label="PLANNING TOOL — NO EXECUTION" />}
      />

      <div className="mb-4 grid gap-4 xl:grid-cols-[380px_1fr]">
        <div className="space-y-4">
          <Card className="p-1.5">
            <div className="flex flex-wrap gap-1">
              {([['generator', 'Case generator', <Beaker size={13} />], ['failures', 'Failure analyzer', <FlaskConical size={13} />], ['api', 'API assistant', <Webhook size={13} />]] as const).map(([id, label, icon]) => (
                <button key={id} onClick={() => setTab(id)} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm ${tab === id ? 'bg-[#0ea5e9]/15 text-[#7dd3fc]' : 'text-[#8fa1c0] hover:bg-[#16203a]'}`}>{icon} {label}</button>
              ))}
            </div>
          </Card>

          {tab === 'generator' && (
            <Card className="p-4">
              <div className="space-y-3">
                <div>
                  <label className="so-label">Requirements (one per line)</label>
                  <textarea className="so-input resize-none" rows={7} value={requirements} onChange={(e) => setRequirements(e.target.value)} placeholder="- Users receive an email receipt after purchase&#10;- Purchases above $1000 require approval" />
                </div>
                <button className="so-btn-primary w-full" onClick={runGenerator} disabled={busy}>{busy ? <Spinner /> : <Beaker size={15} />} Generate test cases</button>
              </div>
            </Card>
          )}

          {tab === 'failures' && (
            <Card className="p-4">
              <div className="space-y-3">
                <div>
                  <label className="so-label">Failing test output</label>
                  <textarea className="so-input font-mono text-xs" rows={8} value={failureLog} onChange={(e) => setFailureLog(e.target.value)} placeholder="Paste the test runner output…" />
                  <button className="mt-2 so-btn-ghost so-btn-sm w-full" onClick={() => setFailureLog(SAMPLE_FAILURE_LOG)}>Load sample failure</button>
                </div>
                <button className="so-btn-primary w-full" onClick={runFailureAnalysis} disabled={busy}>{busy ? <Spinner /> : <FlaskConical size={15} />} Analyze failures</button>
              </div>
            </Card>
          )}

          {tab === 'api' && (
            <Card className="p-4">
              <div className="space-y-3">
                <div className="grid grid-cols-[80px_1fr] gap-2">
                  <div>
                    <label className="so-label">Method</label>
                    <select className="so-input" value={method} onChange={(e) => setMethod(e.target.value)}>{['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => <option key={m}>{m}</option>)}</select>
                  </div>
                  <div>
                    <label className="so-label">Endpoint path</label>
                    <input className="so-input" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="/api/v1/checkout" />
                  </div>
                </div>
                <div>
                  <label className="so-label">Request example / expected behavior</label>
                  <textarea className="so-input font-mono text-xs" rows={5} value={payload} onChange={(e) => setPayload(e.target.value)} placeholder={'{\n  "items": [...],\n  "coupon": "SAVE10"\n}'} />
                </div>
                <button className="so-btn-primary w-full" onClick={runApiAssistant} disabled={busy}>{busy ? <Spinner /> : <Webhook size={15} />} Generate API scenarios</button>
              </div>
            </Card>
          )}

          <Card className="p-4">
            <div className="mb-2 text-sm font-semibold text-[#e6ecf7]">Saved artifacts</div>
            {artifacts.length === 0 ? <p className="text-xs text-[#8fa1c0]">None yet.</p> : (
              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {artifacts.map((a) => (
                  <div key={a.id} className="flex items-center justify-between rounded-lg bg-[#0b1220] p-2.5">
                    <span className="line-clamp-1 text-sm text-[#e6ecf7]">{a.title}</span>
                    <Badge kind="local">{a.kind}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div>
          {tab === 'failures' && failures && (
            <div className="so-fade-in space-y-3">
              {failures.map((f, i) => (
                <Card key={i} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-sm text-[#e6ecf7]">{f.test}</span>
                    <Badge kind="high">{f.error_type}</Badge>
                  </div>
                  <div className="mt-2 so-code text-[11px]">{f.message}</div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <span className="so-section-title">Likely causes</span>
                      <ul className="mt-1 list-inside list-disc space-y-1 text-sm text-[#c7d2e8]">{f.likely_causes.map((c, j) => <li key={j}>{c}</li>)}</ul>
                    </div>
                    <div>
                      <span className="so-section-title">Debugging steps</span>
                      <ol className="mt-1 list-inside list-decimal space-y-1 text-sm text-[#8fa1c0]">{f.debug_steps.map((s, j) => <li key={j}>{s}</li>)}</ol>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}

          {tab !== 'failures' && cases && (
            <div className="so-fade-in space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#e6ecf7]">{cases.length} test case(s)</h3>
                <button className="so-btn-ghost so-btn-sm" onClick={() => downloadJSON('test-cases.json', { cases, missing, exampleCode })}><Save size={13} /> Export</button>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {cases.map((c) => (
                  <Card key={c.id} className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-medium text-[#e6ecf7]">{c.id} · {c.name}</span>
                      <Badge kind={c.type === 'positive' ? 'low' : c.type === 'negative' ? 'high' : c.type === 'boundary' ? 'medium' : 'critical'}>{c.type}</Badge>
                    </div>
                    <ol className="mt-2 list-inside list-decimal space-y-0.5 text-xs text-[#8fa1c0]">{c.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                    <div className="mt-2 border-t border-[#23304d] pt-2 text-xs text-[#34d399]">Expected: {c.expected}</div>
                  </Card>
                ))}
              </div>
              {missing.length > 0 && (
                <Card className="border-[#78350f]/50 bg-[#78350f]/10 p-4">
                  <h3 className="mb-2 text-sm font-semibold text-[#fcd34d]">Missing validation cases</h3>
                  <ul className="list-inside list-disc space-y-1 text-sm text-[#fcd34d]/90">{missing.map((m, i) => <li key={i}>{m}</li>)}</ul>
                </Card>
              )}
              {exampleCode && (
                <Card className="p-4">
                  <h3 className="mb-2 text-sm font-semibold text-[#e6ecf7]">Example test code</h3>
                  <div className="so-code">{exampleCode}</div>
                </Card>
              )}
            </div>
          )}

          {!cases && !(tab === 'failures' && failures) && (
            <EmptyState icon={<TestTube2 size={22} />} title="Nothing generated yet" message="Use a tool on the left to generate test cases or analyze a failure." />
          )}
        </div>
      </div>
    </div>
  );
}
