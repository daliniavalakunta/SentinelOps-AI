import { useEffect, useRef, useState } from 'react';
import { Brain, Copy, Paperclip, Save, Send, Sparkles, ThumbsDown, ThumbsUp, Trash2, Wand2 } from 'lucide-react';
import { supabase, audit } from '@/lib/supabase';
import { SUGGESTED_PROMPTS, answerQuestion, categorize, memorySimilarity } from '@/lib/assistant';
import type { MemoryRow } from '@/lib/types';
import { Badge, Card, ConfirmDialog, DemoTag, PageHeader, Spinner, timeAgo } from '@/components/ui';
import { useToast } from '@/components/ui';

interface Turn {
  id: string;
  question: string;
  categoryLabel: string;
  content: string;
  model: string;
  hypotheses: { text: string; confidence: number; evidence: string[] }[];
  context_needed: string[];
  disclaimer: string;
  feedback?: 'up' | 'down';
}

const DEFAULT_LOG = `2026-12-17T09:02:14Z WARN  pool: wait queue timeout after 5000ms (active=50/50)
2026-12-17T09:02:16Z ERROR TimeoutError: acquiring connection from pool timed out
2026-12-17T09:02:19Z ERROR sqlalchemy.exc.OperationalError: (psycopg2.OperationalError) connection pool exhausted`;

