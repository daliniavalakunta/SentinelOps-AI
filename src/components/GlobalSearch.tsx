import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

export interface SearchHit {
  module: string;
  navigate: string;
  title: string;
  snippet: string;
}

export function GlobalSearch({ onNavigate }: { onNavigate: (view: string) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        (boxRef.current?.querySelector('input') as HTMLInputElement | null)?.focus();
        setOpen(true);
      }
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('keydown', key);
    };
  }, []);

  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    setLoading(true);
    const t = setTimeout(async () => {
      const like = `%${q.trim()}%`;
      const [inc, mem, debt, know, sec] = await Promise.all([
        supabase.from('incidents').select('id,title,service,description').or(`title.ilike.${like},description.ilike.${like},service.ilike.${like}`).limit(4),
        supabase.from('memory_records').select('id,summary,service,error_category').or(`summary.ilike.${like},service.ilike.${like},error_category.ilike.${like}`).limit(3),
        supabase.from('debt_items').select('id,title,module').or(`title.ilike.${like},module.ilike.${like}`).limit(3),
        supabase.from('knowledge_entries').select('id,title,kind').ilike('title', like).limit(3),
        supabase.from('security_findings').select('id,title,component').or(`title.ilike.${like},component.ilike.${like}`).limit(3),
      ]);
      const out: SearchHit[] = [];
      for (const r of inc.data ?? []) out.push({ module: 'Incident Intelligence', navigate: 'incidents', title: r.title, snippet: `${r.service} — ${r.description.slice(0, 70)}` });
      for (const r of mem.data ?? []) out.push({ module: 'Hindsight Memory', navigate: 'memory', title: r.summary.slice(0, 60), snippet: `${r.service} · ${r.error_category}` });
      for (const r of debt.data ?? []) out.push({ module: 'Code Quality', navigate: 'debt', title: r.title, snippet: `module: ${r.module ?? '—'}` });
      for (const r of know.data ?? []) out.push({ module: 'Team Knowledge', navigate: 'knowledge', title: r.title, snippet: r.kind });
      for (const r of sec.data ?? []) out.push({ module: 'Security Center', navigate: 'security', title: r.title, snippet: r.component ?? '' });
      setHits(out);
      setLoading(false);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div ref={boxRef} className="relative w-full max-w-md">
      <input
        className="so-input pl-9"
        placeholder="Search incidents, memory, knowledge…  (Ctrl+K)"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
      />
      <svg className="pointer-events-none absolute left-3 top-2.5 text-[#5b6b8c]" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
      {open && q.trim().length >= 2 && (
        <div className="so-card so-fade-in absolute left-0 right-0 top-11 z-40 max-h-96 overflow-y-auto p-2 shadow-2xl">
          {loading && <div className="px-3 py-2 text-xs text-[#8fa1c0]">Searching…</div>}
          {!loading && hits.length === 0 && <div className="px-3 py-2 text-xs text-[#8fa1c0]">No matches in workspace data.</div>}
          {!loading && hits.map((h, i) => (
            <button
              key={i}
              className="block w-full rounded-lg px-3 py-2 text-left hover:bg-[#16203a]"
              onClick={() => { onNavigate(h.navigate); setOpen(false); setQ(''); }}
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-sm text-[#e6ecf7]">{h.title}</span>
                <span className="shrink-0 text-[10px] uppercase tracking-wide text-[#5b6b8c]">{h.module}</span>
              </div>
              <div className="truncate text-xs text-[#8fa1c0]">{h.snippet}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
