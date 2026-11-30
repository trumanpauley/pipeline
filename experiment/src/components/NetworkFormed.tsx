import { useEffect } from 'react';

/** Motion is reduced: show the finished picture briefly instead of animating it. */
const reducedMotion = () =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

// A small connected network: a hub and the people around it. [x, y] in a 240 x 150 box.
const NODES: [number, number][] = [
  [120, 75], // hub (you)
  [58, 40], [188, 36], [40, 104], [196, 108], [118, 20], [122, 132], [84, 84],
];
const EDGES: [number, number][] = [[0, 7], [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [1, 5], [5, 2], [3, 6], [6, 4], [1, 7], [3, 7]];

/**
 * About two seconds, right after someone finishes their questions: a network forms, then
 * "You just strengthened your Pipeline." and the +10 that is waiting for their group.
 *
 * The +10 is shown as ready to add, never as earned: the database credits it once both invitations
 * have been shared. Pure CSS/SVG, no libraries. With reduced motion the finished frame is shown
 * without movement. Tap anywhere to skip. It writes nothing and awards nothing.
 */
export function NetworkFormed({ community, reward, onDone }: { community: string | null; reward: number; onDone: () => void }) {
  const reduce = reducedMotion();
  useEffect(() => {
    const t = window.setTimeout(onDone, reduce ? 1700 : 2500);
    return () => window.clearTimeout(t);
  }, [onDone, reduce]);

  return (
    <main className="formed" role="status" aria-live="polite" onClick={onDone} data-testid="network-formed">
      <svg className="formed-net" viewBox="0 0 240 150" aria-hidden="true">
        {EDGES.map(([a, b], i) => (
          <line
            key={`e${i}`} className="formed-edge" pathLength={1}
            x1={NODES[a][0]} y1={NODES[a][1]} x2={NODES[b][0]} y2={NODES[b][1]}
            style={{ animationDelay: `${0.25 + i * 0.07}s` }}
          />
        ))}
        {NODES.map(([x, y], i) => (
          <circle
            key={`n${i}`} className={`formed-node ${i === 0 ? 'is-hub' : ''}`} cx={x} cy={y} r={i === 0 ? 5.5 : 3.4}
            style={{ animationDelay: `${0.08 + i * 0.08}s` }}
          />
        ))}
      </svg>
      <h1 className="formed-title">You just strengthened your Pipeline.</h1>
      <p className="formed-karma"><b>+{reward}</b> Karma</p>
      <p className="formed-sub">Ready to add to {community ?? 'your Pipeline'}</p>
    </main>
  );
}
