import { useEffect, useState } from 'react';
import { ClipboardList, GitCompare, ListChecks, Save, Scale, Search } from 'lucide-react';
import { supabase, audit } from '@/lib/supabase';
import { analyzeRequirements } from '@/lib/analysis';
import type { RequirementResult } from '@/lib/types';
import { Badge, Card, DemoTag, EmptyState, PageHeader, Spinner, useToast, downloadJSON, timeAgo } from '@/components/ui';

const SAMPLE_ORIGINAL = `- Customers earn 1 point per dollar on eligible purchases
- Points can be redeemed for discounts at checkout
- Points expire after 12 months of inactivity
- Admin can adjust point balances manually`;

const SAMPLE_UPDATED = `- Customers earn 1 point per dollar on eligible purchases
- Points can be redeemed for discounts at checkout
- CHANGED: Points expire after 6 months of inactivity
- Admin can adjust point balances manually
- NEW: Points can be gifted between family accounts
- NEW: Integration with the mobile app wallet`;

export function RequirementsPage() {
  const { push } = useToast();
  const [projectName, setProjectName] = useState('');
  const [original, setOriginal] = useState('');
  const [updated, setUpdated] = useState('');
  const [objectives, setObjectives] = useState('');
  const [constraints, setConstraints] = useState('');
  const [result, setResult] = useState<RequirementResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'clarifier' | 'scope' | 'tasks' | 'effort'>('clarifier');
  const [history, setHistory] = useState<{ id: string; project_name: string; created_at: string }[]>([]);

  const loadHistory = () =>
    supabase.from('requirement_analyses').select('id,project_name,created_at').order('created_at', { ascending: false }).limit(10)
      .then(({ data }) => setHistory(data ?? []));

  useEffect(() => { loadHistory(); }, []);

  const run = async () => {
    if (!original.trim()) { push('error', 'Original requirements are required.'); return; }
    setBusy(true);
    try {
      const res = analyzeRequirements(original, updated.trim() || null, objectives, constraints);
      setResult(res);
      const { data, error } = await supabase
        .from('requirement_analyses')
        .insert({
          project_name: projectName.trim() || 'Untitled project',
          original_requirements: original,
          updated_requirements: updated.trim() || null,
          business_objectives: objectives.trim() || null,
          constraints: constraints.trim() || null,
          clarifier: res.clarifier,
          scope_impact: res.scope_impact,
          tasks: res.tasks,
          effort: res.effort,
        })
        .select('id')
        .single();
      if (error) throw error;
      audit('requirement_analysis', 'requirement_analyses', { id: data.id });
      loadHistory();
      push('success', 'Requirement analysis saved to history.');
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'Analysis failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Requirements Intelligence"
        subtitle="Clarify ambiguous requirements, measure scope change, generate tasks with acceptance criteria, and produce honest effort ranges."
        right={<DemoTag label="DETERMINISTIC ANALYSIS" />}
      />

      <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
        <div className="space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><ClipboardList size={15} className="text-[#38bdf8]" /> Requirement set</div>
            <div className="space-y-3">
              <div>
                <label className="so-label">Project name</label>
                <input className="so-input" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. Customer loyalty program" />
              </div>
              <div>
                <label className="so-label">Original requirements (one per line)</label>
                <textarea className="so-input resize-none" rows={5} value={original} onChange={(e) => setOriginal(e.target.value)} placeholder="- Requirement one&#10;- Requirement two" />
              </div>
              <div>
                <label className="so-label">
                  Updated requirements <span className="normal-case text-[#5b6b8c]">(optional — prefix lines with NEW: or CHANGED:)</span>
                </label>
                <textarea className="so-input resize-none" rows={5} value={updated} onChange={(e) => setUpdated(e.target.value)} />
                <button className="mt-2 so-btn-ghost so-btn-sm w-full" onClick={() => { setOriginal(SAMPLE_ORIGINAL); setUpdated(SAMPLE_UPDATED); setProjectName('Customer loyalty program (sample)'); }}>
                  Load sample set
                </button>
              </div>
              <div>
                <label className="so-label">Business objectives</label>
                <textarea className="so-input resize-none" rows={2} value={objectives} onChange={(e) => setObjectives(e.target.value)} placeholder="What outcome does this serve?" />
              </div>
              <div>
                <label className="so-label">Technical constraints</label>
                <textarea className="so-input resize-none" rows={2} value={constraints} onChange={(e) => setConstraints(e.target.value)} placeholder="Existing systems, team capacity, deadlines…" />
              </div>
              <button className="so-btn-primary w-full" onClick={run} disabled={busy}>
                {busy ? <Spinner /> : <GitCompare size={15} />} Analyze requirements
              </button>
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-2 text-sm font-semibold text-[#e6ecf7]">Saved analyses</div>
            {history.length === 0 ? <p className="text-xs text-[#8fa1c0]">No saved analyses yet.</p> : (
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {history.map((h) => (
                  <div key={h.id} className="rounded-lg bg-[#0b1220] p-2.5">
                    <div className="text-sm text-[#e6ecf7]">{h.project_name}</div>
                    <div className="text-[10px] text-[#5b6b8c]">{timeAgo(h.created_at)}</div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div>
          {!result ? (
            <EmptyState icon={<Scale size={22} />} title="No analysis yet" message="Enter requirements (or load the sample set) and run the analysis to see the clarifier, scope impact, tasks and effort ranges." />
          ) : (
            <div className="space-y-4">
              <Card className="p-1.5">
                <div className="flex flex-wrap gap-1">
                  {([['clarifier', 'Clarifier', <Search size={13} />], ['scope', 'Scope impact', <GitCompare size={13} />], ['tasks', 'Tasks', <ListChecks size={13} />], ['effort', 'Effort', <Scale size={13} />]] as const).map(([id, label, icon]) => (
                    <button key={id} onClick={() => setTab(id)} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm ${tab === id ? 'bg-[#0ea5e9]/15 text-[#7dd3fc]' : 'text-[#8fa1c0] hover:bg-[#16203a]'}`}>
                      {icon} {label}
                    </button>
                  ))}
                  <button className="ml-auto mr-1 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-[#8fa1c0] hover:bg-[#16203a]" onClick={() => downloadJSON('requirement-analysis.json', result)}>
                    <Save size={13} /> Export JSON
                  </button>
                </div>
              </Card>

              {tab === 'clarifier' && (
                <div className="so-fade-in grid gap-4 md:grid-cols-2">
                  <Card className="p-4">
                    <h3 className="mb-3 text-sm font-semibold text-[#fbbf24]">Ambiguous terms</h3>
                    {result.clarifier.ambiguities.length === 0 ? <p className="text-sm text-[#8fa1c0]">No subjective terms flagged.</p> : (
                      <ul className="space-y-2 text-sm text-[#c7d2e8]">{result.clarifier.ambiguities.map((a, i) => <li key={i}>{a}</li>)}</ul>
                    )}
                  </Card>
                  <Card className="p-4">
                    <h3 className="mb-3 text-sm font-semibold text-[#f87171]">Detected conflicts</h3>
                    {result.clarifier.conflicts.length === 0 ? <p className="text-sm text-[#8fa1c0]">No direct contradictions detected.</p> : (
                      <ul className="space-y-2 text-sm text-[#c7d2e8]">{result.clarifier.conflicts.map((c, i) => <li key={i}>{c}</li>)}</ul>
                    )}
                  </Card>
                  <Card className="p-4">
                    <h3 className="mb-3 text-sm font-semibold text-[#38bdf8]">Missing information</h3>
                    <ul className="space-y-2 text-sm text-[#c7d2e8]">{result.clarifier.missing.map((m, i) => <li key={i}>{m}</li>)}</ul>
                  </Card>
                  <Card className="p-4">
                    <h3 className="mb-3 text-sm font-semibold text-[#8b7cf6]">Clarification questions</h3>
                    <ul className="list-inside list-decimal space-y-2 text-sm text-[#c7d2e8]">{result.clarifier.questions.slice(0, 8).map((q, i) => <li key={i}>{q}</li>)}</ul>
                  </Card>
                </div>
              )}

              {tab === 'scope' && (
                <div className="so-fade-in space-y-4">
                  <Card className="p-4">
                    <h3 className="mb-1 text-sm font-semibold text-[#e6ecf7]">Scope expansion estimate</h3>
                    <p className="text-sm text-[#c7d2e8]">{result.scope_impact.expansion_estimate}</p>
                  </Card>
                  <div className="grid gap-4 md:grid-cols-2">
                    <Card className="p-4">
                      <h3 className="mb-3 text-sm font-semibold text-[#34d399]">Added features ({result.scope_impact.added_features.length})</h3>
                      {result.scope_impact.added_features.length === 0 ? <p className="text-sm text-[#8fa1c0]">None detected.</p> : (
                        <div className="space-y-2">
                          {result.scope_impact.added_features.map((f, i) => (
                            <div key={i} className="rounded-lg bg-[#0b1220] p-2.5">
                              <div className="flex items-start justify-between gap-2"><span className="text-sm text-[#c7d2e8]">{f.name}</span><Badge kind={f.impact === 'high' ? 'high' : f.impact === 'medium' ? 'medium' : 'low'}>{f.impact}</Badge></div>
                              <div className="mt-1 text-xs text-[#5b6b8c]">touches: {f.modules.join(', ')}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>
                    <Card className="p-4">
                      <h3 className="mb-3 text-sm font-semibold text-[#fbbf24]">Changed features ({result.scope_impact.changed_features.length})</h3>
                      {result.scope_impact.changed_features.length === 0 ? <p className="text-sm text-[#8fa1c0]">None detected.</p> : (
                        <div className="space-y-2">
                          {result.scope_impact.changed_features.map((f, i) => (
                            <div key={i} className="rounded-lg bg-[#0b1220] p-2.5">
                              <div className="flex items-start justify-between gap-2"><span className="text-sm text-[#c7d2e8]">{f.name}</span><Badge kind={f.impact === 'high' ? 'high' : 'medium'}>{f.impact}</Badge></div>
                              <div className="mt-1 text-xs text-[#5b6b8c]">touches: {f.modules.join(', ')}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>
                  </div>
                  <Card className="p-4">
                    <h3 className="mb-2 text-sm font-semibold text-[#e6ecf7]">Affected modules</h3>
                    <div className="flex flex-wrap gap-1.5">
                      {result.scope_impact.affected_modules.map((m, i) => (
                        <span key={i} className="rounded-md border border-[#23304d] bg-[#0b1220] px-2 py-1 font-mono text-xs text-[#c9d6ee]">{m}</span>
                      ))}
                    </div>
                  </Card>
                </div>
              )}

              {tab === 'tasks' && (
                <div className="so-fade-in space-y-3">
                  {result.tasks.map((t, i) => (
                    <Card key={i} className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#0ea5e9]/15 text-xs font-semibold text-[#7dd3fc]">{t.order}</span>
                            <span className="text-sm font-medium text-[#e6ecf7]">{t.title}</span>
                          </div>
                          {t.depends_on.length > 0 && <div className="mt-1 text-xs text-[#8fa1c0]">depends on: {t.depends_on.join(' · ')}</div>}
                        </div>
                        <Badge kind={t.risk}>{t.risk} risk</Badge>
                      </div>
                      <ul className="mt-3 space-y-1 border-t border-[#23304d] pt-2">
                        {t.acceptance.map((a, j) => <li key={j} className="text-xs text-[#8fa1c0]">✓ {a}</li>)}
                      </ul>
                    </Card>
                  ))}
                </div>
              )}

              {tab === 'effort' && (
                <div className="so-fade-in space-y-4">
                  <Card className="p-4">
                    <h3 className="mb-3 text-sm font-semibold text-[#e6ecf7]">Effort ranges</h3>
                    <div className="space-y-3">
                      {result.effort.ranges.map((r, i) => {
                        const max = Math.max(...result.effort.ranges.map((x) => x.high_days));
                        return (
                          <div key={i}>
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="line-clamp-1 text-sm text-[#c7d2e8]">{r.task}</span>
                              <span className="shrink-0 text-xs font-semibold text-[#38bdf8]">{r.low_days}–{r.high_days}d</span>
                            </div>
                            <div className="mt-1 h-1.5 rounded-full bg-[#16203a]">
                              <div className="h-1.5 rounded-full bg-gradient-to-r from-[#38bdf8] to-[#8b7cf6]" style={{ width: `${(r.high_days / max) * 100}%` }} />
                            </div>
                            <div className="mt-1 text-xs text-[#5b6b8c]">{r.why}</div>
                          </div>
                        );
                      })}
                    </div>
                  </Card>
                  <div className="grid gap-4 md:grid-cols-2">
                    <Card className="p-4">
                      <h3 className="mb-2 text-sm font-semibold text-[#fbbf24]">High-risk tasks</h3>
                      {result.effort.high_risk.length === 0 ? <p className="text-sm text-[#8fa1c0]">None flagged.</p> : (
                        <ul className="list-inside list-disc space-y-1 text-sm text-[#c7d2e8]">{result.effort.high_risk.map((t, i) => <li key={i}>{t}</li>)}</ul>
                      )}
                    </Card>
                    <Card className="p-4">
                      <h3 className="mb-2 text-sm font-semibold text-[#e6ecf7]">Assumptions</h3>
                      <ul className="list-inside list-disc space-y-1 text-sm text-[#8fa1c0]">{result.effort.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
                    </Card>
                  </div>
                  <p className="rounded-lg border border-[#78350f]/50 bg-[#78350f]/20 p-3 text-xs text-[#fcd34d]">{result.effort.disclaimer}</p>
                </div>
              )}
              <p className="text-xs text-[#5b6b8c]">{result.disclaimer}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
