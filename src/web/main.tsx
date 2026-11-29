import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/newsreader/400.css';
import '@fontsource/newsreader/500.css';
import '@fontsource/sora/500.css';
import '@fontsource/sora/600.css';
import './styles/app.css';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ApiError, errorText } from './api';
import { PlannedPage } from './apps/Planned';
import { APPS } from './apps/registry';
import { useMe } from './hooks';
import { applyLook, applyRememberedLook } from './lib/themes';
import { Login } from './pages/Login';
import { Overview } from './pages/Overview';
import { Settings } from './pages/Settings';
import { Shell } from './shell/Shell';

applyRememberedLook();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    },
  },
});

function App() {
  const me = useMe();
  const location = useLocation();

  useEffect(() => {
    if (me.data) applyLook(me.data.settings);
  }, [me.data?.settings.theme, me.data?.settings.accent]);

  if (me.isLoading) return null;
  if (me.error) {
    return (
      <main className="auth">
        <div className="panel">
          <p className="error">Can't reach the server. {errorText(me.error)}</p>
          <button type="button" className="btn" onClick={() => me.refetch()}>
            Retry
          </button>
        </div>
      </main>
    );
  }
  if (!me.data) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<Navigate to={`/login${location.search}`} replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Overview />} />
        {APPS.flatMap((app) =>
          app.planned
            ? [<Route key={app.id} path={app.path} element={<PlannedPage app={app} />} />]
            : (app.routes ?? []).map((r) => <Route key={r.path} path={r.path} element={<r.Component />} />),
        )}
        <Route path="/settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
