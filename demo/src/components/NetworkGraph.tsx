import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { JOHN_ID, PEOPLE_BY_ID } from '../data/people';
import { ENTERPRISE } from '../lib/mode';
import { ENT_SHORT } from '../data/enterprise';
import { PIPELINES_BY_ID } from '../data/pipelines';
import { directConnections, neighborsOf, routesTo, sharedPipelines, tie, type Route } from '../data/graph';

/**
 * The animated route graph. Searching lights up a path from "You" through the people who can
 * introduce you, labelled with the Pipelines that make each link possible. Everything else in
 * your network stays faintly visible behind it. Pure SVG + CSS: no graph library.
 */

export const SHORT_PIPELINE: Record<string, string> = {
  baseball: 'Harvard Baseball', dunster: 'Dunster House', college: 'Harvard College', chess: 'Chess Club',
  es139: 'ES 139', intern: 'Summer Internship', goldman: 'Goldman Sachs', google: 'Google', spacex: 'SpaceX',
  redbird: 'RedBird', jpm: 'JPMorgan', hfin: 'Harvard Finance', hventure: 'Harvard Venture',
};
export const pipeLabel = (id: string) => (ENTERPRISE ? ENT_SHORT[id] : undefined) ?? SHORT_PIPELINE[id] ?? PIPELINES_BY_ID[id]?.name ?? id;
export const firstName = (name: string) => name.replace(/^(Dr\.|Prof\.)\s+/, '').split(' ')[0];

/** The Pipeline that makes each hop possible, preferring a specific one over "Harvard College". */
export function routePipelineIds(path: string[]): (string | undefined)[] {
  const used = new Set<string>();
  return path.slice(1).map((id, i) => {
    const list = sharedPipelines(path[i], id);
    const pick = [...list].sort((x, y) => Number(x === 'college') - Number(y === 'college')).find((x) => !used.has(x)) ?? list[0];
    if (pick) used.add(pick);
    return pick;
  });
}

type Role = 'you' | 'target' | 'via' | 'bg';
interface GNode { id: string; x: number; y: number; r: number; role: Role; delay: number }
interface GEdge { key: string; a: string; b: string; kind: 'main' | 'alt' | 'bg'; d: string; delay: number; dur: number }
interface GPill { key: string; text: string; x: number; y: number; delay: number }
interface Graph { portrait: boolean; nodes: GNode[]; edges: GEdge[]; pills: GPill[]; mainPath: string; mainEnd: number; revealAt: number; empty?: boolean }

const rnd = (s: string) => {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
  return ((x >>> 0) % 10000) / 10000;
};

const MAIN_START = 1000;
const HOP = 850;
const HOP_DUR = 750;

function curve(ax: number, ay: number, bx: number, by: number, bend: number) {
  const mx = (ax + bx) / 2, my = (ay + by) / 2, dx = bx - ax, dy = by - ay;
  const cx = mx - dy * bend, cy = my + dx * bend;
  return { d: `M${ax.toFixed(1)} ${ay.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`, mid: { x: 0.25 * ax + 0.5 * cx + 0.25 * bx, y: 0.25 * ay + 0.5 * cy + 0.25 * by }, cx, cy };
}

function makePositioner(w: number, h: number) {
  const portrait = w < 520 || w < h * 1.1;
  const padX = portrait ? 46 : 70, padY = portrait ? 60 : 52;
  return {
    portrait,
    at: (u: number, v: number) => portrait
      ? { x: w / 2 + v * (w / 2 - padX), y: h - padY - u * (h - 2 * padY) }
      : { x: padX + u * (w - 2 * padX), y: h / 2 + v * (h / 2 - padY) },
  };
}

