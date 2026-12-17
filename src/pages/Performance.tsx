import { useEffect, useState } from 'react';
import { Activity, Download, Gauge, Save, TrendingUp } from 'lucide-react';
import {
  CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { supabase, audit } from '@/lib/supabase';
import { analyzePerformance } from '@/lib/analysis';
import type { MetricPoint, PerformanceAnalysis } from '@/lib/types';
import { Badge, Card, DemoTag, EmptyState, PageHeader, Spinner, useToast, downloadCSV, downloadJSON } from '@/components/ui';

const SAMPLE_METRICS: MetricPoint[] = [
  { ts: '2026-12-16T00:00:00Z', p95_ms: 210, cpu_pct: 41, mem_pct: 55, db_wait_ms: 12 },
  { ts: '2026-12-16T06:00:00Z', p95_ms: 230, cpu_pct: 44, mem_pct: 56, db_wait_ms: 15 },
  { ts: '2026-12-16T12:00:00Z', p95_ms: 310, cpu_pct: 58, mem_pct: 61, db_wait_ms: 38 },
  { ts: '2026-12-17T00:00:00Z', p95_ms: 380, cpu_pct: 63, mem_pct: 66, db_wait_ms: 52 },
  { ts: '2026-12-17T06:00:00Z', p95_ms: 460, cpu_pct: 71, mem_pct: 72, db_wait_ms: 88 },
  { ts: '2026-12-17T12:00:00Z', p95_ms: 640, cpu_pct: 84, mem_pct: 79, db_wait_ms: 140 },
];

const METRIC_LINES = [
  { key: 'p95_ms', color: '#38bdf8', label: 'p95 latency (ms)' },
  { key: 'cpu_pct', color: '#34d399', label: 'CPU %' },
  { key: 'mem_pct', color: '#8b7cf6', label: 'Memory %' },
  { key: 'db_wait_ms', color: '#fbbf24', label: 'DB wait (ms)' },
] as const;

export function PerformancePage() {
  const { push } = useToast();
  const [raw, setRaw] = useState('');
  const [name, setName] = useState('');
  const [result, setResult] = useState<PerformanceAnalysis | null>(null);
  const [metrics, setMetrics] = useState<MetricPoint[]>([]);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<{ id: string; name: string; created_at: string }[]>([]);

  const loadHistory = () =>
    supabase.from('performance_runs').select('id,name,created_at').order('created_at', { ascending: false }).limit(10)
      .then(({ data }) => setHistory(data ?? []));

  useEffect(() => { loadHistory(); }, []);

  const parse = (text: string): MetricPoint[] => {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const points: MetricPoint[] = [];
    for (const line of lines) {
      if (/^ts|timestamp|time/i.test(line)) continue;
      // CSV: ts,p95_ms,cpu_pct,mem_pct,db_wait_ms,rps — or JSON line
      if (line.startsWith('{')) {
        try { points.push(JSON.parse(line) as MetricPoint); continue; } catch { /* skip */ }
      }
      const parts = line.split(/[,\t]|\s{2,}/).map((p) => p.trim());
      if (parts.length < 2) continue;
      const num = (i: number) => (parts[i] !== undefined && parts[i] !== '' && !isNaN(Number(parts[i])) ? Number(parts[i]) : undefined);
      points.push({ ts: parts[0], p95_ms: num(1), cpu_pct: num(2), mem_pct: num(3), db_wait_ms: num(4), rps: num(5) });
    }
    return points;
  };

  const run = async (pointsOverride?: MetricPoint[], label?: string) => {
    const pts = pointsOverride ?? parse(raw);
    if (pts.length < 3) { push('error', 'Need at least 3 metric rows (ts, p95_ms, cpu_pct, mem_pct, db_wait_ms[, rps]).'); return; }
    setBusy(true);
    try {
      const res = analyzePerformance(pts);
      setResult(res);
      setMetrics(pts);
      if (!pointsOverride) {
        const { error } = await supabase.from('performance_runs').insert({
          name: name.trim() || label || 'Metric run',
          metrics: pts as unknown as Record<string, unknown>[],
          anomalies: res.anomalies as unknown as Record<string, unknown>[],
          bottlenecks: res.bottlenecks as unknown as Record<string, unknown>[],
        });
        if (error) throw error;
        audit('performance_analyzed', 'performance_runs', { points: pts.length });
        loadHistory();
        push('success', 'Performance analysis saved.');
      }
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'Analysis failed');
    } finally { setBusy(false); }
  };

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Performance Center"
        subtitle="Analyze response-time and resource metrics with statistical trend and z-score anomaly detection. Observed metrics are clearly separated from projections."
        right={<DemoTag label="LOCAL STATISTICAL ENGINE" />}
      />

      <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
        <div className="space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><Gauge size={15} className="text-[#fbbf24]" /> Metric input</div>
            <div className="space-y-3">
              <input className="so-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Run name, e.g. checkout-service latency" />
              <label className="so-label">CSV or JSON-lines: ts, p95_ms, cpu_pct, mem_pct, db_wait_ms[, rps]</label>
              <textarea className="so-input font-mono text-xs" rows={9} value={raw} onChange={(e) => setRaw(e.target.value)}
                placeholder={'2026-12-17T00:00:00Z,210,41,55,12\n2026-12-17T06:00:00Z,230,44,56,15'} />
              <div className="flex gap-2">
                <button className="so-btn-primary flex-1" onClick={() => run()} disabled={busy}>{busy ? <Spinner /> : <Activity size={15} />} Analyze</button>
                <button className="so-btn-ghost" onClick={() => { setRaw(SAMPLE_METRICS.map((m) => `${m.ts},${m.p95_ms},${m.cpu_pct},${m.mem_pct},${m.db_wait_ms}`).join('\n')); setName('checkout-service latency (sample)'); }}>Sample</button>
              </div>
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-2 text-sm font-semibold text-[#e6ecf7]">Saved runs</div>
            {history.length === 0 ? <p className="text-xs text-[#8fa1c0]">None yet.</p> : (
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {history.map((h) => (
                  <button key={h.id} className="w-full rounded-lg bg-[#0b1220] p-2.5 text-left hover:bg-[#16203a]"
                    onClick={async () => {
                      const { data } = await supabase.from('performance_runs').select('*').eq('id', h.id).single();
                      if (data?.metrics) {
                        setMetrics(data.metrics as unknown as MetricPoint[]);
                        setResult(analyzePerformance(data.metrics as unknown as MetricPoint[]));
                      }
                    }}>
                    <div className="text-sm text-[#e6ecf7]">{h.name}</div>
                    <div className="text-[10px] text-[#5b6b8c]">{new Date(h.created_at).toLocaleString()}</div>
                  </button>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div>
          {!result ? (
            <EmptyState icon={<Gauge size={22} />} title="No analysis yet" message="Paste at least 3 metric rows or load the sample, then run the analysis." />
          ) : (
            <div className="so-fade-in space-y-4">
              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><TrendingUp size={15} className="text-[#38bdf8]" /> Metric trends</div>
                  <div className="flex gap-1.5">
                    <button className="so-btn-ghost so-btn-sm" onClick={() => downloadCSV('performance-metrics.csv', metrics as unknown as Record<string, unknown>[])}><Download size={13} /> CSV</button>
                    <button className="so-btn-ghost so-btn-sm" onClick={() => downloadJSON('performance-analysis.json', result)}><Save size={13} /> JSON</button>
                  </div>
                </div>
                <ResponsiveContainer width="100%" height={260}>
                  <LineChart data={metrics}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#23304d" />
                    <XAxis dataKey="ts" tickFormatter={(v: string) => (v ?? '').slice(5, 16)} tick={{ fill: '#5b6b8c', fontSize: 10 }} />
                    <YAxis tick={{ fill: '#5b6b8c', fontSize: 11 }} width={36} />
                    <Tooltip contentStyle={{ background: '#111a2c', border: '1px solid #23304d', borderRadius: 8, color: '#e6ecf7' }} />
                    <Legend formatter={(v: string) => <span style={{ color: '#8fa1c0', fontSize: 11 }}>{v}</span>} />
                    {METRIC_LINES.map((m) =>
                      metrics.some((p) => typeof p[m.key] === 'number') ? (
                        <Line key={m.key} type="monotone" dataKey={m.key} name={m.label} stroke={m.color} dot={false} strokeWidth={2} />
                      ) : null,
                    )}
                  </LineChart>
                </ResponsiveContainer>
                {result.trends.length === 0 ? <p className="mt-2 text-sm text-[#34d399]">No significant trend over the supplied window.</p> : (
                  <div className="mt-2 space-y-1.5">
                    {result.trends.map((t, i) => (
                      <div key={i} className="flex items-center gap-2 text-sm">
                        <Badge kind={t.direction === 'rising' ? 'high' : 'low'}>{t.direction}</Badge>
                        <span className="text-[#c7d2e8]">{t.metric}</span>
                        <span className="text-xs text-[#8fa1c0]">{t.note}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <div className="grid gap-4 md:grid-cols-2">
                <Card className="p-4">
                  <h3 className="mb-3 text-sm font-semibold text-[#e6ecf7]">Detected anomalies (z-score ≥ 2)</h3>
                  {result.anomalies.length === 0 ? <p className="text-sm text-[#8fa1c0]">No statistically unusual points.</p> : (
                    <div className="space-y-2">
                      {result.anomalies.map((a, i) => (
                        <div key={i} className="rounded-lg border border-[#7f1d1d]/40 bg-[#450a0a]/20 p-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-sm text-[#fecaca]">{a.metric} = {a.value}</span>
                            <span className="text-xs font-semibold text-[#f87171]">{a.zscore}σ</span>
                          </div>
                          <p className="mt-0.5 text-xs text-[#8fa1c0]">{a.note}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
                <Card className="p-4">
                  <h3 className="mb-3 text-sm font-semibold text-[#e6ecf7]">Scalability assessment</h3>
                  <div className="space-y-2">
                    {result.bottlenecks.map((b, i) => (
                      <div key={i} className="rounded-lg border border-[#23304d] bg-[#0b1220] p-3">
                        <div className="text-sm font-medium text-[#e6ecf7]">{b.bottleneck}</div>
                        <p className="mt-1 text-xs text-[#8fa1c0]">{b.evidence}</p>
                        <p className="mt-1 text-xs text-[#7dd3fc]">→ {b.recommendation}</p>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
              <p className="text-xs text-[#5b6b8c]">{result.disclaimer} Engine: {result.model}.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
