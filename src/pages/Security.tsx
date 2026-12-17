import { useEffect, useState } from 'react';
import { EyeOff, Package, ScanSearch, Shield, ShieldAlert } from 'lucide-react';
import { supabase, audit } from '@/lib/supabase';
import { analyzeCode, detectSecrets } from '@/lib/engines';
import type { SecretFinding } from '@/lib/types';
import { Badge, Card, DemoTag, EmptyState, PageHeader, Spinner, useToast, downloadCSV, downloadJSON } from '@/components/ui';

const SAMPLE_MANIFEST = `{
  "dependencies": {
    "express": "4.17.1",
    "lodash": "4.17.15",
    "axios": "0.19.0",
    "moment": "2.24.0",
    "left-pad": "1.1.0"
  }
}`;

// Known-issue notes for widely-used packages/versions — illustrative, sourced from
// public advisories; not a complete or current vulnerability database.
const DEP_NOTES: { pkg: RegExp; note: string; severity: 'critical' | 'high' | 'medium' | 'low' }[] = [
  { pkg: /^lodash@\s*4\.17\.(1[0-4]|[0-9])$/, note: 'lodash < 4.17.21 has known prototype pollution and command injection advisories (CVE-2020-8203, CVE-2021-23337). Upgrade to >= 4.17.21.', severity: 'high' },
  { pkg: /^axios@\s*0\.(1[0-9]|2[0-8])/, note: 'axios < 0.28 has known SSRF and ReDoS advisories. Upgrade to a current release.', severity: 'high' },
  { pkg: /^express@\s*4\.17\.1$/, note: 'express 4.17.1 predates later fixes (qs/ReDoS related). Upgrade to the latest 4.x.', severity: 'medium' },
  { pkg: /^moment@/, note: 'moment is in maintenance mode and has a known ReDoS advisory (CVE-2022-31129); consider migrating to date-fns or Temporal.', severity: 'medium' },
  { pkg: /^left-pad@/, note: 'left-pad is unmaintained and unnecessary — use String.prototype.padStart.', severity: 'low' },
];

