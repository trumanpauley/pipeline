import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { JOHN_ID, PEOPLE, PEOPLE_BY_ID, initials } from '../data/people';
import { tie, type Route } from '../data/graph';
import { pipeLabel, routePipelineIds, firstName } from './NetworkGraph';

/**
 * The enterprise network map. One fixed layout: your clusters (Pipelines) sit in recognisable places and never move, so
 * searching only adds light on top of the same map. A search sends energy outward from you, finds the target, draws every
 * trusted path, then lights the recommended one in electric blue. Selecting another path moves the light there.
 * Pure SVG + CSS, deterministic, no graph library.
 */

const W = 1000, H = 560;
type Pt = [number, number];

/** Cluster centres: [x, y, radius]. Reading left to right: you, your company, the wider networks, then Meridian. */
const CLUSTERS: Record<string, { c: Pt; r: number; n: number; hue: number }> = {
  ngtech: { c: [255, 285], r: 92, n: 17, hue: 220 },
  leadership: { c: [215, 118], r: 52, n: 5, hue: 270 },
  gtm: { c: [215, 452], r: 62, n: 9, hue: 195 },
  salesforce: { c: [455, 112], r: 74, n: 10, hue: 205 },
  hbs: { c: [470, 440], r: 78, n: 11, hue: 345 },
  fintech: { c: [640, 330], r: 80, n: 12, hue: 165 },
  revleaders: { c: [695, 100], r: 62, n: 8, hue: 300 },
  partners: { c: [640, 485], r: 46, n: 5, hue: 55 },
  meridian: { c: [885, 265], r: 76, n: 8, hue: 210 },
  finexec: { c: [860, 105], r: 48, n: 5, hue: 275 },
  buyers: { c: [880, 445], r: 52, n: 6, hue: 30 },
};
const LABELS: Record<string, string> = {
  ngtech: 'Northgate', leadership: 'Leadership', gtm: 'Revenue & GTM', salesforce: 'Salesforce alumni', hbs: 'HBS ’15', fintech: 'Boston FinTech',
  revleaders: 'Revenue leaders', partners: 'Partners', meridian: 'Meridian Financial', finexec: 'Finance executives', buyers: 'Software buyers',
};
/** Named people placed by hand so the three trusted paths read cleanly left to right. */
const FIXED: Record<string, Pt> = {
  john: [70, 285], priya: [425, 262], calloway: [880, 262], david: [455, 410], james: [405, 128], sarah: [700, 150],
};

const rnd = (s: string) => {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
  return ((x >>> 0) % 10000) / 10000;
};
const place = (key: string, cluster: string): Pt => {
  const k = CLUSTERS[cluster] ?? CLUSTERS.fintech;
  const a = rnd(key + 'a') * Math.PI * 2, d = Math.sqrt(0.15 + 0.85 * rnd(key + 'd')) * k.r;
  return [k.c[0] + Math.cos(a) * d, k.c[1] + Math.sin(a) * d * 0.82];
};
const homeCluster = (id: string): string => {
  const p = PEOPLE_BY_ID[id];
  const order = ['meridian', 'leadership', 'gtm', 'ngtech', 'salesforce', 'hbs', 'fintech', 'revleaders', 'partners', 'finexec', 'buyers'];
  if (p.org === 'Northgate Technologies') return ['leadership', 'gtm'].find((c) => p.pipelines.includes(c)) ?? 'ngtech';
  return order.find((c) => p.pipelines.includes(c)) ?? 'fintech';
};

