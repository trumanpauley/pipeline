import { useEffect, useRef, type ReactNode } from 'react';
import { Bell, Compass, Inbox, Search, UserRound, Users } from 'lucide-react';
import { useBackend } from '../lib/backend';
import { Link, navigate } from '../lib/router';
import { fmt } from '../lib/hooks';
import { Avatar, Icon, LocalBackendNotice, Logo } from '../components/ui';
import { actionable, useAppData } from './AppContext';
import { COMMUNITY_HUES } from './hues';

/**
 * DESIGN §6. Desktop (≥1024): header, a 240px left rail (nav + communities), and the page's own
 * map + right panel. Tablet and mobile: a bottom tab bar (Search, Communities, Intros, You).
 */
export function Shell({ path, children }: { path: string; children: ReactNode }) {
  const { backend } = useBackend();
  const { me, communities, inbox, unread } = useAppData();
  const pending = actionable(inbox);
  const local = backend.kind === 'local';
  const isSearch = path === '/app' || path.startsWith('/app/p/');
  const tabs = [
    { to: '/app', label: 'Search', icon: <Search size={22} strokeWidth={1.75} aria-hidden="true" />, on: isSearch },
    { to: '/app/c', label: 'Communities', icon: <Users size={22} strokeWidth={1.75} aria-hidden="true" />, on: path.startsWith('/app/c') },
    { to: '/app/intros', label: 'Intros', icon: <Inbox size={22} strokeWidth={1.75} aria-hidden="true" />, on: path.startsWith('/app/intros'), badge: pending },
    { to: '/app/you', label: 'You', icon: <UserRound size={22} strokeWidth={1.75} aria-hidden="true" />, on: ['/app/you', '/app/privacy'].includes(path) || path.startsWith('/app/org/') },
  ];

  return (
    <div className={`shell ${local ? '' : 'no-strip'}`}>
      <a className="skip-link" href="#main">Skip to content</a>
      {local ? <LocalBackendNotice variant="strip" /> : <span />}
      <header className="app-header">
        <Link to="/app" className="brand" label="Pipeline, search">
          <span className="only-sm"><Logo mark /></span>
          <span className="only-md"><Logo /></span>
        </Link>
        <div className="grow"><div className="header-search"><SearchField /></div></div>
        <div className="right">
          <Link to="/app/notifications" className="bell-btn" current={path === '/app/notifications'}
            label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
            <Bell size={20} strokeWidth={1.75} aria-hidden="true" />
            {unread > 0 && <span className="badge bell-badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
          </Link>
          <Link to="/app/you" className="balance-chip" label={`Your karma balance: ${fmt(me.karma_balance)}. Only you can see this.`}>
            <Icon name="zap" size={14} /><span aria-hidden="true">{fmt(me.karma_balance)}</span>
          </Link>
          <Link to="/app/you" className="me-btn only-lg" label="You: profile, privacy and karma"><Avatar person={me} size={32} tone="you" /></Link>
        </div>
      </header>

      <nav className="rail" aria-label="Main">
        <div className="rail-nav">
          {tabs.filter((t) => t.to !== '/app/c').map((t) => (
            <Link key={t.to} to={t.to} className="rail-link" current={t.on}>
              {t.to === '/app' ? <Search size={17} aria-hidden="true" /> : t.to === '/app/intros' ? <Inbox size={17} aria-hidden="true" /> : <UserRound size={17} aria-hidden="true" />}
              <span>{t.label}</span>
              {!!t.badge && <span className="badge" aria-label={`${t.badge} waiting for you`}>{t.badge}</span>}
            </Link>
          ))}
        </div>
        <div className="rail-section">
          <div className="rail-head"><h2 className="micro">Communities</h2></div>
          {communities.map((c) => (
            <Link key={c.id} to={`/app/c/${c.slug}`} className="rail-comm" current={path === `/app/c/${c.slug}`}>
              <span className="hue" style={{ ['--hue' as string]: COMMUNITY_HUES[c.slug] ?? 228 }} aria-hidden="true" />
              <span className="name">{c.name}</span>
              {c.my_status === 'pending' && <span className="small faint">Requested</span>}
            </Link>
          ))}
          <Link to="/app/c" className="rail-comm" current={path === '/app/c'}>
            <Compass size={15} aria-hidden="true" /><span className="name">Browse communities</span>
          </Link>
        </div>
      </nav>

      <main className="app-main" id="main">{children}</main>

      <nav className="tabbar" aria-label="Main">
        {tabs.map((t) => (
          <Link key={t.to} to={t.to} className="tab" current={t.on}>
            {t.icon}<span>{t.label}</span>
            {!!t.badge && <span className="badge" aria-hidden="true">{t.badge}</span>}
            {!!t.badge && <span className="sr-only">, {t.badge} waiting for you</span>}
          </Link>
        ))}
      </nav>
    </div>
  );
}

/** The one search field. "/" focuses it on desktop; ↓ moves into results; Enter opens the first. */
export function SearchField({ autoFocus }: { autoFocus?: boolean }) {
  const { query, setQuery } = useAppData();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (!ref.current || ref.current.getClientRects().length === 0) return;
      e.preventDefault();
      ref.current.focus();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  return (
    <div className="search" role="search">
      <Icon name="search" size={18} />
      <label className="sr-only" htmlFor={autoFocus ? 'search-m' : 'search-d'}>Search people, companies, roles</label>
      <input ref={ref} id={autoFocus ? 'search-m' : 'search-d'} type="search" autoComplete="off" spellCheck={false} enterKeyHint="search"
        placeholder="Search people, companies, roles" value={query}
        aria-controls="search-results"
        onChange={(e) => { setQuery(e.target.value); if (window.location.pathname !== '/app') navigate('/app', { keepScroll: true }); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { const first = document.querySelector<HTMLElement>('#search-results a, .search-results-list a'); if (first && first.getClientRects().length) { e.preventDefault(); first.focus(); } }
          if (e.key === 'Enter') { const first = [...document.querySelectorAll<HTMLAnchorElement>('[data-result]')].find((a) => a.getClientRects().length); if (first) { e.preventDefault(); first.click(); } }
          if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); }
        }} />
      {!query && <kbd aria-hidden="true">/</kbd>}
      {query && <button type="button" className="icon-btn clear" aria-label="Clear search" onClick={() => { setQuery(''); ref.current?.focus(); }}><Icon name="x" size={16} /></button>}
    </div>
  );
}
