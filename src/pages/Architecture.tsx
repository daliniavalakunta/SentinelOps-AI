import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background, Controls, MarkerType, ReactFlow, type Edge, type Node,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { Bomb, GitBranch, Save, Workflow, Zap } from 'lucide-react';
import { supabase, audit } from '@/lib/supabase';
import { analyzeGraph, blastRadius, type GraphInput } from '@/lib/engines';
import { Badge, Card, DemoTag, EmptyState, PageHeader, Spinner, useToast, downloadJSON } from '@/components/ui';

const SAMPLE: GraphInput = {
  components: [
    { id: 'gateway', label: 'API Gateway', type: 'edge', deps: ['auth', 'catalog', 'checkout'] },
    { id: 'auth', label: 'Auth Service', type: 'service', deps: ['users-db'] },
    { id: 'catalog', label: 'Catalog Service', type: 'service', deps: ['catalog-db', 'search'] },
    { id: 'checkout', label: 'Checkout Service', type: 'service', deps: ['orders-db', 'payments', 'inventory'] },
    { id: 'payments', label: 'Payments Service', type: 'service', deps: ['ledger-db', 'fraud'] },
    { id: 'inventory', label: 'Inventory Service', type: 'service', deps: ['orders-db'] },
    { id: 'fraud', label: 'Fraud Scoring', type: 'service', deps: ['ledger-db'] },
    { id: 'search', label: 'Search Indexer', type: 'service', deps: ['catalog-db'] },
    { id: 'orders-db', label: 'Orders DB', type: 'datastore', deps: [] },
    { id: 'catalog-db', label: 'Catalog DB', type: 'datastore', deps: [] },
    { id: 'ledger-db', label: 'Ledger DB', type: 'datastore', deps: [] },
    { id: 'users-db', label: 'Users DB', type: 'datastore', deps: [] },
  ],
};

const TYPE_STYLE: Record<string, { bg: string; border: string }> = {
  edge: { bg: '#0c2a47', border: '#38bdf8' },
  service: { bg: '#16203a', border: '#8b7cf6' },
  datastore: { bg: '#052e16', border: '#34d399' },
};

function toFlow(input: GraphInput, highlight: Set<string> | null, failed: string | null): { nodes: Node[]; edges: Edge[] } {
  const cols = 4;
  const nodes: Node[] = input.components.map((c, i) => {
    const style = TYPE_STYLE[c.type] ?? TYPE_STYLE.service;
    const isHi = highlight?.has(c.id);
    const isFailed = failed === c.id;
    return {
      id: c.id,
      position: { x: (i % cols) * 220, y: Math.floor(i / cols) * 120 },
      data: { label: <div className="text-center"><div className="text-xs font-semibold">{c.label}</div><div className="text-[9px] uppercase tracking-wide opacity-60">{c.type}</div></div> },
      style: {
        background: isFailed ? '#450a0a' : isHi ? '#0c2a47' : style.bg,
        border: `2px solid ${isFailed ? '#f87171' : isHi ? '#38bdf8' : style.border}`,
        borderRadius: 10, color: '#e6ecf7', width: 170, padding: 6,
      },
    };
  });
  const edges: Edge[] = [];
  for (const c of input.components) {
    for (const d of c.deps) {
      if (!input.components.some((x) => x.id === d)) continue;
      const active = highlight?.has(c.id) && highlight?.has(d);
      edges.push({
        id: `${c.id}->${d}`, source: c.id, target: d, animated: !!active,
        style: { stroke: active ? '#38bdf8' : '#31426b', strokeWidth: active ? 2.5 : 1.5 },
        markerEnd: { type: MarkerType.ArrowClosed, color: active ? '#38bdf8' : '#31426b' },
      });
    }
  }
  return { nodes, edges };
}

