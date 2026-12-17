import { useEffect, useState } from 'react';
import { Brain, CheckCircle2, History, Search, Trash2 } from 'lucide-react';
import { supabase, audit } from '@/lib/supabase';
import { memorySimilarity } from '@/lib/assistant';
import type { MemoryRow } from '@/lib/types';
import { Badge, Card, ConfirmDialog, DemoTag, EmptyState, PageHeader, Spinner, useToast, timeAgo } from '@/components/ui';

export function MemoryPage() {
  const { push } = useToast();
  const [records, setRecords] = useState<MemoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [recallResults, setRecallResults] = useState<{ record: MemoryRow; similarity: number }[] | null>(null);
  const [selected, setSelected] = useState<MemoryRow | null>(null);
  const [correction, setCorrection] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase.from('memory_records').select('*').order('created_at', { ascending: false });
    if (error) push('error', error.message);
    setRecords(data ?? []);
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const recall = async () => {
    if (query.trim().length < 3) { push('error', 'Describe the incident in at least a few words.'); return; }
    setLoading(true);
    try {
      const scored = records
        .map((record) => ({
          record,
          similarity: memorySimilarity(query, `${record.summary} ${record.error_category} ${record.service} ${(record.evidence as string[]).join(' ')}`),
        }))
        .filter((r) => r.similarity > 0.1)
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, 5);
      for (const r of scored) {
        await supabase.from('memory_records').update({ times_recalled: r.record.times_recalled + 1 }).eq('id', r.record.id);
      }
      setRecallResults(scored);
      audit('memory_recall', 'memory_records', { hits: scored.length });
      push(scored.length > 0 ? 'success' : 'info',
        scored.length > 0 ? `${scored.length} similar record(s) recalled. Similarity is not proof — verify before reusing a resolution.` : 'No similar records found.');
    } finally { setLoading(false); }
  };

  const confirmRecord = async (record: MemoryRow) => {
    if (!correction.trim() && !record.confirmed_cause) { push('error', 'Record the confirmed cause first.'); return; }
    const { data, error } = await supabase
      .from('memory_records')
      .update({
        verification_status: 'verified',
        confirmed_cause: correction.trim() || record.confirmed_cause,
        last_verified_at: new Date().toISOString(),
        times_confirmed: record.times_confirmed + 1,
        updated_at: new Date().toISOString(),
      })
      .eq('id', record.id)
      .select('*')
      .single();
    if (error) { push('error', error.message); return; }
    setRecords((rs) => rs.map((r) => (r.id === data.id ? data : r)));
    setSelected(data);
    setCorrection('');
    audit('memory_verified', 'memory_records', { id: data.id });
    push('success', 'Memory record verified. It will now be offered to future investigations as a verified resolution.');
  };

  const supersede = async (record: MemoryRow) => {
    const { data, error } = await supabase
      .from('memory_records')
      .update({ verification_status: 'superseded', updated_at: new Date().toISOString() })
      .eq('id', record.id)
      .select('*')
      .single();
    if (error) { push('error', error.message); return; }
    setRecords((rs) => rs.map((r) => (r.id === data.id ? data : r)));
    push('info', 'Record marked superseded — it will no longer be offered as verified knowledge.');
  };

  const remove = async (id: string) => {
    const { error } = await supabase.from('memory_records').delete().eq('id', id);
    if (error) { push('error', error.message); return; }
    setRecords((rs) => rs.filter((r) => r.id !== id));
    if (selected?.id === id) setSelected(null);
    push('info', 'Memory record deleted.');
  };

  const stale = (r: MemoryRow) => r.last_verified_at && Date.now() - new Date(r.last_verified_at).getTime() > 90 * 86400000;

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Hindsight Memory"
        subtitle="The platform's long-term engineering memory. Retain verified outcomes, recall similar incidents, and keep the bank honest: unverified hypotheses never masquerade as confirmed resolutions."
        right={<DemoTag label="MEMORY BANK (SUPERABASE-BACKED)" />}
      />

      <div className="grid gap-4 xl:grid-cols-[400px_1fr]">
        <div className="space-y-4">
          <Card className="p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><Search size={15} className="text-[#38bdf8]" /> Recall similar incidents</div>
            <textarea className="so-input resize-none" rows={3} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Describe the problem, e.g. checkout 500s with pool wait timeouts…" />
            <button className="so-btn-primary mt-2 w-full" onClick={recall} disabled={loading}>
              {loading ? <Spinner /> : <Brain size={15} />} Recall from memory
            </button>
            {recallResults && (
              <div className="mt-3 space-y-2">
                {recallResults.length === 0 && <p className="text-xs text-[#8fa1c0]">No similar records.</p>}
                {recallResults.map(({ record, similarity }) => (
                  <button key={record.id} className="w-full rounded-lg border border-[#23304d] bg-[#0b1220] p-3 text-left hover:bg-[#16203a]" onClick={() => setSelected(record)}>
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-2 text-sm text-[#e6ecf7]">{record.summary}</span>
                      <span className="shrink-0 text-xs font-semibold text-[#38bdf8]">{(similarity * 100).toFixed(0)}%</span>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <Badge kind={record.verification_status}>{record.verification_status}</Badge>
                      <span className="text-[10px] text-[#5b6b8c]">{record.service}</span>
                    </div>
                  </button>
                ))}
                <p className="text-[10px] text-[#5b6b8c]">Similarity is a text-overlap signal, not proof of the same cause.</p>
              </div>
            )}
          </Card>

          <Card className="p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><History size={15} /> Memory bank</div>
            {loading ? <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="so-skeleton h-14" />)}</div>
              : records.length === 0 ? <p className="text-xs text-[#8fa1c0]">Empty. Verify an incident to create the first record.</p> : (
                <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                  {records.map((r) => (
                    <button key={r.id} className={`w-full rounded-lg border p-3 text-left ${selected?.id === r.id ? 'border-[#38bdf8]/60 bg-[#0ea5e9]/10' : 'border-[#23304d] bg-[#0b1220] hover:bg-[#16203a]'}`} onClick={() => setSelected(r)}>
                      <div className="flex items-start justify-between gap-2">
                        <span className="line-clamp-2 text-sm text-[#e6ecf7]">{r.summary}</span>
                        <Badge kind={r.verification_status}>{r.verification_status}</Badge>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-[#5b6b8c]">
                        <span>{r.service}</span><span>·</span><span>{r.error_category}</span>
                        {r.last_verified_at && <><span>·</span><span>verified {timeAgo(r.last_verified_at)}</span></>}
                        {stale(r) && <span className="text-[#fbbf24]">· possibly outdated</span>}
                      </div>
                    </button>
                  ))}
                </div>
              )}
          </Card>
        </div>

        <div>
          {!selected ? (
            <EmptyState icon={<Brain size={22} />} title="Memory quality controller" message="Select a record to verify, correct, supersede or inspect it. Verified records are offered to future investigations; unverified ones are shown only as weak, labeled signals." />
          ) : (
            <div className="so-fade-in space-y-4">
              <Card className="p-5">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-[#e6ecf7]">{selected.summary}</h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#8fa1c0]">
                      <Badge kind={selected.verification_status}>{selected.verification_status}</Badge>
                      <span>{selected.service} · {selected.environment} · {selected.error_category}</span>
                      <span>recalled {selected.times_recalled}× · confirmed {selected.times_confirmed}×</span>
                    </div>
                  </div>
                  <button className="so-btn-danger so-btn-sm" onClick={() => setConfirmDelete(selected.id)}><Trash2 size={13} /> Delete</button>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <div className="so-section-title mb-2">Evidence</div>
                    <ul className="space-y-1 font-mono text-xs text-[#8fa1c0]">
                      {(selected.evidence as string[]).map((e, i) => <li key={i} className="truncate">› {e}</li>)}
                    </ul>
                    <div className="so-section-title mb-2 mt-4">Original hypotheses</div>
                    <ul className="list-inside list-disc space-y-1 text-xs text-[#c7d2e8]">
                      {(selected.hypotheses as string[]).map((h, i) => <li key={i}>{h}</li>)}
                    </ul>
                  </div>
                  <div>
                    <div className="so-section-title mb-2">Confirmed cause</div>
                    {selected.confirmed_cause ? (
                      <div className="rounded-lg border border-[#14532d]/60 bg-[#052e16]/30 p-3 text-sm text-[#bbf7d0]">{selected.confirmed_cause}</div>
                    ) : (
                      <p className="text-sm text-[#8fa1c0]">Not confirmed yet — this record is a hypothesis only.</p>
                    )}
                    <div className="so-section-title mb-2 mt-4">Resolution</div>
                    {selected.resolution ? (
                      <div className="rounded-lg bg-[#0b1220] p-3 text-sm text-[#c7d2e8]">{selected.resolution}</div>
                    ) : (
                      <p className="text-sm text-[#8fa1c0]">No resolution recorded.</p>
                    )}
                    {selected.last_verified_at && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs text-[#8fa1c0]"><CheckCircle2 size={12} className="text-[#34d399]" /> Last verified {timeAgo(selected.last_verified_at)}{stale(selected) ? ' — flagged as potentially outdated' : ''}</p>
                    )}
                  </div>
                </div>
              </Card>

              <Card className="p-5">
                <div className="mb-2 text-sm font-semibold text-[#e6ecf7]">Quality controller actions</div>
                <p className="mb-3 text-xs text-[#8fa1c0]">Verification is explicit and human. Only you can promote a hypothesis to verified knowledge.</p>
                <textarea className="so-input mb-2 resize-none" rows={2} value={correction} onChange={(e) => setCorrection(e.target.value)} placeholder="Corrected cause or resolution (optional if already confirmed)…" />
                <div className="flex flex-wrap gap-2">
                  <button className="so-btn-primary so-btn-sm" onClick={() => confirmRecord(selected)}><CheckCircle2 size={13} /> Verify record</button>
                  <button className="so-btn-ghost so-btn-sm" onClick={() => supersede(selected)}>Mark superseded</button>
                </div>
              </Card>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Delete memory record?"
        message="This permanently removes the record from the memory bank. Future investigations will no longer recall it."
        confirmLabel="Delete"
        danger
        onConfirm={() => { if (confirmDelete) remove(confirmDelete); setConfirmDelete(null); }}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
