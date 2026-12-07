import { useCallback, useEffect, useState } from 'react';
import { useApi, useBackend, useQuery } from '../lib/backend';
import { match, navigate } from '../lib/router';
import { Spinner } from '../components/ui';
import { AppDataProvider, type AppData } from './AppContext';
import { Shell } from './Shell';
import { loginWithReturn, useSessionGuard } from './errors';
import { SearchPage } from './pages/SearchPage';
import { PersonPage } from './pages/PersonPage';
import { CommunityPage, CommunitiesIndex } from './pages/CommunityPage';
import { IntrosPage } from './pages/IntrosPage';
import { YouPage } from './pages/YouPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { OrgAdminPage } from './pages/OrgAdminPage';

/** The authenticated SPA under /app (lazy-loaded). Gates on session and onboarding, then routes. */
export default function AppRoot({ path }: { path: string }) {
  const { session } = useBackend();
  const api = useApi();
  const me = useQuery(session ? () => api.profileMe() : null, [session?.userId]);
  const hasProfile = !!me.data;
  const communities = useQuery(hasProfile ? () => api.communityListMine() : null, [hasProfile, session?.userId]);
  const relationships = useQuery(hasProfile ? () => api.relationshipList() : null, [hasProfile, session?.userId]);
  const inbox = useQuery(hasProfile ? () => api.introInbox() : null, [hasProfile, session?.userId]);
  const unread = useQuery(hasProfile ? () => api.notificationsUnreadCount() : null, [hasProfile, session?.userId]);
  const [query, setQuery] = useState('');
  const [toastMsg, setToast] = useState<{ text: string; n: number } | null>(null);
  const toast = useCallback((m: string) => setToast((t) => ({ text: m, n: (t?.n ?? 0) + 1 })), []);
  useEffect(() => { if (!toastMsg) return; const t = window.setTimeout(() => setToast(null), 3600); return () => window.clearTimeout(t); }, [toastMsg]);
  // An expired session on any of the shell's own queries goes back to /login and returns here afterwards.
  useSessionGuard(me.error, communities.error, relationships.error, inbox.error, unread.error);

  const onboarding = path === '/app/onboarding';
  const needsProfile = me.error?.code === 'not_found';
  useEffect(() => {
    if (session === null) loginWithReturn(window.location.pathname);
  }, [session]);
  useEffect(() => {
    if (onboarding) return;
    if (needsProfile || (me.data && !me.data.onboarding_complete)) navigate('/app/onboarding', { replace: true });
  }, [needsProfile, me.data, onboarding]);

  if (session === undefined || session === null) return <div className="center-fill"><Spinner /></div>;
  if (onboarding) return <OnboardingPage me={me.data ?? null} />;
  if (!me.data || !communities.data || !relationships.data || !inbox.data) {
    if (me.error && !needsProfile && me.error.code !== 'not_authenticated') {
      return (
        <div className="center-fill"><div className="empty"><p>Pipeline couldn’t load your profile.</p><div><button type="button" className="btn btn-secondary" onClick={me.reload}>Try again</button></div></div></div>
      );
    }
    return <div className="center-fill"><Spinner /></div>;
  }

  const data: AppData = { me: me.data, communities: communities.data, relationships: relationships.data, inbox: inbox.data, unread: unread.data?.unread ?? 0, query, setQuery, toast };

  let page;
  let p: Record<string, string> | null;
  if (path === '/app') page = <SearchPage />;
  else if ((p = match('/app/p/:handle', path))) page = <PersonPage key={p.handle} handle={p.handle} />;
  else if (path === '/app/c') page = <CommunitiesIndex />;
  else if ((p = match('/app/c/:slug', path))) page = <CommunityPage key={p.slug} slug={p.slug} />;
  else if (path === '/app/intros') page = <IntrosPage />;
  else if ((p = match('/app/intros/:id', path))) page = <IntrosPage openId={p.id} />;
  else if (path === '/app/you') page = <YouPage />;
  else if (path === '/app/privacy') page = <PrivacyPage />;
  else if (path === '/app/notifications') page = <NotificationsPage />;
  else if ((p = match('/app/org/:slug', path))) page = <OrgAdminPage key={p.slug} slug={p.slug} />;
  else page = <div className="center-fill"><div className="empty"><p>That page doesn’t exist.</p><div><button type="button" className="link" onClick={() => navigate('/app')}>Back to search</button></div></div></div>;

  return (
    <AppDataProvider value={data}>
      <Shell path={path}>{page}</Shell>
      {/* Always mounted so screen readers hear every toast (DESIGN §9). */}
      <div className="toast-region" role="status" aria-live="polite">
        {toastMsg && <div key={toastMsg.n} className="toast">{toastMsg.text}</div>}
      </div>
    </AppDataProvider>
  );
}
