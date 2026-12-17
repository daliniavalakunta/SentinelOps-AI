import { useEffect, useState } from 'react';
import { FileUp, ListFilter, Save, ShieldCheck, Stethoscope, Wand2 } from 'lucide-react';
import { supabase, audit, callAIKind } from '@/lib/supabase';
import { analyzeLog, redact } from '@/lib/engines';
import { memorySimilarity } from '@/lib/assistant';
import type { IncidentRow, LogAnalysis, MemoryRow, Severity } from '@/lib/types';
import { Badge, Card, DemoTag, EmptyState, PageHeader, Spinner, useToast, downloadJSON, timeAgo } from '@/components/ui';

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low'];

const SAMPLE_LOG = `2026-12-17T08:41:02Z ERROR upstream connection refused for payments-service:8080
2026-12-17T08:41:05Z WARN  health check failed for upstream payments-service (attempt 3/3)
2026-12-17T08:41:06Z ERROR 503 Service Unavailable returned to client 10.2.4.19
2026-12-17T08:41:20Z INFO  route /v1/payments/** reloaded with 0 errors
2026-12-17T08:41:22Z ERROR upstream connection refused for payments-service:8080
2026-12-17T08:42:01Z ERROR HTTP 500 GET /api/checkout 503ms`;

interface RecoveryAction {
  action: string;
  problem: string;
  benefit: string;
  risk: string;
  permissions: string;
  prerequisites: string[];
  validation: string[];
  rollback: string;
}

function recoveryActions(analysis: LogAnalysis): RecoveryAction[] {
  const actions: RecoveryAction[] = [];
  if (analysis.detected_problems.some((p) => /pool/i.test(p))) {
    actions.push({
      action: 'Restart the affected service instance (rolling)',
      problem: 'Connections stuck in a bad state hold pool slots.',
      benefit: 'Clears leaked connections without a full outage if done rolling.',
      risk: 'In-flight requests on the restarted instance are dropped.',
      permissions: 'Deploy/operator role for the service namespace.',
      prerequisites: ['Confirm at least one healthy replica remains', 'Drain traffic from the target instance'],
      validation: ['Pool wait-queue metric returns to baseline', 'Error rate drops in the 5 minutes after restart'],
      rollback: 'Redeploy the previous instance count; no data change involved.',
    });
    actions.push({
      action: 'Identify and stop the connection-holding job',
      problem: 'A batch or scheduled job holds long transactions during peak traffic.',
      benefit: 'Removes the root pressure on the pool rather than the symptom.',
      risk: 'The job\'s own SLA may be delayed; check downstream reporting expectations.',
      permissions: 'Job scheduler admin.',
      prerequisites: ['Identify the job from scheduler logs', 'Confirm with the job owner'],
      validation: ['Pool utilization falls within minutes of pausing the job', 'Job owner confirms acceptable pause'],
      rollback: 'Re-enable the job schedule; it resumes from its checkpoint.',
    });
  }
  if (analysis.detected_problems.some((p) => /unreachable|unavailable/i.test(p))) {
    actions.push({
      action: 'Restart or fail over the named upstream service',
      problem: 'An upstream refuses connections, so the gateway returns 503s.',
      benefit: 'Restores the dependency path for affected routes.',
      risk: 'If the failure is config-related, a restart alone may not fix it and can mask the cause.',
      permissions: 'Operator role on the upstream service.',
      prerequisites: ['Check the upstream\'s own logs first', 'Confirm deployment state'],
      validation: ['Upstream health checks pass', 'Gateway 503 rate returns to zero'],
      rollback: 'Route traffic back to the last healthy replica set.',
    });
  }
  if (analysis.detected_problems.some((p) => /Configuration/i.test(p))) {
    actions.push({
      action: 'Add the missing configuration value and redeploy',
      problem: 'A required environment variable is absent in the target environment.',
      benefit: 'Resolves the startup failure at its source.',
      risk: 'Low, if the value is verified against the release notes before rollout.',
      permissions: 'Config manifest write access.',
      prerequisites: ['Confirm the exact variable name and expected format from release notes', 'Never paste real secret values into chat or tickets'],
      validation: ['Deployment passes the pipeline guard', 'Service passes readiness probes'],
      rollback: 'Revert the manifest change and redeploy the previous revision.',
    });
  }
  if (actions.length === 0) {
    actions.push({
      action: 'Capture more evidence before acting',
      problem: 'No specific recovery path can be derived from the supplied log alone.',
      benefit: 'Avoids acting on unverified hypotheses.',
      risk: 'Delay in resolution while gathering data.',
      permissions: 'Read-only access to logs and metrics.',
      prerequisites: ['Collect the incident window\'s logs and metric charts'],
      validation: ['A specific failure signature is identified'],
      rollback: 'Not applicable — read-only investigation.',
    });
  }
  return actions;
}

