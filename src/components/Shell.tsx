import { useState, type ReactNode } from 'react';
import {
  Activity, AlertOctagon, Archive, Bell, Brain, ChevronLeft, ChevronRight, ClipboardList,
  Code2, Cpu, FileText, GitBranch, LayoutDashboard, ListChecks, Menu, Search, Settings,
  Shield, Sparkles, Target, TestTube2, Users, X,
} from 'lucide-react';
import { GlobalSearch } from './GlobalSearch';

export interface NavItem {
  id: string;
  label: string;
  icon: ReactNode;
  group: string;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={17} />, group: 'Command' },
  { id: 'assistant', label: 'AI Engineering Assistant', icon: <Sparkles size={17} />, group: 'Command' },
  { id: 'incidents', label: 'Incident Intelligence', icon: <AlertOctagon size={17} />, group: 'Investigate' },
  { id: 'requirements', label: 'Requirements Intelligence', icon: <ClipboardList size={17} />, group: 'Investigate' },
  { id: 'architecture', label: 'Architecture Intelligence', icon: <GitBranch size={17} />, group: 'Investigate' },
  { id: 'debt', label: 'Code Quality & Debt', icon: <Code2 size={17} />, group: 'Build' },
  { id: 'testing', label: 'Testing Intelligence', icon: <TestTube2 size={17} />, group: 'Build' },
  { id: 'security', label: 'Security Center', icon: <Shield size={17} />, group: 'Build' },
  { id: 'performance', label: 'Performance Center', icon: <Cpu size={17} />, group: 'Build' },
  { id: 'knowledge', label: 'Team Knowledge', icon: <Users size={17} />, group: 'Learn' },
  { id: 'insights', label: 'Predictive Insights', icon: <Target size={17} />, group: 'Learn' },
  { id: 'memory', label: 'Hindsight Memory', icon: <Brain size={17} />, group: 'Learn' },
  { id: 'reports', label: 'Reports & Analytics', icon: <FileText size={17} />, group: 'Govern' },
  { id: 'settings', label: 'Integrations & Settings', icon: <Settings size={17} />, group: 'Govern' },
];

const TITLES: Record<string, string> = {
  overview: 'Overview',
  assistant: 'AI Engineering Assistant',
  incidents: 'Incident Intelligence',
  requirements: 'Requirements Intelligence',
  architecture: 'Architecture Intelligence',
  debt: 'Code Quality & Debt',
  testing: 'Testing Intelligence',
  security: 'Security Center',
  performance: 'Performance Center',
  knowledge: 'Team Knowledge',
  insights: 'Predictive Insights',
  memory: 'Hindsight Memory',
  reports: 'Reports & Analytics',
  settings: 'Integrations & Settings',
};

export function Shell({ view, setView, children }: { view: string; setView: (v: string) => void; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const groups = [...new Set(NAV_ITEMS.map((n) => n.group))];

  const nav = (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {groups.map((g) => (
        <div key={g}>
          {!collapsed && <div className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-widest text-[#5b6b8c]">{g}</div>}
          <div className="space-y-0.5">
            {NAV_ITEMS.filter((n) => n.group === g).map((n) => (
              <button
                key={n.id}
                onClick={() => { setView(n.id); setMobileOpen(false); }}
                title={collapsed ? n.label : undefined}
                className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-sm transition-colors ${
                  view === n.id
                    ? 'bg-[#0ea5e9]/15 font-medium text-[#7dd3fc]'
                    : 'text-[#8fa1c0] hover:bg-[#16203a] hover:text-[#e6ecf7]'
                }`}
              >
                <span className="shrink-0">{n.icon}</span>
                {!collapsed && <span className="truncate">{n.label}</span>}
              </button>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );

  const sidebar = (
    <div className="flex h-full flex-col border-r border-[#23304d] bg-[#0d1526]">
      <div className={`flex h-14 items-center gap-2.5 border-b border-[#23304d] px-4 ${collapsed ? 'justify-center' : ''}`}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#0ea5e9] to-[#8b7cf6]">
          <Activity size={17} className="text-white" />
        </span>
        {!collapsed && (
          <div className="leading-tight">
            <div className="text-sm font-semibold text-[#e6ecf7]">SentinelOps <span className="text-[#38bdf8]">AI</span></div>
            <div className="text-[10px] text-[#5b6b8c]">Engineering Intelligence</div>
          </div>
        )}
      </div>
      {nav}
      <div className="border-t border-[#23304d] p-3">
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[#8fa1c0] hover:bg-[#16203a] hover:text-[#e6ecf7]"
        >
          {collapsed ? <ChevronRight size={15} /> : <><ChevronLeft size={15} /> Collapse sidebar</>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-[#0b1220]">
      <div className={`hidden lg:block ${collapsed ? 'w-16' : 'w-60'} shrink-0 transition-all duration-200`}>
        {sidebar}
      </div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <div className="so-fade-in absolute left-0 top-0 h-full w-64">{sidebar}</div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-[#23304d] bg-[#0d1526]/80 px-4 backdrop-blur">
          <button className="text-[#8fa1c0] hover:text-white lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <Menu size={20} />
          </button>
          <GlobalSearch onNavigate={setView} />
          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <button
                className="rounded-lg p-2 text-[#8fa1c0] hover:bg-[#16203a] hover:text-white"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label="Notifications"
              >
                <Bell size={17} />
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#f87171]" />
              </button>
              {notifOpen && (
                <div className="so-card so-fade-in absolute right-0 top-11 z-40 w-80 p-3 shadow-2xl">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[#8fa1c0]">Workspace alerts</span>
                    <button onClick={() => setNotifOpen(false)} className="text-[#5b6b8c] hover:text-white"><X size={14} /></button>
                  </div>
                  <div className="space-y-2 text-sm">
                    <div className="rounded-lg bg-[#450a0a]/30 p-2.5 text-[#fecaca]">
                      <AlertOctagon size={13} className="mr-1.5 inline" />
                      Checkout 500 spike recurrence is unassigned — open Incident Intelligence.
                    </div>
                    <div className="rounded-lg bg-[#0c2a47]/40 p-2.5 text-[#bae6fd]">
                      <Shield size={13} className="mr-1.5 inline" />
                      2 security findings remain open (1 critical).
                    </div>
                    <div className="rounded-lg bg-[#052e16]/30 p-2.5 text-[#bbf7d0]">
                      <ListChecks size={13} className="mr-1.5 inline" />
                      Pool-exhaustion memory record is verified — reusable for the active incident.
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-[#23304d] px-2.5 py-1.5">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0ea5e9]/20 text-[10px] font-semibold text-[#7dd3fc]">SO</span>
              <div className="hidden leading-tight sm:block">
                <div className="text-xs font-medium text-[#e6ecf7]">Platform Team</div>
                <div className="text-[10px] text-[#5b6b8c]">Demo workspace</div>
              </div>
            </div>
          </div>
        </header>
        <div className="flex items-center gap-1.5 border-b border-[#23304d] px-4 py-1.5 text-xs text-[#5b6b8c]">
          <Archive size={12} className="inline" />
          <span>SentinelOps</span>
          <span>/</span>
          <span className="text-[#8fa1c0]">{TITLES[view] ?? view}</span>
          <span className="ml-auto">Workspace data persists in the connected database</span>
        </div>
        <main className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