function layoutRoute(target: string, w: number, h: number, routes: Route[]): Graph {
  const mobile = w < 520;
  const { at, portrait } = makePositioner(w, h);
  const nodes = new Map<string, GNode>();
  const edges: GEdge[] = [];
  const pills: GPill[] = [];
  const you = at(0, 0);
  nodes.set(JOHN_ID, { id: JOHN_ID, ...you, r: 17, role: 'you', delay: 0 });
  if (!routes.length) return { portrait, nodes: [...nodes.values()], edges, pills, mainPath: '', mainEnd: 0, revealAt: 0, empty: true };

  const best = routes[0];
  const n = best.path.length;
  best.path.forEach((id, i) => {
    if (i === 0) return;
    const u = i / (n - 1);
    const v = n === 4 ? (i === 1 ? -0.3 : i === 2 ? 0.3 : 0) : 0;
    const p = at(u, i === n - 1 ? 0 : v);
    nodes.set(id, { id, ...p, r: i === n - 1 ? 19 : 15, role: i === n - 1 ? 'target' : 'via', delay: MAIN_START + (i - 1) * HOP + HOP_DUR - 250 });
  });

  const used = new Set<string>();
  const addEdge = (a: string, b: string, kind: GEdge['kind'], delay: number, dur: number, labelId: string | undefined, bend: number) => {
    const key = [a, b].sort().join('|');
    if (used.has(key)) return null;
    used.add(key);
    const A = nodes.get(a)!, B = nodes.get(b)!;
    const c = curve(A.x, A.y, B.x, B.y, bend);
    edges.push({ key, a, b, kind, d: c.d, delay, dur });
    if (labelId) pills.push({ key, text: pipeLabel(labelId), x: c.mid.x, y: c.mid.y, delay: delay + dur - 150 });
    return c;
  };

  const segs: string[] = [];
  const hopPipes = routePipelineIds(best.path);
  best.path.slice(1).forEach((id, i) => {
    const c = addEdge(best.path[i], id, 'main', MAIN_START + i * HOP, HOP_DUR, hopPipes[i], n === 2 ? 0.08 : 0.09 * (i % 2 ? -1 : 1));
    if (c) segs.push(i === 0 ? c.d : c.d.replace(/^M[^Q]*/, ''));
  });
  const mainEnd = MAIN_START + (n - 1) * HOP;

  // Other people who could make the introduction, shown dimmer.
  let side = -1, altDelay = mainEnd + 150;
  for (const r of routes.slice(1)) {
    if (r.path.length !== 3 || nodes.has(r.path[1])) continue;
    if (nodes.size >= 4) break;
    const via = r.path[1];
    const p = at(0.5, side * 0.66);
    side = -side;
    nodes.set(via, { id: via, ...p, r: 12, role: 'via', delay: altDelay });
    addEdge(JOHN_ID, via, 'alt', altDelay, 600, undefined, 0.1);
    addEdge(via, target, 'alt', altDelay + 250, 600, undefined, -0.1);
    altDelay += 450;
  }

  // The rest of your network, faintly in the background.
  const placed = () => [...nodes.values()];
  const cap = mobile ? 6 : 11;
  const direct = directConnections().filter((id) => !nodes.has(id)).slice(0, cap);
  const around = neighborsOf(target).filter((id) => !nodes.has(id) && !direct.includes(id) && id !== JOHN_ID).slice(0, mobile ? 2 : 3);
  const minD = mobile ? 44 : 56;
  [...direct, ...around].forEach((id) => {
    let spot = at(0.5, 0.9), ok = false;
    for (let k = 0; k < 40 && !ok; k++) {
      const u = 0.03 + 0.94 * rnd(`${id}u${k}`);
      const v = -0.95 + 1.9 * rnd(`${id}v${k}`);
      if (u > 0.1 && u < 0.9 && Math.abs(v) < 0.3) continue;
      const p = at(u, v);
      if (placed().every((o) => Math.hypot(o.x - p.x, o.y - p.y) > minD)) { spot = p; ok = true; }
    }
    nodes.set(id, { id, ...spot, r: mobile ? 7.5 : 9, role: 'bg', delay: 150 + 700 * rnd(id) });
  });

  const all = placed();
  let bgEdges = 0;
  for (let i = 0; i < all.length && bgEdges < 28; i++) {
    for (let j = i + 1; j < all.length && bgEdges < 28; j++) {
      const A = all[i], B = all[j];
      if (A.role !== 'bg' && B.role !== 'bg') continue;
      if (tie(A.id, B.id) === 0) continue;
      if (addEdge(A.id, B.id, 'bg', 350 + 600 * rnd(A.id + B.id), 700, undefined, 0.12 * (rnd(A.id + B.id) > 0.5 ? 1 : -1))) bgEdges++;
    }
  }

  return { portrait, nodes: all, edges, pills, mainPath: segs.join(''), mainEnd, revealAt: mainEnd + 250 };
}

