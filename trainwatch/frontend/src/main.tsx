import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './store';
import './index.css';

const Auth       = React.lazy(() => import('./pages/Auth'));
const SearchPage = React.lazy(() => import('./pages/Search'));
const Alerts     = React.lazy(() => import('./pages/Alerts'));
const Layout     = React.lazy(() => import('./components/Layout'));

function App() {
  const { user, loading, init } = useAuth();
  useEffect(() => { init(); }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-rail-900 flex items-center justify-center">
        <div className="text-center">
          <div className="text-4xl mb-4">🚆</div>
          <div className="text-rail-300 animate-pulse text-sm">Loading TrainWatch…</div>
        </div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <React.Suspense fallback={<div className="min-h-screen bg-rail-900" />}>
        <Routes>
          {!user ? (
            <>
              <Route path="/auth" element={<Auth />} />
              <Route path="*"     element={<Navigate to="/auth" replace />} />
            </>
          ) : (
            <Route element={<Layout />}>
              <Route index          element={<Navigate to="/alerts" replace />} />
              <Route path="/alerts" element={<Alerts />} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="*"       element={<Navigate to="/alerts" replace />} />
            </Route>
          )}
        </Routes>
      </React.Suspense>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
