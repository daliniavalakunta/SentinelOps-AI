import { useEffect, useState } from 'react';
import { CheckCircle2, Database, ExternalLink, KeyRound, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Card, DemoTag, PageHeader, Spinner, useToast } from '@/components/ui';

interface IntegrationState {
  id: string;
  name: string;
  purpose: string;
  configured: boolean;
  howTo: string;
  docs: string;
}

export function SettingsPage() {
  const { push } = useToast();
  const [checking, setChecking] = useState(true);
  const [dbOk, setDbOk] = useState<boolean | null>(null);
  const [groqOk, setGroqOk] = useState<boolean | null>(null);
  const [audit, setAudit] = useState<{ action: string; entity: string; created_at: string }[]>([]);

  useEffect(() => {
    (async () => {
      try {
        const { error } = await supabase.from('incidents').select('id').limit(1);
        setDbOk(!error);
      } catch {
        setDbOk(false);
      }
      try {
        const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-gateway`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}` },
          body: JSON.stringify({ kind: 'assistant', question: 'health check ping' }),
        });
        if (res.ok) {
          const data = await res.json();
          setGroqOk(data.provider === 'groq');
        } else setGroqOk(false);
      } catch {
        setGroqOk(false);
      }
      const { data } = await supabase.from('audit_log').select('action,entity,created_at').order('created_at', { ascending: false }).limit(12);
      setAudit(data ?? []);
      setChecking(false);
    })();
  }, []);

  const integrations: IntegrationState[] = [
    {
      id: 'db', name: 'Workspace database (Supabase)', purpose: 'Persists incidents, memory, findings, analyses and audit records.',
      configured: dbOk === true, howTo: 'Pre-provisioned for this project — no action needed.', docs: 'https://supabase.com/docs',
    },
    {
      id: 'groq', name: 'Groq LLM reasoning', purpose: 'Optional LLM refinement for the assistant, incident analysis, requirements and code review.',
      configured: groqOk === true, howTo: 'Add GROQ_API_KEY as an Edge Function secret in the Supabase dashboard. The key never reaches the browser; the frontend falls back to the local heuristic engine until it is set.', docs: 'https://console.groq.com/keys',
    },
    {
      id: 'hindsight', name: 'Hindsight Cloud memory', purpose: 'Optional external long-term memory service. This prototype ships an equivalent memory bank backed by the workspace database (retention, recall, similarity, verification statuses).',
      configured: false, howTo: 'The built-in memory bank is fully functional. A Hindsight Cloud account can be wired into the same interface later; until then this row honestly reports "not integrated".', docs: 'https://hindsight.vectorize.io',
    },
  ];

  return (
    <div className="so-fade-in mx-auto max-w-5xl">
      <PageHeader
        title="Integrations & Settings"
        subtitle="Live status of every integration. Nothing here is fake — states below are checked against the running system each time you open this page."
        right={<DemoTag label="LIVE STATUS" />}
      />

      {checking ? (
        <Card className="flex items-center gap-3 p-6 text-sm text-[#8fa1c0]"><Spinner /> Checking integrations…</Card>
      ) : (
        <div className="space-y-4">
          {integrations.map((i) => (
            <Card key={i.id} className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className={`mt-0.5 flex h-9 w-9 items-center justify-center rounded-lg ${i.configured ? 'bg-[#14532d]/40 text-[#34d399]' : 'bg-[#78350f]/30 text-[#fbbf24]'}`}>
                    {i.id === 'db' ? <Database size={17} /> : i.id === 'groq' ? <KeyRound size={17} /> : <ExternalLink size={17} />}
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-[#e6ecf7]">{i.name}</h3>
                      {i.configured ? (
                        <span className="flex items-center gap-1 rounded-full bg-[#14532d]/30 px-2 py-0.5 text-[11px] text-[#86efac]"><CheckCircle2 size={11} /> operational</span>
                      ) : (
                        <span className="flex items-center gap-1 rounded-full bg-[#78350f]/30 px-2 py-0.5 text-[11px] text-[#fcd34d]"><XCircle size={11} /> not configured</span>
                      )}
                    </div>
                    <p className="mt-1 max-w-xl text-sm text-[#8fa1c0]">{i.purpose}</p>
                    {!i.configured && <p className="mt-1.5 max-w-xl text-xs text-[#7dd3fc]">Setup: {i.howTo}</p>}
                    <a href={i.docs} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-[#38bdf8] hover:underline">{i.docs}</a>
                  </div>
                </div>
              </div>
            </Card>
          ))}

          <Card className="p-5">
            <h3 className="mb-3 text-sm font-semibold text-[#e6ecf7]">How analysis works without credentials</h3>
            <ul className="list-inside list-disc space-y-1.5 text-sm text-[#8fa1c0]">
              <li>All heuristic engines (log analysis, secret detection, code review, graph analysis, statistics) run locally in your browser and are fully functional without any external API.</li>
              <li>When a Groq key is configured, structured local findings are refined by the LLM through a server-side gateway — the key never touches the browser.</li>
              <li>Every page labels its output source: local engine, Groq, or DEMO DATA for seeded examples.</li>
              <li>Sensitive values are redacted before analysis and before anything is stored.</li>
            </ul>
          </Card>

          <Card className="p-5">
            <h3 className="mb-3 text-sm font-semibold text-[#e6ecf7]">Audit trail (latest 12 events)</h3>
            {audit.length === 0 ? <p className="text-sm text-[#8fa1c0]">No audited actions yet.</p> : (
              <div className="space-y-1.5 font-mono text-xs">
                {audit.map((a, i) => (
                  <div key={i} className="flex items-center gap-3 text-[#8fa1c0]">
                    <span className="text-[#34d399]">{a.action}</span>
                    <span>{a.entity}</span>
                    <span className="ml-auto text-[#5b6b8c]">{new Date(a.created_at).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="border-[#7f1d1d]/40 bg-[#450a0a]/10 p-5">
            <h3 className="mb-2 text-sm font-semibold text-[#fecaca]">Demo data</h3>
            <p className="text-sm text-[#f1b8b8]">
              The workspace was seeded with realistic demonstration records (incidents, memory, findings, metrics) so every module is explorable immediately.
              All pages label this seed data as DEMO DATA. Records you create yourself are real and persist in the connected database.
            </p>
            <button className="so-btn-ghost so-btn-sm mt-3" onClick={() => push('info', 'Demo seed data is managed by the database migration and is intentionally not deleted from the app. Contact the workspace owner to re-seed.')}>
              About resetting demo data
            </button>
          </Card>
        </div>
      )}
    </div>
  );
}
