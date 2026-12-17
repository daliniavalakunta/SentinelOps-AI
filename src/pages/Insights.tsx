import { useEffect, useState } from 'react';
import { AlertTriangle, Brain, RefreshCcw, Target, TrendingUp } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase, audit } from '@/lib/supabase';
import { analyzePerformance, forecastRecurrence } from '@/lib/analysis';
import type { MemoryRow, MetricPoint, PerformanceAnalysis } from '@/lib/types';
import { Badge, Card, ConfirmDialog, DemoTag, EmptyState, PageHeader, Spinner, useToast, timeAgo } from '@/components/ui';

interface Forecast {
  category: string;
  count: number;
  services: string[];
  share_pct: number;
  note: string;
}

export function InsightsPage() {
  const { push } = useToast();
  const [memory, setMemory] = useState<MemoryRow[]>([]);
  const [perf, setPerf] = useState<{ name: string; metrics: MetricPoint[]; analysis: PerformanceAnalysis | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [mem, runs] = await Promise.all([
        supabase.from('memory_records').select('*').order('created_at', { ascending: false }),
        supabase.from('performance_runs').select('id,name,metrics,created_at').order('created_at', { ascending: false }).limit(1),
      ]);
      setMemory(mem.data ?? []);
      const run = runs.data?.[0];
      if (run?.metrics) {
        const metrics = run.metrics as unknown as MetricPoint[];
        setPerf({ name: run.name, metrics, analysis: analyzePerformance(metrics) });
      } else setPerf(null);
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const forecast: Forecast[] = forecastRecurrence(
    Object.entries(
      memory.reduce<Record<string, { count: number; services: string[] }>>((acc, m) => {
        const e = acc[m.error_category] ?? { count: 0, services: [] };
        e.count++;
        if (!e.services.includes(m.service)) e.services.push(m.service);
        acc[m.error_category] = e;
        return acc;
      }, {}),
    ).map(([category, v]) => ({ category, count: v.count, services: v.services })),
  );

  const verified = memory.filter((m) => m.verification_status === 'verified');
  const stale = verified.filter((m) => m.last_verified_at && Date.now() - new Date(m.last_verified_at).getTime() > 90 * 86400000);

  const resetDemo = async () => {
    setBusy(true);
    try {
      // re-seed by deleting and re-inserting only this workspace's demo rows is destructive;
      // instead we re-run the seed behaviors: nothing to do beyond informing — the seed
      // migration is idempotent per-row but we avoid deletes. Refresh views instead.
      await audit('workspace_refresh', 'workspace', {});
      await load();
      push('success', 'Workspace data refreshed from the database.');
    } finally { setBusy(false); setConfirmReset(false); }
  };

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Predictive Insights"
        subtitle="Early-warning signals from recorded metrics and recurrence patterns from engineering memory. Frequency-based signals only — never exact failure predictions."
        right={<button className="so-btn-ghost so-btn-sm" onClick={() => setConfirmReset(true)} disabled={busy}><RefreshCcw size={13} /> Refresh data</button>}
      />

      {loading ? (
        <div className="grid gap-3 md:grid-cols-3">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="so-skeleton h-48" />)}</div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><AlertTriangle size={15} className="text-[#fbbf24]" /> Early warning analysis</div>
              {!perf ? (
                <EmptyState icon={<TrendingUp size={20} />} title="No metrics recorded yet" message="Analyze a metric run in the Performance Center and it will feed early-warning signals here." />
              ) : (
                <div className="space-y-2.5">
                  <div className="text-xs text-[#5b6b8c]">Source run: {perf.name} ({perf.metrics.length} points)</div>
                  {perf.analysis?.trends.length === 0 ? (
                    <p className="text-sm text-[#34d399]">All tracked metrics are stable across the recorded window.</p>
                  ) : perf.analysis?.trends.map((t, i) => (
                    <div key={i} className="rounded-lg border border-[#78350f]/50 bg-[#78350f]/10 p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-[#fcd34d]">{t.metric} {t.direction}</span>
                        <span className="text-xs text-[#fcd34d]">{t.change_pct > 0 ? '+' : ''}{t.change_pct}%</span>
                      </div>
                      <p className="mt-1 text-xs text-[#8fa1c0]">{t.note}</p>
                    </div>
                  ))}
                  {perf.analysis?.anomalies.slice(0, 3).map((a, i) => (
                    <div key={i} className="rounded-lg border border-[#7f1d1d]/50 bg-[#450a0a]/20 p-3 text-xs">
                      <span className="text-[#fecaca]">{a.metric} anomaly at {a.ts}: {a.value} ({a.zscore}σ)</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-4">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><Target size={15} className="text-[#8b7cf6]" /> Incident recurrence patterns</div>
              {forecast.length === 0 ? (
                <EmptyState icon={<Brain size={20} />} title="No memory records" message="Verify incidents in Hindsight Memory and recurrence patterns will appear here." />
              ) : (
                <>
                  <ResponsiveContainer width="100%" height={180}>
                    <BarChart data={forecast}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#23304d" />
                      <XAxis dataKey="category" tick={{ fill: '#8fa1c0', fontSize: 10 }} />
                      <YAxis allowDecimals={false} tick={{ fill: '#5b6b8c', fontSize: 11 }} width={22} />
                      <Tooltip contentStyle={{ background: '#111a2c', border: '1px solid #23304d', borderRadius: 8, color: '#e6ecf7' }} cursor={{ fill: '#16203a' }} />
                      <Bar dataKey="count" fill="#8b7cf6" radius={[4, 4, 0, 0]} barSize={30} />
                    </BarChart>
                  </ResponsiveContainer>
                  <div className="mt-3 space-y-2">
                    {forecast.map((f, i) => (
                      <div key={i} className="rounded-lg bg-[#0b1220] p-3">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-[#e6ecf7]">{f.category}</span>
                          <Badge kind={f.count > 1 ? 'high' : 'medium'}>{f.count} incident(s) · {f.share_pct}%</Badge>
                        </div>
                        <p className="mt-1 text-xs text-[#8fa1c0]">{f.note}</p>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <div className="mb-3 text-sm font-semibold text-[#e6ecf7]">Learning cycle status</div>
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#14532d]/40 text-[#34d399]"><Brain size={16} /></div>
                  <div>
                    <div className="text-sm text-[#e6ecf7]">{verified.length} verified resolution(s) in memory</div>
                    <div className="text-xs text-[#8fa1c0]">Verified outcomes are reused to accelerate future investigations of the same signature.</div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#78350f]/40 text-[#fbbf24]"><AlertTriangle size={16} /></div>
                  <div>
                    <div className="text-sm text-[#e6ecf7]">{memory.length - verified.length} unverified record(s)</div>
                    <div className="text-xs text-[#8fa1c0]">Unverified records are shown to future investigations only as weak signals, clearly labeled.</div>
                  </div>
                </div>
                {stale.length > 0 && (
                  <div className="rounded-lg border border-[#78350f]/50 bg-[#78350f]/10 p-3 text-xs text-[#fcd34d]">
                    {stale.length} verified record(s) last confirmed over 90 days ago — flagged as potentially outdated.
                  </div>
                )}
              </div>
            </Card>
            <Card className="p-4">
              <div className="mb-3 text-sm font-semibold text-[#e6ecf7]">Preventive recommendations</div>
              {forecast.filter((f) => f.count > 1).length === 0 ? (
                <p className="text-sm text-[#8fa1c0]">No repeated failure pattern yet — recommendations appear once a category recurs.</p>
              ) : (
                <ul className="list-inside list-disc space-y-2 text-sm text-[#c7d2e8]">
                  {forecast.filter((f) => f.count > 1).map((f, i) => (
                    <li key={i}>
                      For <span className="text-[#7dd3fc]">{f.category}</span> ({f.services.join(', ')}): add a preventive check for this failure signature to the deploy checklist and create an alert on its leading metric.
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmReset}
        title="Refresh workspace data?"
        message="This re-reads all data from the connected database. Demo rows are managed by the seed migration and are never deleted automatically."
        confirmLabel="Refresh"
        onConfirm={resetDemo}
        onCancel={() => setConfirmReset(false)}
      />
    </div>
  );
}
