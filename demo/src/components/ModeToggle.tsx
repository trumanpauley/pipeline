import { MODE, switchMode, type DemoMode } from '../lib/mode';

const OPTIONS: { id: DemoMode; label: string }[] = [
  { id: 'university', label: 'University Demo' },
  { id: 'enterprise', label: 'Enterprise Demo' },
];

/** Presenter control at the very top of the demo: switch between the University and Enterprise stories. */
export function ModeToggle() {
  return (
    <nav className="mode-bar" aria-label="Demo mode">
      <div className="mode-seg" role="radiogroup" aria-label="Choose a demo">
        {OPTIONS.map((o) => (
          <button key={o.id} role="radio" aria-checked={MODE === o.id} className={MODE === o.id ? 'is-on' : ''}
            onClick={() => switchMode(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
    </nav>
  );
}
