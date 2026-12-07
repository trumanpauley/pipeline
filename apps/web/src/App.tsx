import { lazy, Suspense, useEffect, useState } from 'react';
import { loadBackend, type Backend, type BackendProblem } from './api/backend';
import { BackendProvider } from './lib/backend';
import { usePath } from './lib/router';
import { HomePage } from './pages/HomePage';
import { AuthPage } from './pages/AuthPage';
import { Logo, Spinner } from './components/ui';

// The signed-in app is its own chunk: public pages never download it.
const AppRoot = lazy(() => import('./app/AppRoot'));

export function App() {
  const [backend, setBackend] = useState<Backend | BackendProblem | null>(null);
  useEffect(() => { loadBackend().then(setBackend); }, []);
  const path = usePath();

  if (!backend) return (
    <div className="center-fill" style={{ flexDirection: 'column' }}>
      <Spinner />
      {import.meta.env.VITE_BACKEND === 'sql-preview' && <p className="boot-note" role="status">Starting the synthetic preview database in your browser…</p>}
    </div>
  );
  if ('problem' in backend) return <ConfigProblem problem={backend.problem} />;

  let page;
  if (path === '/login' || path === '/signup') page = <AuthPage mode={path === '/signup' ? 'signup' : 'login'} />;
  else if (path === '/app' || path.startsWith('/app/')) page = <Suspense fallback={<div className="center-fill"><Spinner /></div>}><AppRoot path={path} /></Suspense>;
  else page = <HomePage />;

  return <BackendProvider backend={backend}>{page}</BackendProvider>;
}

function ConfigProblem({ problem }: { problem: string }) {
  return (
    <main className="center-fill">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center', maxWidth: 440 }}>
        <Logo />
        <h1 className="t-title">Pipeline isn’t connected yet</h1>
        <p className="muted">{problem}</p>
        <p className="small faint">For local development, run npm run dev (the synthetic SQL preview).</p>
      </div>
    </main>
  );
}