interface BG { id: string; x: number; y: number; cluster: string; named: boolean }
/** Everyone on the map, and the faint ties between them. Computed once: the map never changes between searches. */
const MAP = (() => {
  const nodes: BG[] = [];
  Object.entries(CLUSTERS).forEach(([cl, k]) => {
    for (let i = 0; i < k.n; i++) {
      const [x, y] = place(`${cl}${i}`, cl);
      // Keep the background quiet around the people a route passes through, so their names stay readable.
      if (Object.values(FIXED).some(([fx, fy]) => Math.hypot(fx - x, fy - y) < 38)) continue;
      nodes.push({ id: `bg-${cl}-${i}`, x, y, cluster: cl, named: false });
    }
  });
  PEOPLE.filter((p) => p.id !== JOHN_ID).forEach((p) => {
    const cl = homeCluster(p.id); const [x, y] = FIXED[p.id] ?? place(p.id, cl);
    nodes.push({ id: p.id, x, y, cluster: cl, named: true });
  });
  nodes.push({ id: JOHN_ID, x: FIXED.john[0], y: FIXED.john[1], cluster: 'ngtech', named: true });
  const edges: { a: BG; b: BG; k: string }[] = [];
  nodes.forEach((a, i) => {
    // Each node reaches for its two nearest neighbours in its own cluster, plus the odd bridge between clusters.
    const near = nodes.filter((b) => b !== a && b.cluster === a.cluster).sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y)).slice(0, 2);
    near.forEach((b) => { if (a.id < b.id) edges.push({ a, b, k: `${a.id}|${b.id}` }); });
    if (rnd(a.id + 'bridge') < 0.12) {
      const far = nodes.filter((b) => b.cluster !== a.cluster).sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y))[0];
      if (far && a.id < far.id) edges.push({ a, b: far, k: `${a.id}|${far.id}` });
    }
    void i;
  });
  // Your direct ties, very faint.
  PEOPLE.filter((p) => p.id !== JOHN_ID && tie(JOHN_ID, p.id) > 0).forEach((p) => {
    const a = nodes.find((n) => n.id === JOHN_ID)!, b = nodes.find((n) => n.id === p.id)!;
    edges.push({ a, b, k: `john|${p.id}` });
  });
  return { nodes, edges, byId: Object.fromEntries(nodes.map((n) => [n.id, n])) as Record<string, BG> };
})();

const bend = (a: Pt, b: Pt, amount: number) => {
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1];
  return { cx: mx - dy * amount, cy: my + dx * amount };
};
const q = (a: Pt, b: Pt, amount: number) => { const { cx, cy } = bend(a, b, amount); return `M${a[0].toFixed(1)} ${a[1].toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${b[0].toFixed(1)} ${b[1].toFixed(1)}`; };
const qmid = (a: Pt, b: Pt, amount: number): Pt => { const { cx, cy } = bend(a, b, amount); return [0.25 * a[0] + 0.5 * cx + 0.25 * b[0], 0.25 * a[1] + 0.5 * cy + 0.25 * b[1]]; };

const HOP = 520; // ms to draw one hop of a muted path
const ROUTES_AT = 1500; // when the trusted paths start to draw
const LIGHT_AT = 2500; // when the recommended path lights up
const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const dly = (ms: number, dur?: number): CSSProperties => ({ ['--d' as string]: `${ms}ms`, ...(dur ? { ['--t' as string]: `${dur}ms` } : {}) });

