import { useEffect, useState } from 'react';
import { FileCode2, ListChecks, Save, Wand2 } from 'lucide-react';
import { supabase, audit } from '@/lib/supabase';
import { analyzeCode } from '@/lib/engines';
import type { CodeAnalysis } from '@/lib/types';
import { Badge, Card, DemoTag, EmptyState, PageHeader, Spinner, useToast, downloadJSON } from '@/components/ui';

const SAMPLE_CODE = `def calc_total_cart(items, coupon=None):
    t = 0
    for i in items:
        t = t + (i["price"] * i["qty"])
    if coupon:
        t = t - coupon["amount"]
    return round(t, 2)

def calc_total_invoice(lines, discount=None):
    t = 0
    for l in lines:
        t = t + (l["price"] * l["qty"])
    if discount:
        t = t - discount["amount"]
    return round(t, 2)

def legacy_report(user_input, db):
    r = db.cursor()
    r.execute(f"SELECT * FROM reports WHERE owner = {user_input}")
    try:
        rows = r.fetchall()
    except:
        rows = []
    return rows`;

export function CodeQualityPage() {
  const { push } = useToast();
  const [code, setCode] = useState('');
  const [language, setLanguage] = useState('python');
  const [module, setModule] = useState('');
  const [result, setResult] = useState<CodeAnalysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [register, setRegister] = useState<{ id: string; title: string; severity: string; status: string }[]>([]);

  const loadRegister = () =>
    supabase.from('debt_items').select('id,title,severity,status').order('created_at', { ascending: false }).limit(20)
      .then(({ data }) => setRegister(data ?? []));

  useEffect(() => { loadRegister(); }, []);

  const run = async () => {
    if (!code.trim()) { push('error', 'Paste some code to analyze.'); return; }
    setBusy(true);
    try {
      const res = analyzeCode(code, language);
      setResult(res);
      if (res.findings.length > 0) {
        const { error } = await supabase.from('debt_items').insert({
          title: module.trim() || `Code findings (${res.findings.length})`,
          language, module: module.trim() || null, code_snippet: code.slice(0, 4000),
          findings: res.findings, severity: res.findings.some((f) => f.severity === 'high') ? 'high' : 'medium',
        });
        if (error) throw error;
        audit('code_analyzed', 'debt_items', { language, findings: res.findings.length });
        loadRegister();
        push('success', `Analysis saved to the debt register (${res.findings.length} finding(s)).`);
      } else {
        push('info', 'No heuristic findings — nothing added to the debt register.');
      }
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'Analysis failed');
    } finally {
      setBusy(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    await supabase.from('debt_items').update({ status }).eq('id', id);
    loadRegister();
    push('success', `Finding marked ${status}.`);
  };

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Code Quality & Technical Debt"
        subtitle="Heuristic review of pasted code for duplication, complexity, risky patterns and naming issues — findings feed a persistent debt register with status tracking."
        right={<DemoTag label="HEURISTIC REVIEW" />}
      />

      <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
        <div className="space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><FileCode2 size={15} className="text-[#38bdf8]" /> Analyze code</div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="so-label">Language</label>
                  <select className="so-input" value={language} onChange={(e) => setLanguage(e.target.value)}>
                    <option value="python">Python</option>
                    <option value="javascript">JavaScript / TypeScript</option>
                  </select>
                </div>
                <div>
                  <label className="so-label">Module name</label>
                  <input className="so-input" value={module} onChange={(e) => setModule(e.target.value)} placeholder="billing" />
                </div>
              </div>
              <div>
                <label className="so-label">Code</label>
                <textarea className="so-input font-mono text-xs" rows={12} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste the code…" />
                <button className="mt-2 so-btn-ghost so-btn-sm w-full" onClick={() => { setCode(SAMPLE_CODE); setLanguage('python'); setModule('billing'); }}>Load sample (duplicated pricing + SQL risk)</button>
              </div>
              <button className="so-btn-primary w-full" onClick={run} disabled={busy}>
                {busy ? <Spinner /> : <Wand2 size={15} />} Run quality analysis
              </button>
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><ListChecks size={15} /> Debt register</div>
            {register.length === 0 ? <p className="text-xs text-[#8fa1c0]">Register is empty.</p> : (
              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {register.map((d) => (
                  <div key={d.id} className="rounded-lg bg-[#0b1220] p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-1 text-sm text-[#e6ecf7]">{d.title}</span>
                      <Badge kind={d.severity}>{d.severity}</Badge>
                    </div>
                    <div className="mt-1.5 flex gap-1">
                      {['open', 'in_progress', 'done'].map((s) => (
                        <button key={s} onClick={() => updateStatus(d.id, s)}
                          className={`rounded px-1.5 py-0.5 text-[10px] ${d.status === s ? 'bg-[#0ea5e9]/15 text-[#7dd3fc]' : 'text-[#5b6b8c] hover:bg-[#16203a]'}`}>
                          {s.replace('_', ' ')}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div>
          {!result ? (
            <EmptyState icon={<FileCode2 size={22} />} title="No analysis yet" message="Paste code or load the sample, then run the quality analysis." />
          ) : (
            <div className="so-fade-in space-y-4">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                <Card className="p-3 text-center"><div className="text-xl font-semibold text-[#e6ecf7]">{result.metrics.lines}</div><div className="text-[10px] uppercase tracking-wide text-[#5b6b8c]">lines</div></Card>
                <Card className="p-3 text-center"><div className="text-xl font-semibold text-[#e6ecf7]">{result.metrics.functions}</div><div className="text-[10px] uppercase tracking-wide text-[#5b6b8c]">functions</div></Card>
                <Card className="p-3 text-center"><div className="text-xl font-semibold text-[#fbbf24]">{result.metrics.max_function_lines}</div><div className="text-[10px] uppercase tracking-wide text-[#5b6b8c]">longest fn</div></Card>
                <Card className="p-3 text-center"><div className="text-xl font-semibold text-[#8b7cf6]">{(result.metrics.comment_ratio * 100).toFixed(0)}%</div><div className="text-[10px] uppercase tracking-wide text-[#5b6b8c]">comments</div></Card>
                <Card className="p-3 text-center"><div className="text-xl font-semibold text-[#f87171]">{result.metrics.duplication_score}</div><div className="text-[10px] uppercase tracking-wide text-[#5b6b8c]">dup score</div></Card>
              </div>

              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#e6ecf7]">Findings ({result.findings.length})</h3>
                  <button className="so-btn-ghost so-btn-sm" onClick={() => downloadJSON('code-analysis.json', result)}><Save size={13} /> Export</button>
                </div>
                {result.findings.length === 0 ? <p className="text-sm text-[#34d399]">No heuristic findings. This does not guarantee correctness — run your real linter and tests.</p> : (
                  <div className="space-y-2">
                    {result.findings.map((f, i) => (
                      <div key={i} className="rounded-lg border border-[#23304d] bg-[#0b1220] p-3">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-sm text-[#c7d2e8]">{f.message}</span>
                          <div className="flex shrink-0 gap-1.5">
                            <Badge kind={f.severity}>{f.severity}</Badge>
                          </div>
                        </div>
                        <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-[#5b6b8c]">
                          rule: {f.rule}{f.line ? ` · line ${f.line}` : ''}
                        </div>
                        {f.evidence && f.evidence !== 'heuristic scan' && <div className="mt-1.5 so-code text-[11px]">{f.evidence}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <div className="grid gap-4 md:grid-cols-2">
                <Card className="p-4">
                  <h3 className="mb-2 text-sm font-semibold text-[#e6ecf7]">Refactoring proposal</h3>
                  <p className="mb-3 text-sm text-[#8fa1c0]">{result.refactor.rationale}</p>
                  <div className="so-code mb-2">{result.refactor.before || '// empty'}</div>
                  <div className="mb-1 text-center text-xs text-[#38bdf8]">↓ proposed</div>
                  <div className="so-code">{result.refactor.after}</div>
                  <div className="mt-3">
                    <span className="so-section-title">Side effects to check</span>
                    <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-[#8fa1c0]">{result.refactor.side_effects.map((s, i) => <li key={i}>{s}</li>)}</ul>
                  </div>
                </Card>
                <Card className="p-4">
                  <h3 className="mb-2 text-sm font-semibold text-[#e6ecf7]">Legacy code explainer</h3>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#c7d2e8]">{result.explanation}</p>
                </Card>
              </div>
              <p className="text-xs text-[#5b6b8c]">{result.disclaimer}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
