import { NetworkBackground } from '../components/NetworkBackground';
import { PROTOTYPES } from '../components/Shell';
import { SimBadge } from '../components/bits';
import { Link } from '../lib/router';

export function Select() {
  return (
    <div className="select">
      <NetworkBackground />
      <main className="select-inner">
        <header className="select-head fade-up">
          <img src="/logo.svg" alt="Pipeline" className="select-logo" />
          <p className="eyebrow">Future product demo</p>
          <h1 className="display">Four ways Pipeline could work.</h1>
          <p className="muted lede">
            Each is a working prototype built on the same fictional network. Pick one and explore.
          </p>
        </header>
        <nav className="select-list" aria-label="Prototypes">
          {PROTOTYPES.map((p, i) => (
            <Link key={p.slug} to={`/${p.slug}`} className="select-row fade-up" >
              <span className="select-n mono" style={{ animationDelay: `${i * 60}ms` }}>{p.n}</span>
              <span className="select-text">
                <span className="select-name">{p.name}</span>
                <span className="select-line">{p.line}</span>
              </span>
              <span className="select-arrow" aria-hidden="true">→</span>
            </Link>
          ))}
        </nav>
        <footer className="select-foot">
          <SimBadge />
          <span className="fine">Every person, message, and number shown is fictional.</span>
        </footer>
      </main>
    </div>
  );
}
