import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  message: string;
}

interface ToastCtx {
  push: (kind: Toast['kind'], message: string) => void;
}

const Ctx = createContext<ToastCtx>({ push: () => {} });

export function useToast() {
  return useContext(Ctx);
}

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const push = useCallback((kind: Toast['kind'], message: string) => {
    const id = nextId++;
    setToasts((t) => [...t, { id, kind, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  const remove = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));

  return (
    <Ctx.Provider value={{ push }}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`so-fade-in flex items-start gap-2 rounded-lg border p-3 text-sm shadow-lg backdrop-blur ${
              t.kind === 'success'
                ? 'border-[#14532d]/70 bg-[#052e16]/90 text-[#bbf7d0]'
                : t.kind === 'error'
                  ? 'border-[#7f1d1d]/70 bg-[#450a0a]/90 text-[#fecaca]'
                  : 'border-[#1e3a5f]/70 bg-[#0c2a47]/90 text-[#bae6fd]'
            }`}
          >
            {t.kind === 'success' ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : t.kind === 'error' ? <AlertTriangle size={16} className="mt-0.5 shrink-0" /> : <Info size={16} className="mt-0.5 shrink-0" />}
            <span className="flex-1">{t.message}</span>
            <button onClick={() => remove(t.id)} className="opacity-60 hover:opacity-100" aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function ConfirmDialog({
  open, title, message, confirmLabel = 'Confirm', danger = false, onConfirm, onCancel,
}: {
  open: boolean; title: string; message: string; confirmLabel?: string; danger?: boolean;
  onConfirm: () => void; onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onCancel}>
      <div className="so-card so-fade-in w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
        <h3 className="mb-2 flex items-center gap-2 text-base font-semibold text-[#e6ecf7]">
          {danger && <AlertTriangle size={18} className="text-[#fbbf24]" />}
          {title}
        </h3>
        <p className="mb-5 text-sm leading-relaxed text-[#8fa1c0]">{message}</p>
        <div className="flex justify-end gap-2">
          <button className="so-btn-ghost so-btn-sm" onClick={onCancel}>Cancel</button>
          <button className={danger ? 'so-btn-danger so-btn-sm' : 'so-btn-primary so-btn-sm'} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, message, action }: { icon: ReactNode; title: string; message: string; action?: ReactNode }) {
  return (
    <div className="so-card flex flex-col items-center justify-center gap-3 p-10 text-center">
      <div className="rounded-full border border-[#23304d] bg-[#16203a] p-3 text-[#8fa1c0]">{icon}</div>
      <h3 className="text-sm font-semibold text-[#e6ecf7]">{title}</h3>
      <p className="max-w-sm text-sm text-[#8fa1c0]">{message}</p>
      {action}
    </div>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="so-spin">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function LoadingBlock({ label = 'Analyzing…' }: { label?: string }) {
  return (
    <div className="so-card flex items-center gap-3 p-6 text-sm text-[#8fa1c0]">
      <Spinner /> {label}
    </div>
  );
}

export function ErrorBlock({ message }: { message: string }) {
  return (
    <div className="so-card border-[#7f1d1d]/60 bg-[#450a0a]/30 p-4 text-sm text-[#fecaca]">
      <div className="flex items-center gap-2 font-medium"><AlertTriangle size={15} /> Something went wrong</div>
      <p className="mt-1 text-[#f1b8b8]">{message}</p>
    </div>
  );
}

const SEV_STYLES: Record<string, string> = {
  critical: 'bg-[#7f1d1d]/40 text-[#fca5a5] border border-[#7f1d1d]/60',
  high: 'bg-[#78350f]/40 text-[#fcd34d] border border-[#78350f]/60',
  medium: 'bg-[#1e3a5f]/50 text-[#93c5fd] border border-[#1e3a8a]/60',
  low: 'bg-[#134e4a]/40 text-[#5eead4] border border-[#134e4a]/60',
  open: 'bg-[#7f1d1d]/40 text-[#fca5a5] border border-[#7f1d1d]/60',
  investigating: 'bg-[#78350f]/40 text-[#fcd34d] border border-[#78350f]/60',
  resolved: 'bg-[#14532d]/40 text-[#86efac] border border-[#14532d]/60',
  verified: 'bg-[#14532d]/40 text-[#86efac] border border-[#14532d]/60',
  unverified: 'bg-[#3f3f46]/40 text-[#d4d4d8] border border-zinc-700/60',
  superseded: 'bg-[#3f3f46]/40 text-[#a1a1aa] border border-zinc-700/60',
  demo: 'bg-[#312e81]/30 text-[#a5b4fc] border border-[#3730a3]/60',
  groq: 'bg-[#0c2a47]/60 text-[#7dd3fc] border border-[#0c4a6e]/60',
  local: 'bg-[#1e3a5f]/50 text-[#93c5fd] border border-[#1e3a8a]/60',
};

export function Badge({ kind, children }: { kind: string; children: ReactNode }) {
  return <span className={`so-badge ${SEV_STYLES[kind] ?? SEV_STYLES.local}`}>{children}</span>;
}

export function DemoTag({ label = 'DEMO DATA' }: { label?: string }) {
  return <Badge kind="demo">{label}</Badge>;
}

export function PageHeader({ title, subtitle, right }: { title: string; subtitle: string; right?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#e6ecf7]">{title}</h1>
        <p className="mt-1 max-w-2xl text-sm text-[#8fa1c0]">{subtitle}</p>
      </div>
      {right}
    </div>
  );
}

export function Card({ children, className = '', onClick }: { children: ReactNode; className?: string; onClick?: () => void }) {
  return (
    <div className={`so-card ${onClick ? 'so-card-hover' : ''} ${className}`} onClick={onClick}>
      {children}
    </div>
  );
}

export function StatCard({ icon, label, value, tone = 'default', onClick, sub }: {
  icon: ReactNode; label: string; value: number | string; tone?: 'default' | 'danger' | 'warn' | 'good' | 'accent'; onClick?: () => void; sub?: string;
}) {
  const toneCls = {
    default: 'text-[#e6ecf7]', danger: 'text-[#f87171]', warn: 'text-[#fbbf24]', good: 'text-[#34d399]', accent: 'text-[#38bdf8]',
  }[tone];
  return (
    <Card className={`p-4 ${onClick ? '' : ''}`} onClick={onClick}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-[#8fa1c0]">{label}</span>
        <span className="text-[#5b6b8c]">{icon}</span>
      </div>
      <div className={`mt-2 text-2xl font-semibold ${toneCls}`}>{value}</div>
      {sub && <div className="mt-1 text-xs text-[#5b6b8c]">{sub}</div>}
    </Card>
  );
}

export function downloadJSON(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadCSV(filename: string, rows: Record<string, unknown>[]) {
  if (rows.length === 0) return;
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = String(v ?? '').replace(/"/g, '""');
    return /[",\n]/.test(s) ? `"${s}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}
