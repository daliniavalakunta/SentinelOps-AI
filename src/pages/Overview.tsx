import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertOctagon, AreaChart, BarChart3, Brain, CheckCircle2, Code2, Shield, TestTube2, TrendingUp,
} from 'lucide-react';
import {
  Area, AreaChart as RAreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { supabase } from '@/lib/supabase';
import { Card, DemoTag, PageHeader, StatCard, timeAgo } from '@/components/ui';
import type { IncidentRow, MemoryRow } from '@/lib/types';

const SEV_ORDER = ['critical', 'high', 'medium', 'low'];

export function OverviewPage() {
  const navigate = useNavigate();
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [memory, setMemory] = useState<MemoryRow[]>([]);
  const [recentInvestigations, setRecentInvestigations] = useState<{ id: string; question: string; category: string; created_at: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const [inc, mem, invest] = await Promise.all([
          supabase.from('incidents').select('*').order('created_at', { ascending: false }).limit(200),
          supabase.from('memory_records').select('*').order('created_at', { ascending: false }).limit(200),
          supabase.from('investigations').select('id,question,category,created_at').order('created_at', { ascending: false }).limit(5),
        ]);
        if (inc.error) throw inc.error;
        if (mem.error) throw mem.error;
        setIncidents(inc.data ?? []);
        setMemory(mem.data ?? []);
        setRecentInvestigations(invest.data ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load workspace data');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const open = incidents.filter((i) => i.status !== 'resolved').length;
  const resolved = incidents.filter((i) => i.status === 'resolved').length;
  const critical = incidents.filter((i) => i.severity === 'critical' && i.status !== 'resolved').length;
  const verified = memory.filter((m) => m.verification_status === 'verified').length;

  const trendData = buildTrend(incidents);
  const sevData = SEV_ORDER.map((s) => ({ name: s, value: incidents.filter((i) => i.severity === s).length })).filter((d) => d.value > 0);
  const catData = Object.entries(
    incidents.reduce<Record<string, number>>((acc, i) => {
      const key = i.analysis?.detected_problems?.[0] ?? (i.status === 'resolved' ? 'Resolved (cause confirmed)' : 'Unclassified');
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {}),
  ).map(([name, count]) => ({ name: name.length > 28 ? name.slice(0, 28) + '…' : name, count })).sort((a, b) => b.count - a.count).slice(0, 6);

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Engineering Command Center"
        subtitle="Live view of the connected workspace database. Seeded example records are sample demonstrations and are labeled DEMO DATA."
        right={<DemoTag />}
      />
      {error && <Card className="mb-4 border-[#7f1d1d]/60 bg-[#450a0a]/30 p-4 text-sm text-[#fecaca]">{error}</Card>}
      {loading ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => <div key={i} className="so-skeleton h-24" />)}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard icon={<AlertOctagon size={16} />} label="Total incidents" value={incidents.length} onClick={() => navigate('/incidents')} />
            <StatCard icon={<AlertOctagon size={16} />} label="Open" value={open} tone="danger" onClick={() => navigate('/incidents')} />
            <StatCard icon={<CheckCircle2 size={16} />} label="Resolved" value={resolved} tone="good" onClick={() => navigate('/incidents')} />
            <StatCard icon={<AlertOctagon size={16} />} label="Critical open" value={critical} tone="warn" onClick={() => navigate('/incidents')} />
            <StatCard icon={<Code2 size={16} />} label="Debt register" value="2" sub="findings on record" tone="warn" onClick={() => navigate('/debt')} />
            <StatCard icon={<Shield size={16} />} label="Security findings" value="2" sub="1 critical, 1 high" tone="danger" onClick={() => navigate('/security')} />
            <StatCard icon={<TestTube2 size={16} />} label="Test artifacts" value="1" sub="failure analysis saved" onClick={() => navigate('/testing')} />
            <StatCard icon={<Brain size={16} />} label="Memory records" value={`${verified}/${memory.length}`} sub="verified / total" tone="accent" onClick={() => navigate('/memory')} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card className="p-4 lg:col-span-2">
              <div className="mb-3 flex items-center gap-2">
                <AreaChart size={15} className="text-[#38bdf8]" />
                <h3 className="text-sm font-semibold text-[#e6ecf7]">Incident trend (14 days)</h3>
              </div>
              {trendData.length === 0 ? (
                <p className="p-6 text-center text-sm text-[#8fa1c0]">No incident data yet.</p>
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <RAreaChart data={trendData}>
                    <defs>
                      <linearGradient id="gOpen" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.5} />
                        <stop offset="100%" stopColor="#38bdf8" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="gResolved" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#34d399" stopOpacity={0.4} />
                        <stop offset="100%" stopColor="#34d399" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#23304d" />
                    <XAxis dataKey="day" tick={{ fill: '#5b6b8c', fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fill: '#5b6b8c', fontSize: 11 }} width={24} />
                    <Tooltip contentStyle={{ background: '#111a2c', border: '1px solid #23304d', borderRadius: 8, color: '#e6ecf7' }} />
                    <Area type="monotone" dataKey="opened" stroke="#38bdf8" fill="url(#gOpen)" name="Opened" />
                    <Area type="monotone" dataKey="resolved" stroke="#34d399" fill="url(#gResolved)" name="Resolved" />
                  </RAreaChart>
                </ResponsiveContainer>
              )}
            </Card>

            <Card className="p-4">
              <div className="mb-3 flex items-center gap-2">
                <BarChart3 size={15} className="text-[#8b7cf6]" />
                <h3 className="text-sm font-semibold text-[#e6ecf7]">Severity distribution</h3>
              </div>
              {sevData.length === 0 ? (
                <p className="p-6 text-center text-sm text-[#8fa1c0]">No incidents yet.</p>
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <PieChart>
                    <Pie data={sevData} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80} paddingAngle={3}>
                      {sevData.map((d) => (
                        <Cell key={d.name} fill={{ critical: '#f87171', high: '#fbbf24', medium: '#38bdf8', low: '#34d399' }[d.name] ?? '#5b6b8c'} />
                      ))}
                    </Pie>
                    <Legend formatter={(v: string) => <span style={{ color: '#8fa1c0', fontSize: 12 }}>{v}</span>} />
                    <Tooltip contentStyle={{ background: '#111a2c', border: '1px solid #23304d', borderRadius: 8, color: '#e6ecf7' }} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </Card>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <div className="mb-3 flex items-center gap-2">
                <TrendingUp size={15} className="text-[#34d399]" />
                <h3 className="text-sm font-semibold text-[#e6ecf7]">Engineering issue categories</h3>
              </div>
              {catData.length === 0 ? (
                <p className="p-6 text-center text-sm text-[#8fa1c0]">Nothing to categorize yet.</p>
              ) : (
                <ResponsiveContainer width="100%" height={230}>
                  <BarChart data={catData} layout="vertical" margin={{ left: 10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#23304d" />
                    <XAxis type="number" allowDecimals={false} tick={{ fill: '#5b6b8c', fontSize: 11 }} />
                    <YAxis type="category" dataKey="name" width={200} tick={{ fill: '#8fa1c0', fontSize: 10 }} />
                    <Tooltip contentStyle={{ background: '#111a2c', border: '1px solid #23304d', borderRadius: 8, color: '#e6ecf7' }} cursor={{ fill: '#16203a' }} />
                    <Bar dataKey="count" fill="#38bdf8" radius={[0, 4, 4, 0]} barSize={16} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Card>

            <div className="space-y-4">
              <Card className="p-4">
                <h3 className="mb-3 text-sm font-semibold text-[#e6ecf7]">Recent AI investigations</h3>
                {recentInvestigations.length === 0 ? (
                  <p className="py-4 text-center text-sm text-[#8fa1c0]">
                    No assistant sessions yet — ask a question in the AI Engineering Assistant.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {recentInvestigations.map((r) => (
                      <button key={r.id} onClick={() => navigate('/assistant')} className="block w-full rounded-lg bg-[#0b1220] p-3 text-left hover:bg-[#16203a]">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm text-[#e6ecf7]">{r.question}</span>
                          <span className="shrink-0 text-[10px] text-[#5b6b8c]">{timeAgo(r.created_at)}</span>
                        </div>
                        <span className="text-xs text-[#38bdf8]">{r.category}</span>
                      </button>
                    ))}
                  </div>
                )}
              </Card>
              <Card className="p-4">
                <h3 className="mb-3 text-sm font-semibold text-[#e6ecf7]">Hindsight memory activity</h3>
                {memory.length === 0 ? (
                  <p className="py-4 text-center text-sm text-[#8fa1c0]">Memory is empty. Verified incident outcomes are stored here.</p>
                ) : (
                  <div className="space-y-2">
                    {memory.slice(0, 3).map((m) => (
                      <div key={m.id} className="rounded-lg bg-[#0b1220] p-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="line-clamp-1 text-sm text-[#e6ecf7]">{m.summary}</span>
                          <span className="shrink-0 text-[10px] text-[#5b6b8c]">{timeAgo(m.created_at)}</span>
                        </div>
                        <span className={`text-xs ${m.verification_status === 'verified' ? 'text-[#34d399]' : 'text-[#fbbf24]'}`}>
                          {m.verification_status} · {m.service}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function buildTrend(incidents: IncidentRow[]) {
  const days: { day: string; opened: number; resolved: number }[] = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    days.push({
      day: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      opened: incidents.filter((x) => x.created_at.slice(0, 10) === key).length,
      resolved: incidents.filter((x) => x.status === 'resolved' && x.updated_at.slice(0, 10) === key).length,
    });
  }
  return days;
}