function layoutIdle(w: number, h: number): Graph {
  const mobile = w < 520;
  const padX = 44, padY = 40;
  const nodes: GNode[] = [{ id: JOHN_ID, x: w / 2, y: h / 2, r: 18, role: 'you', delay: 0 }];
  const ids = directConnections().slice(0, mobile ? 12 : 18);
  const rx = w / 2 - padX, ry = h / 2 - padY;
  ids.forEach((id, i) => {
    const ang = (i / ids.length) * Math.PI * 2 + rnd(id) * 0.35 - Math.PI / 2;
    const k = i % 2 ? 0.98 : 0.62;
    nodes.push({ id, x: w / 2 + Math.cos(ang) * rx * k, y: h / 2 + Math.sin(ang) * ry * k, r: mobile ? 8 : 10, role: 'bg', delay: 200 + i * 70 });
  });
  const edges: GEdge[] = [];
  nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => {
    if (a.role !== 'you' && b.role !== 'you' && tie(a.id, b.id) === 0) return;
    if (tie(a.id, b.id) === 0) return;
    const c = curve(a.x, a.y, b.x, b.y, 0.1 * (rnd(a.id + b.id) > 0.5 ? 1 : -1));
    edges.push({ key: `${a.id}|${b.id}`, a: a.id, b: b.id, kind: 'bg', d: c.d, delay: 300 + 40 * edges.length, dur: 800 });
  }));
  return { portrait: false, nodes, edges, pills: [], mainPath: '', mainEnd: 0, revealAt: 0 };
}

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const dly = (ms: number, dur?: number): CSSProperties => ({ ['--d' as string]: `${ms}ms`, ...(dur ? { ['--t' as string]: `${dur}ms` } : {}) });