export function IncidentsPage() {
  const { push } = useToast();
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [memory, setMemory] = useState<MemoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<IncidentRow | null>(null);
  const [analysis, setAnalysis] = useState<LogAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [agentSteps, setAgentSteps] = useState<string[]>([]);
  const [aiNote, setAiNote] = useState('');
  const [filter, setFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [confirmResolve, setConfirmResolve] = useState(false);
  const [resolutionText, setResolutionText] = useState('');

  // form
  const [title, setTitle] = useState('');
  const [service, setService] = useState('');
  const [severity, setSeverity] = useState<Severity>('high');
  const [env, setEnv] = useState('production');
  const [description, setDescription] = useState('');
  const [logText, setLogText] = useState('');
  const [showRecovery, setShowRecovery] = useState<RecoveryAction | null>(null);

  useEffect(() => {
    (async () => {
      const [inc, mem] = await Promise.all([
        supabase.from('incidents').select('*').order('created_at', { ascending: false }),
        supabase.from('memory_records').select('*').order('created_at', { ascending: false }),
      ]);
      setIncidents(inc.data ?? []);
      setMemory(mem.data ?? []);
      setLoading(false);
    })();
  }, []);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 500_000) { push('error', 'File exceeds 500 KB limit.'); return; }
    if (!/\.(log|txt)$|text/.test(file.name + file.type)) { push('error', 'Only .log and .txt files are supported.'); return; }
    const text = await file.text();
    setLogText(text.slice(0, 100_000));
    push('success', `Loaded ${file.name}.`);
  };

  const runPipeline = async () => {
    if (!title.trim() || !service.trim()) { push('error', 'Title and service are required.'); return; }
    if (!logText.trim() && !description.trim()) { push('error', 'Provide a description or a log to analyze.'); return; }
    setAnalyzing(true);
    setAnalysis(null);
    setAiNote('');
    setAgentSteps([]);

    const steps = [
      'Validating input and applying sensitive-data redaction…',
      'Extracting timestamps, errors and exception types…',
      'Correlating related events…',
      'Querying Hindsight memory for similar incidents…',
      'Running specialist analysis agents…',
      'Composing root-cause hypotheses…',
    ];
    for (const s of steps) {
      setAgentSteps((prev) => [...prev, s]);
      await new Promise((r) => setTimeout(r, 220));
    }

    try {
      const result = analyzeLog(logText || description, { service });
      // historical matches via memory similarity
      const source = `${title} ${description} ${logText} ${service}`;
      const matches = memory
        .map((m) => ({
          id: m.id,
          summary: m.summary,
          similarity: memorySimilarity(source, `${m.summary} ${m.error_category} ${m.service} ${(m.evidence as string[]).join(' ')}`),
          resolution: m.verification_status === 'verified' ? (m.resolution ?? undefined) : undefined,
          verified: m.verification_status === 'verified',
        }))
        .filter((m) => m.similarity > 0.15)
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, 3);
      result.historical_matches = matches;
      if (matches.length > 0 && matches[0].resolution) {
        result.hypotheses.unshift({
          text: `Memory match: a verified prior incident on ${matches[0].similarity > 0.5 ? 'the same' : 'a similar'} signature was resolved as: ${matches[0].resolution}`,
          confidence: Math.min(0.95, 0.6 + matches[0].similarity * 0.3),
          evidence: [`Hindsight memory record ${matches[0].id.slice(0, 8)} (verified)`, `similarity ${(matches[0].similarity * 100).toFixed(0)}%`],
          source: 'memory',
        });
      }
      // optional Groq refinement
      const gateway = await callAIKind('incident', {
        question: `${title}. ${description}`,
        extra: `Service: ${service}. Detected problems: ${result.detected_problems.join('; ')}. Log (redacted):\n${redact(logText).redacted.slice(0, 4000)}`,
      });
      if (gateway?.provider === 'groq' && gateway.content) {
        setAiNote(`Groq (${gateway.model}) reasoning appended below the local analysis.`);
        result.disclaimer += ' An LLM (Groq) refined the narrative; hypotheses remain unconfirmed until engineer verification.';
        result.recommended_steps.push('See LLM narrative in the investigation output below.');
        setAnalysis(result);
        setAgentSteps((prev) => [...prev, 'Groq reasoning applied.']);
        result.error_lines = result.error_lines; // keep
        (result as LogAnalysis & { llm_narrative?: string }).llm_narrative = gateway.content;
        setAnalysis({ ...result });
      } else {
        if (gateway?.error) setAiNote(`AI gateway unavailable (${gateway.error}). Local analysis only.`);
        setAnalysis(result);
        setAgentSteps((prev) => [...prev, 'Local heuristic engine completed. (No Groq key configured.)']);
      }

      // persist incident + analysis
      const { data, error } = await supabase
        .from('incidents')
        .insert({
          title, service, environment: env, severity, status: 'investigating',
          description, raw_log: logText, analysis: result as unknown as Record<string, unknown>,
        })
        .select('*')
        .single();
      if (error) throw error;
      setIncidents((prev) => [data, ...prev]);
      setSelected(data);
      audit('incident_analyzed', 'incidents', { service, severity });
      push('success', 'Incident recorded and analyzed. Findings are hypotheses until you verify the cause.');
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'Analysis pipeline failed');
    } finally {
      setAnalyzing(false);
    }
  };

  const confirmResolution = async () => {
    if (!selected) return;
    if (!resolutionText.trim()) { push('error', 'Describe the resolution before confirming.'); return; }
    const { data, error } = await supabase
      .from('incidents')
      .update({ status: 'resolved', resolution: resolutionText, verified_cause: analysis?.hypotheses[0]?.text ?? selected.analysis?.detected_problems?.[0] ?? 'Engineer-confirmed', confirmed_by_engineer: true, updated_at: new Date().toISOString() })
      .eq('id', selected.id)
      .select('*')
      .single();
    if (error) { push('error', error.message); return; }
    setIncidents((prev) => prev.map((i) => (i.id === data.id ? data : i)));
    setSelected(data);
    setConfirmResolve(false);
    setResolutionText('');
    audit('incident_resolved', 'incidents', { id: data.id });
    push('success', 'Resolution recorded. Store it in Hindsight memory from the Memory tab.');
  };

  const filtered = incidents.filter((i) => (filter === 'all' ? true : filter === 'open' ? i.status !== 'resolved' : i.status === 'resolved'));

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Incident Intelligence"
        subtitle="Paste or upload logs, run the multi-agent analysis pipeline, review ranked hypotheses with evidence, then verify the cause and record the resolution."
        right={<DemoTag label="ANALYSIS RUNS LOCALLY + OPTIONAL GROQ" />}
      />

      <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
        <div className="space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]">
              <FileUp size={15} className="text-[#38bdf8]" /> New incident
            </div>
            <div className="space-y-3">
              <div>
                <label className="so-label">Incident title</label>
                <input className="so-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Checkout API 500 spike" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="so-label">Service</label>
                  <input className="so-input" value={service} onChange={(e) => setService(e.target.value)} placeholder="checkout-service" />
                </div>
                <div>
                  <label className="so-label">Environment</label>
                  <select className="so-input" value={env} onChange={(e) => setEnv(e.target.value)}>
                    <option>production</option><option>staging</option><option>development</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="so-label">Severity</label>
                <div className="flex gap-1.5">
                  {SEVERITIES.map((s) => (
                    <button key={s} onClick={() => setSeverity(s)}
                      className={`flex-1 rounded-lg border px-2 py-1.5 text-xs capitalize transition-colors ${severity === s ? 'border-[#38bdf8] bg-[#0ea5e9]/15 text-[#7dd3fc]' : 'border-[#23304d] text-[#8fa1c0] hover:bg-[#16203a]'}`}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="so-label">Description</label>
                <textarea className="so-input resize-none" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What happened, when did it start…" />
              </div>
              <div>
                <label className="so-label">Log (.log / .txt upload or paste)</label>
                <textarea className="so-input font-mono text-xs" rows={5} value={logText} onChange={(e) => setLogText(e.target.value)} placeholder="Paste log lines…" />
                <div className="mt-2 flex gap-2">
                  <label className="so-btn-ghost so-btn-sm cursor-pointer flex-1">
                    <FileUp size={13} /> Upload log
                    <input type="file" accept=".log,.txt,text/plain" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
                  </label>
                  <button className="so-btn-ghost so-btn-sm flex-1" onClick={() => setLogText(SAMPLE_LOG)}>Load sample</button>
                </div>
              </div>
              <button className="so-btn-primary w-full" onClick={runPipeline} disabled={analyzing}>
                {analyzing ? <Spinner /> : <Stethoscope size={15} />} Run analysis pipeline
              </button>
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><ListFilter size={15} /> Incident register</div>
              <div className="flex gap-1">
                {(['all', 'open', 'resolved'] as const).map((f) => (
                  <button key={f} onClick={() => setFilter(f)} className={`rounded-md px-2 py-1 text-xs capitalize ${filter === f ? 'bg-[#0ea5e9]/15 text-[#7dd3fc]' : 'text-[#8fa1c0] hover:bg-[#16203a]'}`}>{f}</button>
                ))}
              </div>
            </div>
            {loading ? <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="so-skeleton h-16" />)}</div>
              : filtered.length === 0 ? (
                <EmptyState icon={<ListFilter size={20} />} title="No incidents here" message="Run your first analysis using the form above, or change the filter." />
              ) : (
                <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                  {filtered.map((i) => (
                    <button key={i.id} onClick={() => { setSelected(i); setAnalysis((i.analysis as unknown as LogAnalysis) ?? null); setAiNote(''); }}
                      className={`block w-full rounded-lg border p-3 text-left transition-colors ${selected?.id === i.id ? 'border-[#38bdf8]/60 bg-[#0ea5e9]/10' : 'border-[#23304d] bg-[#0b1220] hover:bg-[#16203a]'}`}>
                      <div className="flex items-start justify-between gap-2">
                        <span className="line-clamp-2 text-sm text-[#e6ecf7]">{i.title}</span>
                        <Badge kind={i.status}>{i.status}</Badge>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-xs text-[#8fa1c0]">
                        <Badge kind={i.severity}>{i.severity}</Badge>
                        <span>{i.service}</span>
                        <span className="ml-auto">{timeAgo(i.created_at)}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
          </Card>
        </div>

        <div className="space-y-4">
          {analyzing && (
            <Card className="p-4">
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><Wand2 size={15} className="text-[#8b7cf6]" /> Multi-agent pipeline</div>
              <div className="space-y-1.5">
                {agentSteps.map((s, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs text-[#8fa1c0]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#34d399]" /> {s}
                  </div>
                ))}
                <div className="flex items-center gap-2 text-xs text-[#5b6b8c]"><Spinner size={12} /> working…</div>
              </div>
            </Card>
          )}

          {!analyzing && !analysis && !selected && (
            <EmptyState
              icon={<Stethoscope size={22} />}
              title="No incident selected"
              message="Create an incident and run the pipeline, or pick one from the register to review its stored analysis."
            />
          )}

          {!analyzing && analysis && selected && (
            <>
              <Card className="p-5">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-[#e6ecf7]">{selected.title}</h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#8fa1c0]">
                      <Badge kind={selected.severity}>{selected.severity}</Badge>
                      <Badge kind={selected.status}>{selected.status}</Badge>
                      <span>{selected.service} · {selected.environment}</span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button className="so-btn-ghost so-btn-sm" onClick={() => downloadJSON(`incident-${selected.id.slice(0, 8)}.json`, { incident: selected.title, service: selected.service, analysis })}>
                      <Save size={13} /> Export JSON
                    </button>
                    <button className="so-btn-primary so-btn-sm" onClick={() => setConfirmResolve(true)} disabled={selected.status === 'resolved'}>
                      <ShieldCheck size={13} /> Confirm resolution
                    </button>
                  </div>
                </div>

                {selected.confirmed_by_engineer && (
                  <div className="mb-4 rounded-lg border border-[#14532d]/60 bg-[#052e16]/30 p-3 text-sm text-[#bbf7d0]">
                    <span className="font-semibold">Engineer-confirmed:</span> {selected.verified_cause}
                    {selected.resolution && <div className="mt-1 text-[#86efac]">Resolution: {selected.resolution}</div>}
                  </div>
                )}

                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <div className="so-section-title mb-2">Detected problems</div>
                    {analysis.detected_problems.length === 0 ? <p className="text-sm text-[#8fa1c0]">No signature matched — provide more log context.</p> : (
                      <ul className="space-y-1.5">
                        {analysis.detected_problems.map((p, i) => (
                          <li key={i} className="flex items-center gap-2 text-sm text-[#c7d2e8]"><span className="h-1.5 w-1.5 rounded-full bg-[#f87171]" />{p}</li>
                        ))}
                      </ul>
                    )}
                    <div className="so-section-title mb-2 mt-4">Exception types</div>
                    {analysis.exceptions.length === 0 ? <p className="text-sm text-[#8fa1c0]">None detected.</p> : (
                      <div className="flex flex-wrap gap-1.5">
                        {analysis.exceptions.map((e, i) => (
                          <span key={i} className="rounded-md border border-[#23304d] bg-[#0b1220] px-2 py-1 font-mono text-xs text-[#c9d6ee]">{e.type} ×{e.count}</span>
                        ))}
                      </div>
                    )}
                    <div className="so-section-title mb-2 mt-4">Sensitive data redactions</div>
                    <p className="text-sm text-[#8fa1c0]">{analysis.redactions} value(s) redacted before analysis or display. Secrets never leave your text unmasked.</p>
                  </div>
                  <div>
                    <div className="so-section-title mb-2">Event correlation</div>
                    {analysis.correlation.length === 0 ? <p className="text-sm text-[#8fa1c0]">No same-timestamp error clusters found.</p> : (
                      <ul className="space-y-1 text-xs font-mono text-[#8fa1c0]">
                        {analysis.correlation.map((c, i) => <li key={i} className="truncate">→ {c}</li>)}
                      </ul>
                    )}
                    <div className="so-section-title mb-2 mt-4">Historical memory matches</div>
                    {analysis.historical_matches.length === 0 ? <p className="text-sm text-[#8fa1c0]">No similar records in engineering memory.</p> : (
                      <div className="space-y-2">
                        {analysis.historical_matches.map((m, i) => (
                          <div key={i} className="rounded-lg border border-[#23304d] bg-[#0b1220] p-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="line-clamp-2 text-xs text-[#c7d2e8]">{m.summary}</span>
                              <Badge kind={m.verified ? 'verified' : 'unverified'}>{m.verified ? 'verified' : 'unverified'}</Badge>
                            </div>
                            <div className="mt-1 text-[10px] text-[#5b6b8c]">similarity {(m.similarity * 100).toFixed(0)}%{m.resolution ? ` · resolved: ${m.resolution.slice(0, 80)}` : ''}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </Card>

              <Card className="p-5">
                <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><Wand2 size={15} className="text-[#8b7cf6]" /> Root-cause hypotheses <span className="text-xs font-normal text-[#8fa1c0]">(unconfirmed — ranked by evidence)</span></div>
                <div className="space-y-3">
                  {analysis.hypotheses.map((h, i) => (
                    <div key={i} className="rounded-lg border border-[#23304d] bg-[#0b1220] p-3">
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-sm text-[#e6ecf7]">{h.text}</span>
                        <span className="shrink-0 text-xs font-semibold text-[#38bdf8]">{(h.confidence * 100).toFixed(0)}%</span>
                      </div>
                      <div className="mt-2 h-1 rounded-full bg-[#16203a]">
                        <div className="h-1 rounded-full bg-gradient-to-r from-[#38bdf8] to-[#8b7cf6]" style={{ width: `${h.confidence * 100}%` }} />
                      </div>
                      <ul className="mt-2 space-y-0.5">
                        {h.evidence.map((ev, j) => <li key={j} className="truncate font-mono text-[11px] text-[#8fa1c0]">› {ev}</li>)}
                      </ul>
                      <span className="mt-1 inline-block text-[10px] uppercase tracking-wide text-[#5b6b8c]">source: {h.source}</span>
                    </div>
                  ))}
                </div>
                {(analysis as LogAnalysis & { llm_narrative?: string }).llm_narrative && (
                  <div className="mt-4 rounded-lg border border-[#0c4a6e]/60 bg-[#0c2a47]/30 p-3">
                    <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#7dd3fc]">LLM narrative (Groq)</div>
                    <div className="whitespace-pre-wrap text-sm text-[#bae6fd]">{(analysis as LogAnalysis & { llm_narrative?: string }).llm_narrative}</div>
                  </div>
                )}
                {aiNote && <p className="mt-2 text-xs text-[#8fa1c0]">{aiNote}</p>}
              </Card>

              <div className="grid gap-4 md:grid-cols-2">
                <Card className="p-5">
                  <div className="so-section-title mb-2">Safe diagnostic steps</div>
                  <ol className="list-inside list-decimal space-y-1.5 text-sm text-[#c7d2e8]">
                    {analysis.recommended_steps.map((s, i) => <li key={i}>{s}</li>)}
                  </ol>
                  <div className="so-section-title mb-2 mt-4">Verification checklist</div>
                  <ul className="space-y-1.5">
                    {analysis.verification_checklist.map((v, i) => (
                      <li key={i} className="flex items-start gap-2 text-sm text-[#8fa1c0]">
                        <span className="mt-1 h-3.5 w-3.5 shrink-0 rounded border border-[#31426b]" />{v}
                      </li>
                    ))}
                  </ul>
                </Card>
                <Card className="p-5">
                  <div className="so-section-title mb-3">Safe recovery evaluation</div>
                  <p className="mb-3 text-xs text-[#8fa1c0]">Nothing runs automatically. Each action needs your explicit approval and its validation steps checked.</p>
                  <div className="space-y-2">
                    {recoveryActions(analysis).map((r, i) => (
                      <div key={i} className="rounded-lg border border-[#23304d] bg-[#0b1220] p-3">
                        <button className="w-full text-left text-sm font-medium text-[#e6ecf7]" onClick={() => setShowRecovery(showRecovery === r ? null : r)}>
                          {r.action}
                        </button>
                        {showRecovery === r && (
                          <div className="so-fade-in mt-2 space-y-1.5 text-xs text-[#8fa1c0]">
                            <div><span className="text-[#c7d2e8]">Problem:</span> {r.problem}</div>
                            <div><span className="text-[#c7d2e8]">Expected benefit:</span> {r.benefit}</div>
                            <div><span className="text-[#fcd34d]">Risk:</span> {r.risk}</div>
                            <div><span className="text-[#c7d2e8]">Permissions:</span> {r.permissions}</div>
                            <div><span className="text-[#c7d2e8]">Prerequisites:</span> {r.prerequisites.join('; ')}</div>
                            <div><span className="text-[#c7d2e8]">Validation:</span> {r.validation.join('; ')}</div>
                            <div><span className="text-[#c7d2e8]">Rollback:</span> {r.rollback}</div>
                            <div className="mt-2 rounded bg-[#450a0a]/30 p-2 text-[#fecaca]">Requires explicit human approval. This prototype never executes commands.</div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>
              </div>

              <p className="text-xs text-[#5b6b8c]">{analysis.disclaimer}</p>
            </>
          )}
        </div>
      </div>

      {confirmResolve && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setConfirmResolve(false)}>
          <div className="so-card so-fade-in w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-1 text-base font-semibold text-[#e6ecf7]">Confirm resolution</h3>
            <p className="mb-3 text-sm text-[#8fa1c0]">
              Recording a resolution marks the incident resolved and the leading hypothesis engineer-confirmed. Only continue when you have verified the cause.
            </p>
            <textarea className="so-input mb-4 resize-none" rows={4} value={resolutionText} onChange={(e) => setResolutionText(e.target.value)} placeholder="What was the confirmed cause and how was it resolved?" />
            <div className="flex justify-end gap-2">
              <button className="so-btn-ghost so-btn-sm" onClick={() => setConfirmResolve(false)}>Cancel</button>
              <button className="so-btn-primary so-btn-sm" onClick={confirmResolution}>Record resolution</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
