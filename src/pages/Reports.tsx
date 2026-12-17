import { useEffect, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Badge, Card, DemoTag, PageHeader, Spinner, useToast, downloadCSV, downloadJSON, timeAgo } from '@/components/ui';
import type { IncidentRow, MemoryRow } from '@/lib/types';

interface ReportRow {
  id: string;
  area: string;
  title: string;
  status: string;
  severity?: string;
  verification: string;
  created_at: string;
  detail: string;
}

export function ReportsPage() {
  const { push } = useToast();
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    (async () => {
      try {
        const [inc, mem, debt, sec, req, arch, perf, know, tests] = await Promise.all([
          supabase.from('incidents').select('id,title,service,severity,status,confirmed_by_engineer,description,created_at'),
          supabase.from('memory_records').select('id,summary,service,verification_status,created_at'),
          supabase.from('debt_items').select('id,title,severity,status,created_at'),
          supabase.from('security_findings').select('id,title,severity,status,component,created_at'),
          supabase.from('requirement_analyses').select('id,project_name,created_at'),
          supabase.from('architecture_analyses').select('id,name,created_at'),
          supabase.from('performance_runs').select('id,name,created_at'),
          supabase.from('knowledge_entries').select('id,kind,title,created_at'),
          supabase.from('test_artifacts').select('id,kind,title,created_at'),
        ]);
        const out: ReportRow[] = [];
        for (const i of inc.data ?? []) {
          out.push({ id: i.id, area: 'Incident investigation', title: i.title, status: i.status, severity: i.severity, verification: i.confirmed_by_engineer ? 'engineer-confirmed' : 'hypotheses only', created_at: i.created_at, detail: `${i.service} — ${i.description.slice(0, 100)}` });
        }
        for (const m of mem.data ?? []) out.push({ id: m.id, area: 'Memory record', title: m.summary.slice(0, 70), status: m.verification_status, verification: m.verification_status, created_at: m.created_at, detail: m.service });
        for (const d of debt.data ?? []) out.push({ id: d.id, area: 'Technical debt', title: d.title, status: d.status, severity: d.severity, verification: 'tracked', created_at: d.created_at, detail: 'debt register entry' });
        for (const s of sec.data ?? []) out.push({ id: s.id, area: 'Security finding', title: s.title, status: s.status, severity: s.severity, verification: s.status === 'verified' ? 'verified' : s.status === 'false_positive' ? 'false positive' : 'open', created_at: s.created_at, detail: s.component ?? '' });
        for (const r of req.data ?? []) out.push({ id: r.id, area: 'Requirements analysis', title: r.project_name, status: 'saved', verification: 'report', created_at: r.created_at, detail: 'clarifier + scope + tasks + effort' });
        for (const a of arch.data ?? []) out.push({ id: a.id, area: 'Architecture risk', title: a.name, status: 'saved', verification: 'report', created_at: a.created_at, detail: 'graph analysis + blast radius' });
        for (const p of perf.data ?? []) out.push({ id: p.id, area: 'Performance analysis', title: p.name, status: 'saved', verification: 'report', created_at: p.created_at, detail: 'trends + anomalies + bottlenecks' });
        for (const k of know.data ?? []) out.push({ id: k.id, area: 'Team knowledge', title: k.title, status: k.kind, verification: 'record', created_at: k.created_at, detail: k.kind });
        for (const t of tests.data ?? []) out.push({ id: t.id, area: 'Testing artifact', title: t.title, status: t.kind, verification: 'planning only', created_at: t.created_at, detail: t.kind });
        setRows(out.sort((a, b) => b.created_at.localeCompare(a.created_at)));
      } catch (e) {
        push('error', e instanceof Error ? e.message : 'Failed to compile reports');
      } finally { setLoading(false); }
    })();
  }, [push]);

  const areas = ['all', ...new Set(rows.map((r) => r.area))];
  const filtered = filter === 'all' ? rows : rows.filter((r) => r.area === filter);

  const exportFull = () => {
    downloadJSON('sentinelops-report.json', {
      report_title: 'SentinelOps AI — Workspace Report',
      generated_at: new Date().toISOString(),
      note: 'Compiled from the connected workspace database. Seeded example rows are DEMO DATA.',
      sections: rows.reduce<Record<string, ReportRow[]>>((acc, r) => { (acc[r.area] ??= []).push(r); return acc; }, {}),
    });
  };

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Reports & Analytics"
        subtitle="A compiled report of every investigation, analysis and knowledge record in the workspace, with verification status for each line."
        right={
          <div className="flex gap-2">
            <button className="so-btn-ghost so-btn-sm" onClick={() => downloadCSV('sentinelops-report.csv', filtered as unknown as Record<string, unknown>[])}><Download size={13} /> CSV</button>
            <button className="so-btn-primary so-btn-sm" onClick={exportFull}><FileText size={13} /> Full report (JSON)</button>
          </div>
        }
      />

      <Card className="mb-4 p-1.5">
        <div className="flex flex-wrap gap-1">
          {areas.map((a) => (
            <button key={a} onClick={() => setFilter(a)} className={`rounded-lg px-3 py-1.5 text-xs ${filter === a ? 'bg-[#0ea5e9]/15 text-[#7dd3fc]' : 'text-[#8fa1c0] hover:bg-[#16203a]'}`}>{a === 'all' ? 'All areas' : a}</button>
          ))}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-[#23304d] px-4 py-3">
          <h3 className="text-sm font-semibold text-[#e6ecf7]">SentinelOps AI — Workspace Report</h3>
          <p className="text-xs text-[#5b6b8c]">Generated {new Date().toLocaleString()} · {filtered.length} line item(s) · seeded example rows are sample demonstrations</p>
        </div>
        {loading ? (
          <div className="flex items-center justify-center p-10"><Spinner /></div>
        ) : filtered.length === 0 ? (
          <p className="p-10 text-center text-sm text-[#8fa1c0]">No records in this area yet.</p>
        ) : (
          <div className="max-h-[600px] overflow-y-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-[#111a2c] text-xs uppercase tracking-wide text-[#5b6b8c]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Area</th>
                  <th className="px-4 py-2.5 font-medium">Item</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Verification</th>
                  <th className="px-4 py-2.5 font-medium">Date</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={`${r.area}-${r.id}`} className="border-t border-[#23304d] hover:bg-[#16203a]/50">
                    <td className="px-4 py-2.5 text-xs text-[#8fa1c0]">{r.area}</td>
                    <td className="max-w-[320px] px-4 py-2.5">
                      <div className="truncate text-[#e6ecf7]">{r.title}</div>
                      <div className="truncate text-[10px] text-[#5b6b8c]">{r.detail}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      {r.severity ? <Badge kind={r.severity}>{r.status}</Badge> : <span className="text-xs text-[#8fa1c0]">{r.status}</span>}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge kind={r.verification.includes('confirm') || r.verification === 'verified' ? 'verified' : r.verification === 'open' ? 'open' : 'unverified'}>{r.verification}</Badge>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-[#5b6b8c]">{timeAgo(r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