export function ArchitecturePage() {
  const { push } = useToast();
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [input, setInput] = useState<GraphInput | null>(null);
  const [analysis, setAnalysis] = useState<ReturnType<typeof analyzeGraph> | null>(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [failedNode, setFailedNode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ id: string; name: string; created_at: string }[]>([]);

  const loadSaved = () =>
    supabase.from('architecture_analyses').select('id,name,created_at').order('created_at', { ascending: false }).limit(8)
      .then(({ data }) => setSaved(data ?? []));

  useEffect(() => { loadSaved(); }, []);

  const highlight = useMemo(() => {
    if (!input || !selectedNode) return null;
    const { direct, downstream } = blastRadius(input.components, selectedNode);
    return new Set([selectedNode, ...direct, ...downstream]);
  }, [input, selectedNode]);

  const flow = useMemo(
    () => (input ? toFlow(input, highlight, failedNode) : { nodes: [], edges: [] }),
    [input, highlight, failedNode],
  );

  const parseText = useCallback((raw: string): GraphInput | null => {
    // Format: "Component -> dependency1, dependency2" per line, optional [type] prefix
    const components = new Map<string, { id: string; label: string; type: string; deps: string[] }>();
    const typeHints: [RegExp, string][] = [[/gateway|lb|load ?balancer|edge|proxy|cdn/i, 'edge'], [/db|database|store|redis|queue|kafka|index/i, 'datastore']];
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*(?:\[?(\w+)\]?\s*[:-]\s*)?([\w .-]+?)\s*(?:->|→|:)\s*(.+)$/i);
      const simple = line.match(/^\s*([\w .-]+?)\s*->\s*(.*)$/);
      if (!m && !simple) continue;
      const label = (simple ? simple[1] : m![2]).trim();
      const id = label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      if (!components.has(id)) {
        const type = typeHints.find(([re]) => re.test(label))?.[1] ?? 'service';
        components.set(id, { id, label, type, deps: [] });
      }
      const deps = (simple ? simple[2] : m![3]).split(',').map((d) => d.trim()).filter(Boolean);
      for (const depLabel of deps) {
        const depId = depLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        if (!components.has(depId)) {
          const type = typeHints.find(([re]) => re.test(depLabel))?.[1] ?? 'service';
          components.set(depId, { id: depId, label: depLabel, type, deps: [] });
        }
        if (depId !== id && !components.get(id)!.deps.includes(depId)) components.get(id)!.deps.push(depId);
      }
    }
    return components.size > 0 ? { components: [...components.values()] } : null;
  }, []);

  const runAnalysis = async (graph: GraphInput, label: string) => {
    setBusy(true);
    try {
      const result = analyzeGraph(graph);
      setInput(graph);
      setAnalysis(result);
      setSelectedNode(null);
      setFailedNode(null);
      const { data, error } = await supabase
        .from('architecture_analyses')
        .insert({ name: label || 'Untitled architecture', description: text.slice(0, 500), components: graph.components, analysis: result as unknown as Record<string, unknown> })
        .select('id')
        .single();
      if (error) throw error;
      audit('architecture_analyzed', 'architecture_analyses', { id: data.id });
      loadSaved();
      push('success', 'Architecture analyzed and saved.');
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'Analysis failed');
    } finally {
      setBusy(false);
    }
  };

  const runFromText = () => {
    const graph = parseText(text);
    if (!graph) { push('error', 'Could not parse dependencies. Use lines like "Checkout Service -> Orders DB, Payments".'); return; }
    runAnalysis(graph, name.trim() || 'Pasted architecture');
  };

  const nodeDetails = input && selectedNode ? input.components.find((c) => c.id === selectedNode) : null;
  const blast = input && selectedNode ? blastRadius(input.components, selectedNode) : null;

  return (
    <div className="so-fade-in mx-auto max-w-7xl">
      <PageHeader
        title="Architecture Intelligence"
        subtitle="Map dependencies, find cycles and single points of failure, and evaluate the potential blast radius of a failed component."
        right={<DemoTag label="GRAPH ANALYZED LOCALLY" />}
      />

      <div className="grid gap-4 xl:grid-cols-[340px_1fr]">
        <div className="space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]"><Workflow size={15} className="text-[#8b7cf6]" /> Define architecture</div>
            <div className="space-y-3">
              <input className="so-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Architecture name" />
              <textarea
                className="so-input font-mono text-xs" rows={6} value={text} onChange={(e) => setText(e.target.value)}
                placeholder={'One dependency per line:\nAPI Gateway -> Auth Service, Catalog, Checkout\nCheckout Service -> Orders DB, Payments\n[optional] type is inferred from names'}
              />
              <div className="flex gap-2">
                <button className="so-btn-primary flex-1" onClick={runFromText} disabled={busy}>
                  {busy ? <Spinner /> : <GitBranch size={15} />} Analyze
                </button>
                <button className="so-btn-ghost" onClick={() => { setText('API Gateway -> Auth Service, Catalog Service, Checkout Service\nCheckout Service -> Orders DB, Payments Service, Inventory Service\nPayments Service -> Ledger DB, Fraud Scoring\nCatalog Service -> Catalog DB, Search Indexer\nSearch Indexer -> Catalog DB\nInventory Service -> Orders DB\nFraud Scoring -> Ledger DB\nAuth Service -> Users DB'); setName('E-commerce platform (sample)'); }}>
                  Sample
                </button>
              </div>
              <button className="so-btn-ghost w-full" onClick={() => runAnalysis(SAMPLE, 'E-commerce platform (sample)')} disabled={busy}>
                <Zap size={14} /> Analyze built-in sample graph
              </button>
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-2 text-sm font-semibold text-[#e6ecf7]">Saved architectures</div>
            {saved.length === 0 ? <p className="text-xs text-[#8fa1c0]">None saved yet.</p> : (
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                {saved.map((s) => (
                  <button key={s.id} className="w-full rounded-lg bg-[#0b1220] p-2.5 text-left hover:bg-[#16203a]"
                    onClick={async () => {
                      const { data } = await supabase.from('architecture_analyses').select('*').eq('id', s.id).single();
                      if (data?.components) {
                        setInput({ components: data.components as GraphInput['components'] });
                        setAnalysis(data.analysis as unknown as ReturnType<typeof analyzeGraph>);
                        setName(data.name);
                        setSelectedNode(null);
                      }
                    }}>
                    <div className="text-sm text-[#e6ecf7]">{s.name}</div>
                  </button>
                ))}
              </div>
            )}
          </Card>

          {analysis && (
            <Card className="p-4">
              <div className="mb-2 flex items-center justify-between">
                <div className="text-sm font-semibold text-[#e6ecf7]">Risk analysis</div>
                <button className="text-[#38bdf8] hover:underline" onClick={() => analysis && downloadJSON('architecture-analysis.json', analysis)}><Save size={14} /></button>
              </div>
              <div className="space-y-3 text-xs">
                <div>
                  <span className="so-section-title">Highest fan-in (hub components)</span>
                  <div className="mt-1 space-y-1">
                    {analysis.in_degree.slice(0, 3).map(({ id, count }) => {
                    const lbl = input?.components.find((c) => c.id === id)?.label ?? id;
                    return (
                      <div key={id} className="flex items-center justify-between rounded bg-[#0b1220] px-2 py-1">
                        <span className="text-[#c7d2e8]">{lbl}</span>
                        <span className="text-[#8fa1c0]">{count} dependent(s)</span>
                      </div>
                    );
                  })}
                  </div>
                </div>
                <div>
                  <span className="so-section-title text-[#f87171]">Circular dependencies</span>
                  {analysis.cycles.length === 0 ? <p className="mt-1 text-[#34d399]">None detected.</p> : analysis.cycles.map((c, i) => {
                    const labels = c.map((id) => input?.components.find((x) => x.id === id)?.label ?? id).join(' → ');
                    return <div key={i} className="mt-1 rounded bg-[#450a0a]/30 px-2 py-1 text-[#fecaca]">{labels}</div>;
                  })}
                </div>
                <div>
                  <span className="so-section-title text-[#fbbf24]">Single points of failure</span>
                  {analysis.single_points_of_failure.length === 0 ? <p className="mt-1 text-[#34d399]">None detected.</p> : (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {analysis.single_points_of_failure.map((id) => <Badge key={id} kind="high">{input?.components.find((c) => c.id === id)?.label ?? id}</Badge>)}
                    </div>
                  )}
                </div>
                <div>
                  <span className="so-section-title">Critical path</span>
                  <div className="mt-1 font-mono text-[#7dd3fc]">{analysis.critical_path.map((id) => input?.components.find((c) => c.id === id)?.label ?? id).join(' → ') || '—'}</div>
                </div>
                <div>
                  <span className="so-section-title">Recommendations</span>
                  <ul className="mt-1 list-inside list-disc space-y-1 text-[#8fa1c0]">{analysis.suggestions.map((s, i) => <li key={i}>{s}</li>)}</ul>
                </div>
              </div>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card className="h-[520px] overflow-hidden">
            {input ? (
              <ReactFlow
                nodes={flow.nodes}
                edges={flow.edges}
                fitView
                minZoom={0.4}
                onNodeClick={(_, node) => { setSelectedNode(node.id === selectedNode ? null : node.id); setFailedNode(null); }}
              >
                <Background color="#23304d" gap={18} />
                <Controls />
              </ReactFlow>
            ) : (
              <div className="flex h-full items-center justify-center">
                <EmptyState icon={<GitBranch size={22} />} title="No graph yet" message="Load the sample or paste your own dependency list, then run the analysis to visualize it." />
              </div>
            )}
          </Card>

          {blast && nodeDetails && (
            <Card className="so-fade-in p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#e6ecf7]">
                  <Bomb size={14} className="text-[#f87171]" /> Blast radius: {nodeDetails.label}
                </div>
                <button className="so-btn-danger so-btn-sm" onClick={() => setFailedNode(failedNode === nodeDetails.id ? null : nodeDetails.id)}>
                  {failedNode === nodeDetails.id ? 'Clear failure simulation' : 'Simulate failure'}
                </button>
              </div>
              <p className="mb-2 text-xs text-[#8fa1c0]">
                Potential impact if this component becomes unavailable — downstream estimates only, until confirmed against actual service health.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <span className="so-section-title">Directly dependent ({blast.direct.length})</span>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {blast.direct.length === 0 ? <span className="text-xs text-[#8fa1c0]">None — no component consumes this directly.</span> :
                      blast.direct.map((id) => <Badge key={id} kind="medium">{input?.components.find((c) => c.id === id)?.label ?? id}</Badge>)}
                  </div>
                </div>
                <div>
                  <span className="so-section-title">Transitively affected ({blast.downstream.length})</span>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {blast.downstream.length === 0 ? <span className="text-xs text-[#8fa1c0]">None.</span> :
                      blast.downstream.map((id) => <Badge key={id} kind="low">{input?.components.find((c) => c.id === id)?.label ?? id}</Badge>)}
                  </div>
                </div>
              </div>
              <div className="mt-3 rounded-lg bg-[#0b1220] p-3 text-xs text-[#8fa1c0]">
                <span className="text-[#c7d2e8]">Component:</span> {nodeDetails.label} ({nodeDetails.type}) · depends on {nodeDetails.deps.length} component(s): {nodeDetails.deps.map((d) => input?.components.find((c) => c.id === d)?.label ?? d).join(', ') || 'none'}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
