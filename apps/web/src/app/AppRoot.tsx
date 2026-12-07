import { useCallback, useEffect, useState } from 'react';
import { useApi, useBackend, useQuery } from '../lib/backend';
import { match, navigate } from '../lib/router';
import { Spinner } from '../components/ui';
import { AppDataProvider, type AppData } from './AppContext';
import { Shell } from './Shell';
import { SearchPage } from './pages/SearchPage';
import { PersonPage } from './pages/PersonPage';
import { CommunityPage, CommunitiesIndex } from './pages/CommunityPage';
import { IntrosPage } from './pages/IntrosPage';
import { YouPage } from './pages/YouPage';
import { OnboardingPage } from './pages/OnboardingPage';

/** The authenticated SPA under /app (lazy-loaded). Gates on session and onboarding, then routes. */
export default function AppRoot({ path }: { path: string }) {
  const { session } = useBackend();
  const api = useApi();
  const me = useQuery(session ? () => api.profileMe() : null, [session?.userId]);
  const hasProfile = !!me.data;
  const communities = useQuery(hasProfile ? () => api.communityListMine() : null, [hasProfile, session?.userId]);
  const relationships = useQuery(hasProfile ? () => api.relationshipList() : null, [hasProfile, session?.userId]);
  const inbox = useQuery(hasProfile ? () => api.introInbox() : null, [hasProfile, session?.userId]);
  const [query, setQuery] = useState('');
  const [toastMsg, setToast] = useState<string | null>(null);
  const toast = useCallback((m: string) => setToast(m), []);
  useEffect(() => { if (!toastMsg) return; const t = window.setTimeout(() => setToast(null), 3200); return () => window.clearTimeout(t); }, [toastMsg]);

  const onboarding = path === '/app/onboarding';
  const needsProfile = me.error?.code === 'not_found';
  useEffect(() => {
    if (session === null) navigate('/login', { replace: true });
  }, [session]);
  useEffect(() => {
    if (onboarding) return;
    if (needsProfile || (me.data && !me.data.onboarding_complete)) navigate('/app/onboarding', { replace: true });
  }, [needsProfile, me.data, onboarding]);

  if (session === undefined || session === null) return <div className="center-fill"><Spinner /></div>;
  if (onboarding) return <OnboardingPage me={me.data ?? null} />;
  if (!me.data || !communities.data || !relationships.data || !inbox.data) {
    if (me.error && !needsProfile) return <div className="center-fill"><p className="muted">Pipeline couldn’t load your profile. Refresh to try again.</p></div>;
    return <div className="center-fill"><Spinner /></div>;
  }

  const data: AppData = { me: me.data, communities: communities.data, relationships: relationships.data, inbox: inbox.data, query, setQuery, toast };

  let page;
  let p: Record<string, string> | null;
  if (path === '/app') page = <SearchPage />;
  else if ((p = match('/app/p/:handle', path))) page = <PersonPage key={p.handle} handle={p.handle} />;
  else if (path === '/app/c') page = <CommunitiesIndex />;
  else if ((p = match('/app/c/:slug', path))) page = <CommunityPage key={p.slug} slug={p.slug} />;
  else if (path === '/app/intros') page = <IntrosPage />;
  else if (path === '/app/you') page = <YouPage />;
  else page = <div className="center-fill"><p className="muted">That page doesn’t exist.</p></div>;

  return (
    <AppDataProvider value={data}>
      <Shell path={path}>{page}</Shell>
      {toastMsg && <div className="toast" role="status" aria-live="polite">{toastMsg}</div>}
    </AppDataProvider>
  );
}