export function EnterpriseGraph({
  target, routes, active, selected, onSelect, onPickRoute, onRevealed,
}: {
  target: string | null;
  routes: Route[];
  /** Index of the route that is lit. */
  active: number;
  selected: string | null;
  onSelect: (id: string) => void;
  onPickRoute: (i: number) => void;
  onRevealed?: (target: string) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [px, setPx] = useState(560);
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setPx(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const u = W / px; // viewBox units per screen pixel: keeps text and dots the same physical size on any screen

  const sig = target ? `${target}:${routes.map((r) => r.path.join('>')).join('|')}` : 'idle';
  const [lit, setLit] = useState(false);
  useEffect(() => {
    setLit(false);
    if (!target || !routes.length) return;
    const total = ROUTES_AT + Math.max(...routes.map((r) => (r.path.length - 1) * HOP)) + 150;
    const t1 = window.setTimeout(() => setLit(true), reduced() ? 0 : LIGHT_AT);
    const t2 = window.setTimeout(() => onRevealed?.(target), reduced() ? 0 : Math.max(total, LIGHT_AT + (routes[0].path.length - 1) * 560 + 100));
    return () => { window.clearTimeout(t1); window.clearTimeout(t2); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const pos = (id: string): Pt => [MAP.byId[id].x, MAP.byId[id].y];
  const me = pos(JOHN_ID);
  const onAny = useMemo(() => new Set(routes.flatMap((r) => r.path)), [routes]);
  const geo = useMemo(() => routes.map((r, ri) => {
    const side = ri === 0 ? 0.05 : ri === 1 ? -0.07 : 0.07;
    const segs = r.path.slice(1).map((id, i) => {
      const a = pos(r.path[i]), b = pos(id), amt = side * (i % 2 ? -1 : 1);
      return { from: r.path[i], to: id, d: q(a, b, amt), mid: qmid(a, b, amt) };
    });
    const rp = routePipelineIds(r.path);
    return { segs, full: segs.map((s, i) => (i === 0 ? s.d : s.d.replace(/^M[^Q]*/, ''))).join(''), pipes: rp };
  }), // eslint-disable-line react-hooks/exhaustive-deps
  [routes]);

  const tgt = target ? pos(target) : null;
  const lastRoute = routes[active];
  const fs = 11.5 * u;

  return (
    <div ref={wrap} className="graph is-ent">
      <svg viewBox={`0 0 ${W} ${H}`} className="graph-svg is-ent" role="group" preserveAspectRatio="xMidYMid meet"
        aria-label={target ? `Trusted paths from you to ${PEOPLE_BY_ID[target]?.name}` : 'Your network'}>
        <defs>
          <linearGradient id="eg-grad" gradientUnits="userSpaceOnUse" x1={me[0]} y1="0" x2={tgt?.[0] ?? W} y2="0">
            <stop offset="0" stopColor="#2f7bff" /><stop offset="0.55" stopColor="#7fb2ff" /><stop offset="1" stopColor="#ffffff" />
          </linearGradient>
          {Object.entries(CLUSTERS).map(([id, k]) => (
            <radialGradient id={`eg-c-${id}`} key={id}><stop offset="0" stopColor={`hsl(${k.hue} 70% 55%)`} stopOpacity="0.16" /><stop offset="1" stopColor={`hsl(${k.hue} 70% 55%)`} stopOpacity="0" /></radialGradient>
          ))}
        </defs>

        {/* clusters */}
        <g>{Object.entries(CLUSTERS).map(([id, k]) => (
          <g key={id} className="eg-cluster" style={dly(Object.keys(CLUSTERS).indexOf(id) * 60)}>
            <circle cx={k.c[0]} cy={k.c[1]} r={k.r * 1.35} fill={`url(#eg-c-${id})`} />
            {(px >= 480 || ['ngtech', 'hbs', 'salesforce', 'meridian'].includes(id)) && (
              <text x={k.c[0]} y={k.c[1] < 200 ? k.c[1] - k.r * 1.08 : k.c[1] + k.r * 1.12 + 10 * u} textAnchor="middle" className="eg-clabel" fontSize={(px < 480 ? 8 : 9.5) * u}>{LABELS[id]}</text>
            )}
          </g>
        ))}</g>

        {/* the quiet web of relationships */}
        <g>{MAP.edges.map((e) => (
          <line key={e.k} x1={e.a.x} y1={e.a.y} x2={e.b.x} y2={e.b.y} className="eg-edge" style={dly(200 + 500 * rnd(e.k))} />
        ))}</g>

        {/* energy travelling outward from you */}
        {target && !reduced() && (
          <g key={`ring-${sig}`} className="eg-rings" transform={`translate(${me[0]} ${me[1]})`}>
            {[0, 260, 520].map((d) => <circle key={d} r="10" className="eg-ring" style={dly(d, 1300)} />)}
          </g>
        )}

        {/* trusted paths: every one drawn muted and clickable, the active one lit */}
        <g key={`routes-${sig}`}>
          {routes.map((_r, ri) => (
            <g key={ri} className={`eg-route ${ri === active ? 'is-active' : ''}`}>
              {geo[ri].segs.map((s, i) => (
                <g key={i}>
                  <path d={s.d} pathLength={1} className="eg-alt" style={dly(ROUTES_AT + i * HOP + ri * 90, HOP)} />
                  <path d={s.d} pathLength={1} className="eg-hit" strokeWidth={22 * u} onClick={() => lit && onPickRoute(ri)} />
                </g>
              ))}
            </g>
          ))}
          {routes.map((_r, ri) => (
            <g key={`lit-${ri}`} className={`eg-lit ${lit && ri === active ? 'is-on' : ''}`} aria-hidden>
              {geo[ri].segs.map((s, i) => (
                <g key={i}>
                  <path d={s.d} pathLength={1} className="eg-glow" style={{ transitionDelay: lit && ri === active ? `${i * 380}ms` : '0ms' }} />
                  <path d={s.d} pathLength={1} className="eg-main" style={{ transitionDelay: lit && ri === active ? `${i * 380}ms` : '0ms' }} />
                </g>
              ))}
            </g>
          ))}
          {lit && geo[active] && !reduced() && (
            <circle key={`pulse-${active}`} r={3.6 * u} className="eg-pulse">
              <animateMotion dur="2.6s" repeatCount="indefinite" path={geo[active].full} />
            </circle>
          )}
          {lit && px >= 480 && geo[active]?.segs.map((s, i) => geo[active].pipes[i] && (
            <g key={`pill-${active}-${i}`} className="eg-pill" transform={`translate(${s.mid[0].toFixed(1)} ${s.mid[1].toFixed(1)})`}>
              <rect x={-(pipeLabel(geo[active].pipes[i]!).length * 3.0 + 9) * u} y={-9 * u} width={(pipeLabel(geo[active].pipes[i]!).length * 6 + 18) * u} height={18 * u} rx={9 * u} />
              <text dy="0.35em" textAnchor="middle" fontSize={9.5 * u}>{pipeLabel(geo[active].pipes[i]!)}</text>
            </g>
          ))}
        </g>

        {/* people */}
        <g>{MAP.nodes.map((n) => {
          const p = PEOPLE_BY_ID[n.id];
          const on = onAny.has(n.id);
          const isYou = n.id === JOHN_ID, isTarget = n.id === target;
          const via = on && !isYou && !isTarget;
          const isSel = selected === n.id;
          const r = isYou ? 14 * u : isTarget ? 15 * u : via ? 11.5 * u : p ? 5 * u : 3.4 * u;
          const idx = routes.findIndex((rt) => rt.path.includes(n.id));
          const inActive = !!lastRoute?.path.includes(n.id);
          const delay = isTarget ? 1150 : via ? ROUTES_AT + (Math.max(1, routes[idx]?.path.indexOf(n.id) ?? 1)) * HOP - 120 + idx * 40 : 0;
          const dist = Math.hypot(n.x - me[0], n.y - me[1]);
          const label = isYou ? 'You' : p ? firstName(p.name) : '';
          const flash = target && !on ? 150 + dist * 1.1 : null;
          return (
            <g key={n.id} transform={`translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`}
              className={`eg-node ${p ? 'is-named' : 'is-bg'} ${on ? 'is-on' : ''} ${isSel ? 'is-sel' : ''} ${inActive ? 'is-active' : ''}`}
              {...(p ? { role: 'button', tabIndex: 0, 'aria-label': `${p.name}, ${p.title}, ${p.org}`,
                onClick: () => onSelect(n.id), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(n.id); } } } : {})}>
              <g className={on && (isTarget || via) ? 'eg-pop' : ''} style={dly(delay)}>
                {p && <circle r={Math.max(r + 8 * u, 13 * u)} fill="transparent" />}
                {isTarget && <circle r={r + 9 * u} className="eg-halo" style={dly(delay)} />}
                {isSel && <circle r={r + 4.5 * u} className="eg-sel" />}
                <circle r={r} className={`eg-dot ${flash ? 'is-flash' : ''}`}
                  style={{ fill: p ? `hsl(${p.hue} 52% ${on ? 42 : 36}%)` : `hsl(${CLUSTERS[n.cluster].hue} 35% 48%)`, ['--f' as string]: `${flash ?? 0}ms` }} />
                {p && r >= 11 * u && <text className="eg-init" dy="0.35em" textAnchor="middle" fontSize={r * 0.78}>{initials(p.name)}</text>}
                {on && label && <text className={`eg-label ${inActive ? 'is-lit' : ''}`} y={r + 14 * u} textAnchor="middle" fontSize={fs}>{label}</text>}
              </g>
            </g>
          );
        })}</g>
      </svg>
    </div>
  );
}