function reviewManifest(text: string): { pkg: string; version: string; note: string; severity: string }[] {
  const out: { pkg: string; version: string; note: string; severity: string }[] = [];
  for (const line of text.split('\n')) {
    const m = line.match(/["']?([\w@-]+(?:\/[\w-]+)?)["']?\s*:\s*["']([^"']+)["']/i);
    if (!m) continue;
    const pkg = m[1];
    const version = m[2];
    const entry = DEP_NOTES.find((d) => d.pkg.test(`${pkg}@${version}`));
    if (entry) out.push({ pkg, version, note: entry.note, severity: entry.severity });
    else if (/^\d+\.\d+\.\d+$/.test(version) && (parseInt(version.split('.')[0]) === 0)) out.push({ pkg, version, note: 'Pinned to a 0.x version — 0.x packages have unstable APIs and often lag security fixes. Verify maintenance status.', severity: 'low' });
  }
  return out;
}

export function SecurityPage() {
  const { push } = useToast();
  const [tab, setTab] = useState<'secrets' | 'code' | 'deps'>('secrets');
  const [text, setText] = useState('');
  const [manifest, setManifest] = useState('');
  const [findings, setFindings] = useState<SecretFinding[] | null>(null);
  const [codeResult, setCodeResult] = useState<ReturnType<typeof analyzeCode> | null>(null);
  const [depResult, setDepResult] = useState<{ pkg: string; version: string; note: string; severity: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [register, setRegister] = useState<{ id: string; title: string; severity: string; status: string; component: string }[]>([]);

  const loadRegister = () =>
    supabase.from('security_findings').select('id,title,severity,status,component').order('created_at', { ascending: false }).limit(20)
      .then(({ data }) => setRegister(data ?? []));

  useEffect(() => { loadRegister(); }, []);

  const saveFindings = async (items: { title: string; severity: string; component: string; evidence: string; recommendation: string; kind: string }[]) => {
    if (items.length === 0) { push('info', 'No findings to register.'); return; }
    const { error } = await supabase.from('security_findings').insert(
      items.map((i) => ({ kind: i.kind, title: i.title, severity: i.severity, component: i.component, evidence: i.evidence, recommendation: i.recommendation })),
    );
    if (error) { push('error', error.message); return; }
    audit('security_findings_saved', 'security_findings', { count: items.length });
    loadRegister();
    push('success', `${items.length} finding(s) registered.`);
  };

  const runSecretScan = async () => {
    if (!text.trim()) { push('error', 'Paste text, logs or code to scan.'); return; }
    setBusy(true);
    try {
      const found = detectSecrets(text);
      setFindings(found);
      await saveFindings(found.map((f) => ({
        title: f.kind, severity: f.severity, component: 'pasted scan input',
        evidence: f.evidence, recommendation: f.message, kind: 'secret',
      })));
    } finally { setBusy(false); }
  };

  const runCodeReview = async () => {
    if (!text.trim()) { push('error', 'Paste code to review.'); return; }
    setBusy(true);
    try {
      const res = analyzeCode(text, /def |import |print\(/.test(text) ? 'python' : 'javascript');
      setCodeResult(res);
      const security = res.findings.filter((f) => ['sql-injection-risk', 'eval-usage', 'insecure-transport', 'credential-nearby'].includes(f.rule));
      await saveFindings(security.map((f) => ({
        title: f.rule, severity: f.severity, component: 'pasted code review',
        evidence: f.evidence, recommendation: f.message, kind: 'code',
      })));
    } finally { setBusy(false); }
  };

  const runDepReview = async () => {
    if (!manifest.trim()) { push('error', 'Paste a dependency manifest.'); return; }
    setBusy(true);
    try {
      const res = reviewManifest(manifest);
      setDepResult(res);
      await saveFindings(res.map((d) => ({
        title: `Dependency risk: ${d.pkg}@${d.version}`, severity: d.severity, component: d.pkg,
        evidence: `version ${d.version}`, recommendation: d.note, kind: 'dependency',
      })));
    } finally { setBusy(false); }
  };

  const updateStatus = async (id: string, status: string) => {
    await supabase.from('security_findings').update({ status }).eq('id', id);
    loadRegister();
    push('success', `Finding marked ${status}.`);
  };

  const sevCount = (s: string) => register.filter((r) => r.severity === s && r.status === 'open').length;

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Security Center"
        subtitle="Detect exposed secrets, review risky code patterns, and sanity-check dependency manifests. Findings feed a tracked register. This is a heuristic review — not a complete audit."
        right={<DemoTag label="HEURISTIC REVIEW" />}
      />

      <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {(['critical', 'high', 'medium'] as const).map((s) => (
              <Card key={s} className="p-3 text-center">
                <div className={`text-xl font-semibold ${s === 'critical' ? 'text-[#f87171]' : s === 'high' ? 'text-[#fbbf24]' : 'text-[#38bdf8]'}`}>{sevCount(s)}</div>
                <div className="text-[10px] uppercase tracking-wide text-[#5b6b8c]">open {s}</div>
              </Card>
            ))}
          </div>

          <Card className="p-1.5">
            <div className="flex flex-wrap gap-1">
              {([['secrets', 'Secret scan', <ScanSearch size={13} />], ['code', 'Code review', <Shield size={13} />], ['deps', 'Dependencies', <Package size={13} />]] as const).map(([id, label, icon]) => (
                <button key={id} onClick={() => setTab(id)} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm ${tab === id ? 'bg-[#0ea5e9]/15 text-[#7dd3fc]' : 'text-[#8fa1c0] hover:bg-[#16203a]'}`}>{icon} {label}</button>
              ))}
            </div>
          </Card>

          {tab !== 'deps' && (
            <Card className="p-4">
              <label className="so-label">{tab === 'secrets' ? 'Text, log or config to scan' : 'Code to review'}</label>
              <textarea className="so-input font-mono text-xs" rows={12} value={text} onChange={(e) => setText(e.target.value)}
                placeholder={tab === 'secrets' ? 'DATABASE_URL=postgres://admin:s3cret@db.prod.internal/app\nSTRIPE_KEY=sk_live_abc123...' : 'def report(user_input, db):\n    db.cursor().execute(f"SELECT * WHERE owner={user_input}")'} />
              <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-[#0c2a47]/30 p-2 text-[11px] text-[#bae6fd]">
                <EyeOff size={13} className="mt-0.5 shrink-0" /> Scanned locally in your browser. Findings are redacted before they are saved; do not paste real production secrets — rotate them, do not share them.
              </div>
              <button className="so-btn-primary mt-3 w-full" onClick={tab === 'secrets' ? runSecretScan : runCodeReview} disabled={busy}>
                {busy ? <Spinner /> : <ScanSearch size={15} />} {tab === 'secrets' ? 'Scan for secrets' : 'Review code'}
              </button>
            </Card>
          )}

          {tab === 'deps' && (
            <Card className="p-4">
              <label className="so-label">Dependency manifest (package.json / requirements.txt style)</label>
              <textarea className="so-input font-mono text-xs" rows={12} value={manifest} onChange={(e) => setManifest(e.target.value)} />
              <button className="mt-2 so-btn-ghost so-btn-sm w-full" onClick={() => setManifest(SAMPLE_MANIFEST)}>Load sample manifest</button>
              <p className="mt-2 text-[11px] text-[#8fa1c0]">
                Uses a small built-in advisory notes list — not a live vulnerability feed. No network requests are made.
              </p>
              <button className="so-btn-primary mt-3 w-full" onClick={runDepReview} disabled={busy}>
                {busy ? <Spinner /> : <Package size={15} />} Review dependencies
              </button>
            </Card>
          )}

          <Card className="p-4">
            <div className="mb-2 text-sm font-semibold text-[#e6ecf7]">Findings register</div>
            {register.length === 0 ? <p className="text-xs text-[#8fa1c0]">No findings registered.</p> : (
              <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
                {register.map((r) => (
                  <div key={r.id} className="rounded-lg bg-[#0b1220] p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-2 text-sm text-[#e6ecf7]">{r.title}</span>
                      <Badge kind={r.severity}>{r.severity}</Badge>
                    </div>
                    <div className="mt-1 text-[10px] text-[#5b6b8c]">{r.component}</div>
                    <div className="mt-1.5 flex gap-1">
                      {['open', 'verified', 'false_positive'].map((s) => (
                        <button key={s} onClick={() => updateStatus(r.id, s)}
                          className={`rounded px-1.5 py-0.5 text-[10px] ${r.status === s ? 'bg-[#0ea5e9]/15 text-[#7dd3fc]' : 'text-[#5b6b8c] hover:bg-[#16203a]'}`}>
                          {s.replace('_', ' ')}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {register.length > 0 && (
              <button className="so-btn-ghost so-btn-sm mt-2 w-full" onClick={() => downloadCSV('security-findings.csv', register as unknown as Record<string, unknown>[])}>
                Export register CSV
              </button>
            )}
          </Card>
        </div>

        <div>
          {tab === 'secrets' && findings && (
            <div className="so-fade-in space-y-3">
              {findings.length === 0 ? (
                <Card className="p-4 text-sm text-[#34d399]">No secret patterns detected in the supplied text.</Card>
              ) : findings.map((f, i) => (
                <Card key={i} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-medium text-[#e6ecf7]">{f.kind}</span>
                    <Badge kind={f.severity}>{f.severity}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-[#8fa1c0]">{f.message}</p>
                  <div className="mt-2 so-code text-[11px]">{f.evidence}</div>
                </Card>
              ))}
            </div>
          )}

          {tab === 'code' && codeResult && (
            <div className="so-fade-in space-y-3">
              <Card className="p-4">
                <h3 className="mb-3 text-sm font-semibold text-[#e6ecf7]">Security-relevant patterns ({codeResult.findings.filter((f) => ['sql-injection-risk', 'eval-usage', 'insecure-transport', 'credential-nearby'].includes(f.rule)).length})</h3>
                {codeResult.findings.filter((f) => ['sql-injection-risk', 'eval-usage', 'insecure-transport', 'credential-nearby'].includes(f.rule)).length === 0 ? (
                  <p className="text-sm text-[#34d399]">No high-risk patterns flagged in the supplied snippet.</p>
                ) : codeResult.findings.filter((f) => ['sql-injection-risk', 'eval-usage', 'insecure-transport', 'credential-nearby'].includes(f.rule)).map((f, i) => (
                  <div key={i} className="mb-2 rounded-lg border border-[#23304d] bg-[#0b1220] p-3">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm text-[#c7d2e8]">{f.message}</span>
                      <Badge kind={f.severity}>{f.severity}</Badge>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#5b6b8c]">{f.rule}{f.line ? ` · line ${f.line}` : ''}</div>
                    <div className="mt-1.5 so-code text-[11px]">{f.evidence}</div>
                  </div>
                ))}
              </Card>
              <p className="text-xs text-[#5b6b8c]">{codeResult.disclaimer}</p>
            </div>
          )}

          {tab === 'deps' && depResult && (
            <div className="so-fade-in space-y-3">
              {depResult.length === 0 ? (
                <Card className="p-4 text-sm text-[#34d399]">No notes match the supplied versions. This does not certify them as vulnerability-free — connect a real advisory feed for production use.</Card>
              ) : depResult.map((d, i) => (
                <Card key={i} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-sm text-[#e6ecf7]">{d.pkg}@{d.version}</span>
                    <Badge kind={d.severity}>{d.severity}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-[#8fa1c0]">{d.note}</p>
                </Card>
              ))}
            </div>
          )}

          {!findings && !codeResult && !depResult && (
            <EmptyState icon={<ShieldAlert size={22} />} title="No scan run yet" message="Choose a scan type, paste your input, and run it. Findings are saved to the register with redacted evidence." />
          )}
        </div>
      </div>
    </div>
  );
}
