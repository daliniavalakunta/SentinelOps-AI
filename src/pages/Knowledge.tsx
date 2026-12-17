import { useEffect, useState } from 'react';
import { BookOpen, ClipboardList, Handshake, MessageSquareText, Save, Search } from 'lucide-react';
import { supabase, audit } from '@/lib/supabase';
import { Badge, Card, DemoTag, EmptyState, PageHeader, Spinner, useToast, downloadJSON, timeAgo } from '@/components/ui';

type Kind = 'discussion' | 'handover' | 'decision';

interface DiscussionOut { decisions: string[]; action_items: string[]; unresolved: string[] }
interface HandoverOut { completed: string[]; pending: string[]; known_problems: string[]; documentation: string[] }
interface DecisionOut { context: string; decision: string; alternatives: string; consequences: string }

function summarizeDiscussion(text: string): DiscussionOut {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const decisions: string[] = [];
  const actions: string[] = [];
  const unresolved: string[] = [];
  for (const l of lines) {
    const norm = l.toLowerCase();
    const clean = l.replace(/^[*\-•\d.\s]+/, '');
    if (/decided|agreed|we will|consensus|approved|conclusion/i.test(norm)) decisions.push(clean);
    else if (/action|todo|will (?:do|send|add|create|update|fix|write|review)|owner:|follow ?up/i.test(norm)) actions.push(clean);
    else if (/\?$/.test(l) || /tbd|unresolved|open question|unclear|need to (?:check|confirm|decide)/i.test(norm)) unresolved.push(clean);
  }
  if (decisions.length === 0 && lines.length > 0) decisions.push('No explicit decision language detected — review the discussion for implicit agreements.');
  if (actions.length === 0 && lines.length > 0) actions.push('No explicit action items detected — assign owners before closing the discussion.');
  return { decisions: decisions.slice(0, 10), action_items: actions.slice(0, 10), unresolved: unresolved.slice(0, 8) };
}

function buildHandover(text: string): HandoverOut {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const out: HandoverOut = { completed: [], pending: [], known_problems: [], documentation: [] };
  let section: keyof HandoverOut | null = null;
  const sectionMap: [RegExp, keyof HandoverOut][] = [
    [/done|completed|shipped|finished/i, 'completed'],
    [/pending|todo|in progress|remaining|next/i, 'pending'],
    [/problem|issue|bug|known|blocker|risk/i, 'known_problems'],
    [/doc|runbook|wiki|link|reference/i, 'documentation'],
  ];
  for (const l of lines) {
    const header = sectionMap.find(([re]) => re.test(l) && l.length < 60);
    if (header) { section = header[1]; continue; }
    if (section) out[section].push(l.replace(/^[*\-•\d.\s]+/, ''));
  }
  if (out.completed.length === 0 && out.pending.length === 0 && lines.length > 0) {
    out.completed = lines.slice(0, Math.ceil(lines.length / 2));
    out.pending = lines.slice(Math.ceil(lines.length / 2));
  }
  return out;
}

