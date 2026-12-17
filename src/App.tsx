import { useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { Shell } from '@/components/Shell';
import { ToastProvider } from '@/components/ui';
import { OverviewPage } from '@/pages/Overview';
import { AssistantPage } from '@/pages/Assistant';
import { IncidentsPage } from '@/pages/Incidents';
import { RequirementsPage } from '@/pages/Requirements';
import { ArchitecturePage } from '@/pages/Architecture';
import { CodeQualityPage } from '@/pages/CodeQuality';
import { TestingPage } from '@/pages/Testing';
import { SecurityPage } from '@/pages/Security';
import { PerformancePage } from '@/pages/Performance';
import { KnowledgePage } from '@/pages/Knowledge';
import { InsightsPage } from '@/pages/Insights';
import { MemoryPage } from '@/pages/Memory';
import { ReportsPage } from '@/pages/Reports';
import { SettingsPage } from '@/pages/Settings';

const VALID_VIEWS = new Set([
  'overview', 'assistant', 'incidents', 'requirements', 'architecture', 'debt', 'testing',
  'security', 'performance', 'knowledge', 'insights', 'memory', 'reports', 'settings',
]);

function Routed() {
  const navigate = useNavigate();
  const initial = window.location.pathname.replace(/^\//, '') || 'overview';
  const [view, setViewState] = useState(VALID_VIEWS.has(initial) ? initial : 'overview');

  const setView = (v: string) => {
    setViewState(v);
    window.history.pushState(null, '', `/${v}`);
  };

  useEffect(() => {
    const onPop = () => {
      const v = window.location.pathname.replace(/^\//, '') || 'overview';
      setViewState(VALID_VIEWS.has(v) ? v : 'overview');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => { navigate; }, [navigate]);

  const pages: Record<string, React.ReactNode> = {
    overview: <OverviewPage />,
    assistant: <AssistantPage />,
    incidents: <IncidentsPage />,
    requirements: <RequirementsPage />,
    architecture: <ArchitecturePage />,
    debt: <CodeQualityPage />,
    testing: <TestingPage />,
    security: <SecurityPage />,
    performance: <PerformancePage />,
    knowledge: <KnowledgePage />,
    insights: <InsightsPage />,
    memory: <MemoryPage />,
    reports: <ReportsPage />,
    settings: <SettingsPage />,
  };

  return (
    <Shell view={view} setView={setView}>
      {pages[view] ?? pages.overview}
    </Shell>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/*" element={<Routed />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}
