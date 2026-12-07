import { Check } from 'lucide-react';
import { useBackend } from '../lib/backend';
import { Link } from '../lib/router';
import { LocalBackendNotice, Logo } from '../components/ui';
import { NetworkMap, type MapRoute } from '../components/NetworkMap';

/** Illustration only: fictional names, no data. */
const YOU = { id: 'you', display_name: 'You' };
const TARGET = { id: 't', display_name: 'Mira C.' };
const ART_ROUTES: MapRoute[] = [
  { id: 'a', people: [{ id: 'p', display_name: 'Priya' }, { id: 'l', display_name: 'Lena' }], hops: [{ from: 'you', to: 'p', reasons: ['Both in Northgate'] }, { from: 'p', to: 'l', reasons: [] }, { from: 'l', to: 't', reasons: ['Both in Fintech Operators'] }] },
  { id: 'b', people: [{ id: 'k', display_name: 'Aiko' }], hops: [{ from: 'you', to: 'k', reasons: [] }, { from: 'k', to: 't', reasons: [] }] },
  { id: 'c', people: [{ id: 'z', display_name: 'Zara' }, { id: 's', display_name: 'Sofia' }], hops: [{ from: 'you', to: 'z', reasons: [] }, { from: 'z', to: 's', reasons: [] }, { from: 's', to: 't', reasons: [] }] },
];
const BG = [{ id: 'b1', display_name: 'A' }, { id: 'b2', display_name: 'B' }, { id: 'b3', display_name: 'C' }, { id: 'b4', display_name: 'D' }];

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
          <NetworkMap you={YOU} target={TARGET} routes={ART_ROUTES} background={BG} label="Illustration of three routes to one person" />
        </div>
      </main>
      <footer className="pub-foot">Pipeline · for universities, companies and individuals</footer>
    </div>
  );
}