export function KnowledgePage() {
  const { push } = useToast();
  const [tab, setTab] = useState<'discussion' | 'handover' | 'decision' | 'search'>('discussion');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [tags, setTags] = useState('');
  const [decision, setDecision] = useState<DecisionOut>({ context: '', decision: '', alternatives: '', consequences: '' });
  const [result, setResult] = useState<DiscussionOut | HandoverOut | null>(null);
  const [kind, setKind] = useState<Kind>('discussion');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<{ source: string; title: string; snippet: string; kind: string }[]>([]);
  const [entries, setEntries] = useState<{ id: string; kind: string; title: string; created_at: string }[]>([]);

  const loadEntries = () =>
    supabase.from('knowledge_entries').select('id,kind,title,created_at').order('created_at', { ascending: false }).limit(20)
      .then(({ data }) => setEntries(data ?? []));

  useEffect(() => { loadEntries(); }, []);

  const run = async () => {
    if (!text.trim()) { push('error', 'Paste the discussion or handover notes.'); return; }
    setBusy(true);
    try {
      if (tab === 'discussion') {
        const out = summarizeDiscussion(text);
        setResult(out); setKind('discussion');
        await supabase.from('knowledge_entries').insert({
          kind: 'discussion', title: title.trim() || 'Discussion summary',
          content: out as unknown as Record<string, unknown>,
          tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
        });
      } else {
        const out = buildHandover(text);
        setResult(out); setKind('handover');
        await supabase.from('knowledge_entries').insert({
          kind: 'handover', title: title.trim() || 'Handover report',
          content: out as unknown as Record<string, unknown>,
          tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
        });
      }
      audit('knowledge_saved', 'knowledge_entries', { kind });
      loadEntries();
      push('success', 'Saved to team knowledge.');
    } finally { setBusy(false); }
  };

  const saveDecision = async () => {
    if (!decision.decision.trim()) { push('error', 'The decision itself is required.'); return; }
    setBusy(true);
    try {
      await supabase.from('knowledge_entries').insert({
        kind: 'decision', title: title.trim() || decision.decision.slice(0, 60),
        content: decision as unknown as Record<string, unknown>,
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      });
      audit('decision_recorded', 'knowledge_entries', {});
      loadEntries();
      push('success', 'Decision record saved.');
    } finally { setBusy(false); }
  };

  const search = async () => {
    if (query.trim().length < 2) { push('error', 'Enter at least 2 characters.'); return; }
    setBusy(true);
    try {
      const like = `%${query.trim()}%`;
      const [know, mem, inv] = await Promise.all([
        supabase.from('knowledge_entries').select('*').or(`title.ilike.${like},content::text.ilike.${like}`).limit(5),
        supabase.from('memory_records').select('id,summary,resolution,verification_status,service').or(`summary.ilike.${like},resolution.ilike.${like},service.ilike.${like}`).limit(5),
        supabase.from('investigations').select('id,question,answer,category,created_at').eq('saved', true).or(`question.ilike.${like}`).limit(5),
      ]);
      const out: { source: string; title: string; snippet: string; kind: string }[] = [];
      for (const e of know.data ?? []) out.push({ source: 'Team knowledge', kind: e.kind, title: e.title, snippet: JSON.stringify(e.content).slice(0, 120) });
      for (const m of mem.data ?? []) out.push({ source: 'Hindsight memory', kind: m.verification_status, title: m.summary.slice(0, 70), snippet: `${m.service} · ${m.resolution?.slice(0, 90) ?? 'no resolution recorded'}` });
      for (const i of inv.data ?? []) out.push({ source: 'Investigations', kind: i.category, title: i.question.slice(0, 70), snippet: (i.answer as { content?: string })?.content?.slice(0, 120) ?? '' });
      setHits(out);
      if (out.length === 0) push('info', 'No matches found.');
    } finally { setBusy(false); }
  };

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Team Knowledge"
        subtitle="Summarize technical discussions, generate handovers, record decisions with rationale, and search everything the workspace has captured."
        right={<DemoTag />}
      />

      <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
        <div className="space-y-4">
          <Card className="p-1.5">
            <div className="flex flex-wrap gap-1">
              {([['discussion', 'Summarizer', <MessageSquareText size={13} />], ['handover', 'Handover', <Handshake size={13} />], ['decision', 'Decision record', <ClipboardList size={13} />], ['search', 'Search', <Search size={13} />]] as const).map(([id, label, icon]) => (
                <button key={id} onClick={() => setTab(id)} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm ${tab === id ? 'bg-[#0ea5e9]/15 text-[#7dd3fc]' : 'text-[#8fa1c0] hover:bg-[#16203a]'}`}>{icon} {label}</button>
              ))}
            </div>
          </Card>

          {(tab === 'discussion' || tab === 'handover') && (
            <Card className="p-4">
              <div className="space-y-3">
                <input className="so-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={tab === 'discussion' ? 'Discussion title' : 'Handover title'} />
                <div>
                  <label className="so-label">{tab === 'discussion' ? 'Pasted discussion' : 'Handover notes (sections like "Done:", "Pending:", "Known problems:", "Docs:" are detected)'}</label>
                  <textarea className="so-input resize-none" rows={10} value={text} onChange={(e) => setText(e.target.value)} />
                </div>
                <input className="so-input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="tags, comma-separated" />
                <button className="so-btn-primary w-full" onClick={run} disabled={busy}>
                  {busy ? <Spinner /> : <Save size={15} />} {tab === 'discussion' ? 'Summarize & save' : 'Generate handover & save'}
                </button>
              </div>
            </Card>
          )}

          {tab === 'decision' && (
            <Card className="p-4">
              <div className="space-y-3">
                <input className="so-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Decision title" />
                <textarea className="so-input resize-none" rows={3} value={decision.context} onChange={(e) => setDecision((d) => ({ ...d, context: e.target.value }))} placeholder="Context: what problem or forces led here?" />
                <textarea className="so-input resize-none" rows={3} value={decision.decision} onChange={(e) => setDecision((d) => ({ ...d, decision: e.target.value }))} placeholder="Decision: what was decided?" />
                <textarea className="so-input resize-none" rows={2} value={decision.alternatives} onChange={(e) => setDecision((d) => ({ ...d, alternatives: e.target.value }))} placeholder="Alternatives considered" />
                <textarea className="so-input resize-none" rows={2} value={decision.consequences} onChange={(e) => setDecision((d) => ({ ...d, consequences: e.target.value }))} placeholder="Consequences (positive and negative)" />
                <input className="so-input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="tags, comma-separated" />
                <button className="so-btn-primary w-full" onClick={saveDecision} disabled={busy}>
                  {busy ? <Spinner /> : <Save size={15} />} Record decision
                </button>
              </div>
            </Card>
          )}

          {tab === 'search' && (
            <Card className="p-4">
              <input className="so-input Mb-2" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search knowledge, memory, investigations…" onKeyDown={(e) => { if (e.key === 'Enter') search(); }} />
              <button className="so-btn-primary mt-2 w-full" onClick={search} disabled={busy}>{busy ? <Spinner /> : <Search size={15} />} Search workspace</button>
            </Card>
          )}

          <Card className="p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><BookOpen size={14} /> Knowledge entries</div>
            {entries.length === 0 ? <p className="text-xs text-[#8fa1c0]">No entries yet.</p> : (
              <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {entries.map((e) => (
                  <div key={e.id} className="flex items-center justify-between rounded-lg bg-[#0b1220] p-2.5">
                    <span className="line-clamp-1 text-sm text-[#e6ecf7]">{e.title}</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Badge kind="local">{e.kind}</Badge>
                      <span className="text-[10px] text-[#5b6b8c]">{timeAgo(e.created_at)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div>
          {tab === 'search' ? (
            hits.length === 0 ? (
              <EmptyState icon={<Search size={22} />} title="Search the workspace" message="Look across team knowledge, verified memory and saved investigations." />
            ) : (
              <div className="so-fade-in space-y-2">
                {hits.map((h, i) => (
                  <Card key={i} className="p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-[#e6ecf7]">{h.title}</span>
                      <Badge kind={h.kind === 'verified' ? 'verified' : 'local'}>{h.kind}</Badge>
                    </div>
                    <div className="mt-0.5 text-[10px] uppercase tracking-wide text-[#5b6b8c]">{h.source}</div>
                    <p className="mt-1 line-clamp-2 text-xs text-[#8fa1c0]">{h.snippet}</p>
                  </Card>
                ))}
              </div>
            )
          ) : result ? (
            <div className="so-fade-in space-y-4">
              {'decisions' in result ? (
                <>
                  <Card className="p-4"><h3 className="mb-2 text-sm font-semibold text-[#34d399]">Decisions ({result.decisions.length})</h3>
                    <ul className="list-inside list-disc space-y-1 text-sm text-[#c7d2e8]">{result.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul></Card>
                  <Card className="p-4"><h3 className="mb-2 text-sm font-semibold text-[#38bdf8]">Action items ({result.action_items.length})</h3>
                    <ul className="list-inside list-disc space-y-1 text-sm text-[#c7d2e8]">{result.action_items.map((d, i) => <li key={i}>{d}</li>)}</ul></Card>
                  <Card className="p-4"><h3 className="mb-2 text-sm font-semibold text-[#fbbf24]">Unresolved questions ({result.unresolved.length})</h3>
                    {result.unresolved.length === 0 ? <p className="text-sm text-[#8fa1c0]">None flagged.</p> :
                      <ul className="list-inside list-disc space-y-1 text-sm text-[#c7d2e8]">{result.unresolved.map((d, i) => <li key={i}>{d}</li>)}</ul>}</Card>
                </>
              ) : (
                <>
                  <div className="grid gap-4 md:grid-cols-2">
                    <Card className="p-4"><h3 className="mb-2 text-sm font-semibold text-[#34d399]">Completed ({result.completed.length})</h3>
                      <ul className="list-inside list-disc space-y-1 text-sm text-[#c7d2e8]">{result.completed.map((d, i) => <li key={i}>{d}</li>) || <li className="text-[#8fa1c0]">None listed.</li>}</ul></Card>
                    <Card className="p-4"><h3 className="mb-2 text-sm font-semibold text-[#38bdf8]">Pending ({result.pending.length})</h3>
                      <ul className="list-inside list-disc space-y-1 text-sm text-[#c7d2e8]">{result.pending.map((d, i) => <li key={i}>{d}</li>)}</ul></Card>
                    <Card className="p-4"><h3 className="mb-2 text-sm font-semibold text-[#f87171]">Known problems ({result.known_problems.length})</h3>
                      <ul className="list-inside list-disc space-y-1 text-sm text-[#c7d2e8]">{result.known_problems.map((d, i) => <li key={i}>{d}</li>)}</ul></Card>
                    <Card className="p-4"><h3 className="mb-2 text-sm font-semibold text-[#8b7cf6]">Documentation ({result.documentation.length})</h3>
                      <ul className="list-inside list-disc space-y-1 text-sm text-[#c7d2e8]">{result.documentation.map((d, i) => <li key={i}>{d}</li>)}</ul></Card>
                  </div>
                  <button className="so-btn-ghost so-btn-sm" onClick={() => downloadJSON('handover.json', result)}><Save size={13} /> Export handover</button>
                </>
              )}
            </div>
          ) : (
            <EmptyState icon={<BookOpen size={22} />} title="Nothing generated yet" message="Summarize a discussion, generate a handover, or record a decision from the tools on the left." />
          )}
        </div>
      </div>
    </div>
  );
}
