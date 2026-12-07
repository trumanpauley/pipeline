import { Check } from 'lucide-react';
import { useBackend } from '../lib/backend';
import { Link } from '../lib/router';
import { LocalBackendNotice, Logo } from '../components/ui';
import { RouteIllustration } from '../components/Illustration';

/** Public home placeholder. The marketing site moves here at launch (COMMERCIAL_ARCHITECTURE §2). */
export function HomePage() {
  const { session, backend } = useBackend();
  return (
    <div className="pub">
      {backend.kind === 'local' && <LocalBackendNotice variant="strip" />}
      <header className="pub-top">
        <Link to="/" label="Pipeline home"><Logo /></Link>
        <nav aria-label="Account">
          {session
            ? <Link to="/app" className="btn btn-primary btn-dense">Open Pipeline</Link>
            : <>
              <Link to="/login" className="btn btn-ghost btn-dense">Log in</Link>
              <Link to="/signup" className="btn btn-primary btn-dense">Get started</Link>
            </>}
        </nav>
      </header>
      <main className="pub-hero">
        <div className="pub-copy">
          <h1 className="t-display">Warm introductions through the networks you already belong to.</h1>
          <p className="lede">Search for a person, company or role. Pipeline shows the routes to them through people you know and communities you share, and lets you pick the one that feels right.</p>
          <div className="pub-actions">
            <Link to={session ? '/app' : '/signup'} className="btn btn-accent">{session ? 'Open Pipeline' : 'Get started'}</Link>
            {!session && <Link to="/login" className="btn btn-secondary">I have an account</Link>}
          </div>
          <ul className="pub-list">
            <li><Check size={16} aria-hidden="true" /><span>Several routes, Maps-style. You choose who to ask.</span></li>
            <li><Check size={16} aria-hidden="true" /><span>How comfortable you feel asking someone stays private to you.</span></li>
            <li><Check size={16} aria-hidden="true" /><span>Helping earns karma. If an intro doesn’t happen, you get yours back.</span></li>
          </ul>
        </div>
        <div className="pub-art" aria-hidden="true">
          <RouteIllustration />
        </div>
      </main>
      <footer className="pub-foot">Pipeline · for universities, companies and individuals</footer>
    </div>
  );
}