export function AssistantPage() {
  const { push } = useToast();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setInput] = useState('');
  const [attachment, setAttachment] = useState('');
  const [busy, setBusy] = useState(false);
  const [memory, setMemory] = useState<MemoryRow[]>([]);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [confirmClear, setConfirmClear] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    supabase.from('memory_records').select('*').then(({ data }) => setMemory(data ?? []));
    supabase
      .from('investigations')
      .select('id,question,answer,category,model,created_at')
      .order('created_at', { ascending: false })
      .limit(10)
      .then(({ data }) => {
        if (data) {
          setSavedIds(new Set(data.map((d) => d.id)));
          setTurns(
            data.reverse().map((d) => ({
              id: d.id,
              question: d.question,
              categoryLabel: d.category,
              content: (d.answer as { content?: string })?.content ?? '',
              model: d.model,
              hypotheses: (d.answer as { hypotheses?: Turn['hypotheses'] })?.hypotheses ?? [],
              context_needed: (d.answer as { context_needed?: string[] })?.context_needed ?? [],
              disclaimer: (d.answer as { disclaimer?: string })?.disclaimer ?? '',
            })),
          );
        }
      });
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, busy]);

  const ask = async (q?: string) => {
    const text = (q ?? question).trim();
    if (!text || busy) return;
    setBusy(true);
    setInput('');
    const fullText = attachment.trim() ? `${text}\n\nAttached log/context:\n${attachment}` : text;
    try {
      const scored = memory
        .map((m) => ({
          id: m.id,
          summary: m.summary,
          resolution: m.resolution ?? undefined,
          similarity: memorySimilarity(fullText, `${m.summary} ${m.error_category} ${m.service}`),
        }))
        .filter((m) => m.similarity > 0.15)
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, 3);

      const result = await answerQuestion(fullText, scored);
      const turn: Turn = {
        id: crypto.randomUUID(),
        question: text,
        categoryLabel: result.categoryLabel,
        content: result.content,
        model: result.model,
        hypotheses: result.hypotheses,
        context_needed: result.context_needed,
        disclaimer: result.disclaimer,
      };
      setTurns((t) => [...t, turn]);
      setAttachment('');
      audit('assistant_query', 'investigations', { category: result.category, model: result.model });
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'Analysis failed');
    } finally {
      setBusy(false);
    }
  };

  const saveTurn = async (turn: Turn) => {
    const { data, error } = await supabase
      .from('investigations')
      .insert({
        question: turn.question,
        answer: {
          content: turn.content,
          hypotheses: turn.hypotheses,
          context_needed: turn.context_needed,
          disclaimer: turn.disclaimer,
        },
        category: turn.categoryLabel,
        model: turn.model,
      })
      .select('id')
      .single();
    if (error) { push('error', `Save failed: ${error.message}`); return; }
    setSavedIds((s) => new Set(s).add(data.id));
    setTurns((ts) => ts.map((t) => (t.id === turn.id ? { ...t, id: data.id } : t)));
    push('success', 'Investigation saved to workspace history.');
  };

  const sendFeedback = async (turn: Turn, feedback: 'up' | 'down') => {
    setTurns((ts) => ts.map((t) => (t.id === turn.id ? { ...t, feedback } : t)));
    if (savedIds.has(turn.id)) {
      await supabase.from('investigations').update({ feedback }).eq('id', turn.id);
    }
    push('info', feedback === 'up' ? 'Marked helpful. Feedback recorded.' : 'Marked unhelpful. Feedback recorded.');
  };

  const deleteTurn = async (turn: Turn) => {
    if (savedIds.has(turn.id)) await supabase.from('investigations').delete().eq('id', turn.id);
    setTurns((ts) => ts.filter((t) => t.id !== turn.id));
    setSavedIds((s) => { const n = new Set(s); n.delete(turn.id); return n; });
    push('info', 'Turn removed from history.');
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 200_000) { push('error', 'File exceeds 200 KB limit.'); return; }
    const text = await file.text();
    setAttachment(text.slice(0, 20_000));
    push('success', `Attached ${file.name}.`);
  };

  return (
    <div className="so-fade-in mx-auto max-w-5xl">
      <PageHeader
        title="AI Engineering Assistant"
        subtitle="Describe any engineering problem. Answers combine structured local analysis with verified memory; enable Groq in Settings for LLM reasoning."
        right={<DemoTag label="LOCAL ENGINE + OPTIONAL AI" />}
      />

      <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
        <div className="flex min-h-[60vh] flex-col gap-3">
          {turns.length === 0 && (
            <Card className="p-6">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]">
                <Sparkles size={16} className="text-[#38bdf8]" /> Start an investigation
              </div>
              <p className="mb-4 text-sm text-[#8fa1c0]">
                Try a suggested prompt or describe your own problem. Attach logs for signature analysis.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {SUGGESTED_PROMPTS.map((p) => (
                  <button key={p} onClick={() => ask(p)} className="rounded-lg border border-[#23304d] bg-[#0b1220] p-3 text-left text-sm text-[#c7d2e8] transition-colors hover:border-[#38bdf8]/50 hover:bg-[#16203a]">
                    {p}
                  </button>
                ))}
              </div>
            </Card>
          )}

          {turns.map((turn) => (
            <Card key={turn.id} className="p-4">
              <div className="mb-2 flex items-start justify-between gap-3">
                <div className="text-sm font-medium text-[#e6ecf7]">{turn.question}</div>
                <div className="flex shrink-0 gap-1">
                  <button className="rounded p-1 text-[#5b6b8c] hover:text-white" title="Copy" onClick={() => { navigator.clipboard.writeText(turn.content); push('success', 'Copied to clipboard.'); }}>
                    <Copy size={14} />
                  </button>
                  <button className="rounded p-1 text-[#5b6b8c] hover:text-white" title="Save to history" onClick={() => saveTurn(turn)}>
                    <Save size={14} />
                  </button>
                  <button className="rounded p-1 text-[#5b6b8c] hover:text-white" title="Delete" onClick={() => deleteTurn(turn)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
              <div className="mb-2 flex flex-wrap gap-1.5">
                <Badge kind="local">{turn.categoryLabel}</Badge>
                <Badge kind={turn.model === 'local-heuristic' ? 'local' : 'groq'}>{turn.model}</Badge>
              </div>
              <div className="whitespace-pre-wrap text-sm leading-relaxed text-[#c7d2e8]">{turn.content}</div>
              {turn.hypotheses.length > 0 && (
                <div className="mt-3 rounded-lg border border-[#23304d] bg-[#0b1220] p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#8b7cf6]">
                    <Brain size={12} /> Related verified experience
                  </div>
                  {turn.hypotheses.map((h, i) => (
                    <div key={i} className="mb-1.5 text-xs text-[#8fa1c0]">
                      <span className="text-[#c7d2e8]">{h.text}</span> · {(h.confidence * 100).toFixed(0)}% match
                    </div>
                  ))}
                </div>
              )}
              {turn.context_needed.length > 0 && (
                <div className="mt-3 rounded-lg bg-[#0c2a47]/30 p-3 text-xs text-[#bae6fd]">
                  <span className="font-semibold">To go deeper, provide:</span>
                  <ul className="mt-1 list-inside list-disc space-y-0.5">
                    {turn.context_needed.map((c, i) => <li key={i}>{c}</li>)}
                  </ul>
                </div>
              )}
              <div className="mt-3 flex items-center justify-between border-t border-[#23304d] pt-2">
                <span className="text-[10px] text-[#5b6b8c]">{turn.disclaimer}</span>
                <div className="flex gap-1">
                  <button
                    className={`rounded p-1 ${turn.feedback === 'up' ? 'text-[#34d399]' : 'text-[#5b6b8c] hover:text-white'}`}
                    onClick={() => sendFeedback(turn, 'up')} title="Helpful"
                  >
                    <ThumbsUp size={13} />
                  </button>
                  <button
                    className={`rounded p-1 ${turn.feedback === 'down' ? 'text-[#f87171]' : 'text-[#5b6b8c] hover:text-white'}`}
                    onClick={() => sendFeedback(turn, 'down')} title="Not helpful"
                  >
                    <ThumbsDown size={13} />
                  </button>
                </div>
              </div>
            </Card>
          ))}

          {busy && (
            <Card className="flex items-center gap-3 p-4 text-sm text-[#8fa1c0]">
              <Spinner /> Analyzing your problem…
            </Card>
          )}
          <div ref={bottomRef} />

          <Card className="sticky bottom-0 p-3">
            {attachment && (
              <div className="mb-2 flex items-center gap-2 rounded-lg bg-[#0c2a47]/40 px-3 py-2 text-xs text-[#bae6fd]">
                <Paperclip size={12} /> Attached context ({attachment.length} chars)
                <button className="ml-auto text-[#8fa1c0] hover:text-white" onClick={() => setAttachment('')}><Trash2 size={12} /></button>
              </div>
            )}
            <div className="flex items-end gap-2">
              <textarea
                className="so-input min-h-[44px] flex-1 resize-none"
                rows={2}
                placeholder="Describe the engineering problem…"
                value={question}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }}
              />
              <label className="so-btn-ghost cursor-pointer" title="Attach log or context file (.txt, .log)">
                <Paperclip size={15} />
                <input type="file" accept=".txt,.log,text/plain" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
              </label>
              <button className="so-btn-primary" onClick={() => ask()} disabled={busy || !question.trim()}>
                <Send size={15} /> Ask
              </button>
            </div>
          </Card>
        </div>

        <div className="space-y-3">
          <Card className="p-4">
            <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-[#e6ecf7]"><Wand2 size={14} className="text-[#8b7cf6]" /> Quick prompts</div>
            <div className="space-y-1.5">
              {SUGGESTED_PROMPTS.slice(0, 6).map((p) => (
                <button key={p} onClick={() => ask(p)} disabled={busy} className="block w-full rounded-lg px-2.5 py-2 text-left text-xs text-[#8fa1c0] hover:bg-[#16203a] hover:text-[#e6ecf7] disabled:opacity-50">
                  {p}
                </button>
              ))}
            </div>
          </Card>
          <Card className="p-4">
            <div className="mb-2 text-sm font-semibold text-[#e6ecf7]">Session</div>
            <p className="mb-3 text-xs text-[#8fa1c0]">{turns.length} conversation turn(s). Saved turns persist in the workspace database.</p>
            <button className="so-btn-ghost so-btn-sm w-full" onClick={() => setConfirmClear(true)} disabled={turns.length === 0}>
              <Trash2 size={13} /> Clear conversation
            </button>
          </Card>
          <Card className="p-4">
            <div className="mb-1.5 text-sm font-semibold text-[#e6ecf7]">How answers work</div>
            <ul className="list-inside list-disc space-y-1 text-xs text-[#8fa1c0]">
              <li>Question is categorized locally.</li>
              <li>Verified memory is searched by similarity.</li>
              <li>Groq refines the answer if configured; otherwise the local engine responds.</li>
              <li>Nothing is claimed verified without your confirmation.</li>
            </ul>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirmClear}
        title="Clear conversation?"
        message="Saved turns already stored in the workspace will remain; the in-view conversation will be cleared."
        confirmLabel="Clear"
        onConfirm={() => { setTurns([]); setConfirmClear(false); push('info', 'Conversation cleared.'); }}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}
