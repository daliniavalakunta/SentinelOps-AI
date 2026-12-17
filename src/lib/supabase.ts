import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabase = createClient(url, anonKey);

export async function audit(action: string, entity: string, detail: Record<string, unknown> = {}) {
  const { error } = await supabase.from('audit_log').insert({ action, entity, detail });
  if (error) console.warn('audit write failed', error.message);
}

// AI gateway: calls the Groq-backed edge function when GROQ_API_KEY is configured,
// falls back to the local heuristic engine otherwise.
export interface GatewayAnswer {
  model: string;
  content: string;
  provider: 'groq' | 'local-heuristic';
  error?: string;
}

export async function callAIKind(kind: string, payload: Record<string, unknown>): Promise<GatewayAnswer | null> {
  try {
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-gateway`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${anonKey}`,
      },
      body: JSON.stringify({ kind, ...payload }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data.model !== 'string' || typeof data.content !== 'string') return null;
    return data as GatewayAnswer;
  } catch {
    return null;
  }
}