export function NetworkGraph({
  target, routes: given, selected, onSelect, onRevealed,
}: {
  target: string | null;
  /** The routes to draw, best first. Defaults to the plain network routes. */
  routes?: Route[];
  selected: string | null;
  onSelect: (id: string) => void;
  onRevealed?: (target: string) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width), h = Math.round(e.contentRect.height);
      setSize((s) => (Math.abs(s.w - w) < 2 && Math.abs(s.h - h) < 2 ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const routes = useMemo(() => (target ? given ?? routesTo(target) : []), [target, given]);
  // A new best route (for example after a comfort update) replays the reveal.
  const sig = `${target ?? 'idle'}:${routes.slice(0, 3).map((r) => r.path.join('>')).join('|')}`;
  const g = useMemo(
    () => (size.w > 40 && size.h > 40 ? (target ? layoutRoute(target, size.w, size.h, routes) : layoutIdle(size.w, size.h)) : null),
    [target, routes, size.w, size.h],
  );

  const revealAt = g?.revealAt ?? 0;
  const ready = !!g;
  useEffect(() => {
    if (!ready || !target || !revealAt || !onRevealed) return;
    const t = window.setTimeout(() => onRevealed(target), reduced() ? 0 : revealAt);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, ready, revealAt]);

  return (
    <div ref={wrap} className="graph">
      {g && (
        <svg key={sig} width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} className="graph-svg"
          role="group" aria-label={target ? `Route from you to ${PEOPLE_BY_ID[target]?.name}` : 'Your network'}>
          <g>{g.edges.filter((e) => e.kind === 'bg').map((e) => (
            <path key={e.key} d={e.d} pathLength={1} className="g-edge g-bg" style={dly(e.delay, e.dur)} />
          ))}</g>
          <g>{g.edges.filter((e) => e.kind === 'alt').map((e) => (
            <path key={e.key} d={e.d} pathLength={1} className="g-edge g-alt" style={dly(e.delay, e.dur)} />
          ))}</g>
          <g>{g.edges.filter((e) => e.kind === 'main').map((e) => (
            <g key={e.key}>
              <path d={e.d} pathLength={1} className="g-edge g-glow" style={dly(e.delay, e.dur)} />
              <path d={e.d} pathLength={1} className="g-edge g-main" style={dly(e.delay, e.dur)} />
            </g>
          ))}</g>
          {g.mainPath && !reduced() && (
            <circle r="3.4" className="g-pulse" opacity="0">
              <set attributeName="opacity" to="1" begin={`${(g.mainEnd + 100) / 1000}s`} fill="freeze" />
              <animateMotion dur="2.8s" begin={`${(g.mainEnd + 100) / 1000}s`} repeatCount="indefinite" path={g.mainPath} />
            </circle>
          )}

          {[...g.nodes].sort((a, b) => (a.role === 'bg' ? -1 : 0) - (b.role === 'bg' ? -1 : 0)).map((n) => {
            const p = PEOPLE_BY_ID[n.id];
            const isSel = selected === n.id;
            const label = n.id === JOHN_ID ? 'You' : firstName(p.name);
            const showLabel = n.role !== 'bg' || isSel;
            return (
              <g key={n.id} className={`g-node g-${n.role} ${isSel ? 'is-sel' : ''}`} transform={`translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`}
                role="button" tabIndex={0} aria-label={`${p.name}, ${p.title}${p.org ? `, ${p.org}` : ''}`}
                onClick={() => onSelect(n.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(n.id); } }}>
                <g className="g-pop" style={dly(n.delay)}>
                  <circle r={Math.max(22, n.r + 8)} fill="transparent" />
                  {n.role === 'target' && <circle r={n.r + 9} className="g-halo" />}
                  {isSel && <circle r={n.r + 5} className="g-ring" />}
                  <circle r={n.r} className="g-dot" style={{ fill: `hsl(${p.hue} 52% ${n.role === 'bg' ? 34 : 40}%)` }} />
                  {n.r >= 14 && <text className="g-init" dy="0.35em" textAnchor="middle" fontSize={n.r * 0.78}>{n.id === JOHN_ID ? 'JH' : p.name.replace(/^(Dr\.|Prof\.)\s+/, '').split(' ').map((s) => s[0]).slice(0, 2).join('')}</text>}
                  {showLabel && (g.portrait
                    ? (n.x > size.w * 0.62
                      ? <text className="g-label" x={-(n.r + 8)} dy="0.35em" textAnchor="end">{label}</text>
                      : <text className="g-label" x={n.r + 8} dy="0.35em" textAnchor="start">{label}</text>)
                    : <text className="g-label" y={n.r + 15} textAnchor="middle">{label}</text>)}
                </g>
              </g>
            );
          })}

          <g className="g-pills">{g.pills.map((pl) => {
            const wd = pl.text.length * 5.7 + 18;
            return (
              <g key={pl.key} transform={`translate(${pl.x.toFixed(1)} ${pl.y.toFixed(1)})`} className="g-pill" style={dly(pl.delay)}>
                <rect x={-wd / 2} y={-10} width={wd} height={20} rx={10} />
                <text dy="0.35em" textAnchor="middle">{pl.text}</text>
              </g>
            );
          })}</g>
        </svg>
      )}
      {g?.empty && <p className="graph-empty fine">No route found in this fictional network.</p>}
    </div>
  );
}
