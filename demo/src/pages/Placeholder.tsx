import { NetworkBackground } from '../components/NetworkBackground';
import { PROTOTYPES } from '../components/Shell';
import { Link } from '../lib/router';

/** Holds the route for a prototype whose design brief has not been written yet. */
export function Placeholder({ slug }: { slug: string }) {
  const p = PROTOTYPES.find((x) => x.slug === slug)!;
  return (
    <div className="select">
      <NetworkBackground dim={0.7} />
      <main className="select-inner placeholder">
        <p className="eyebrow mono">{p.n}</p>
        <h1 className="display small">{p.name}</h1>
        <p className="muted lede">{p.line}</p>
        <p className="fine">This prototype is not built yet.</p>
        <Link to="/pipeline-first" className="btn btn-primary inline">Open Pipeline-First</Link>
      </main>
    </div>
  );
}
