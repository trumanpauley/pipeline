import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import type { RouteHop } from '../api/types';
import { firstName, initials, prefersReducedMotion } from '../lib/hooks';
import { hopPlaces } from '../app/routeText';

/**
 * The network map canvas (DESIGN §7). Pure SVG, adapted from demo/NetworkGraph:
 * - ego view (no target): you and the people you have classified, nothing more;
 * - route view: a deterministic left-to-right layout (top-to-bottom in portrait) of the recommended route
 *   and its alternates. The selected route is the only glowing element (2px bolt blue); alternates are
 *   1.5px periwinkle at 50%, rising to full on hover. Edge pills name the shared community, route edges only, once per run of hops through the same place.
 * Comfort and strength are never drawn. Every node is focusable, and the panel carries the text equivalent.
 *
 * Discovery motion (DESIGN §8, "Route discovery"): while routes load, You and the target are shown with a
 * dashed probe between them. When routes arrive, every route draws outward from You one hop at a time
 * (HOP_MS per hop), each intermediary appearing as the line reaches them, and a bolt-blue head travels the
 * selected route. It plays once per target per session (StrictMode- and re-render-safe) and never under
 * prefers-reduced-motion, where routes appear fully drawn.
 */

export interface MapPerson { id: string; display_name: string }
export interface MapRoute { id: string; people: MapPerson[]; hops: RouteHop[] }

type Role = 'you' | 'target' | 'via' | 'bg';
interface N { id: string; name: string; full?: string; x: number; y: number; r: number; role: Role; delay: number }
interface E { key: string; d: string; routes: string[]; kind: 'route' | 'bg'; delay: number; mid: { x: number; y: number }; pill: string | null }

export const HOP_MS = 400;
const BASE_MS = 120;
/** When each target's routes were first drawn this session. Module scope, so remounts and re-renders never replay it. */
const drawnAt = new Map<string, number>();
const totalMs = (hops: number) => BASE_MS + hops * HOP_MS + 350;
const LANES = [0, -0.6, 0.6, -0.92, 0.92];

function curve(ax: number, ay: number, bx: number, by: number, bend: number) {
  const mx = (ax + bx) / 2, my = (ay + by) / 2, dx = bx - ax, dy = by - ay;
  const cx = mx - dy * bend, cy = my + dx * bend;
  return { d: `M${ax.toFixed(1)} ${ay.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`, mid: { x: 0.25 * ax + 0.5 * cx + 0.25 * bx, y: 0.25 * ay + 0.5 * cy + 0.25 * by } };
}
const hash01 = (s: string) => { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return ((x >>> 0) % 10000) / 10000; };

function layout(w: number, h: number, you: MapPerson, target: MapPerson | null, routes: MapRoute[], bg: MapPerson[]) {
  const portrait = w < 560 ? h > w * 0.9 : h > w * 1.35;
  const padA = portrait ? 56 : Math.min(110, w * 0.1);
  const padB = portrait ? Math.min(70, w * 0.16) : Math.min(90, h * 0.16);
  const at = (u: number, v: number) => portrait
    ? { x: w / 2 + v * (w / 2 - padB), y: padA + u * (h - 2 * padA) }
    : { x: padA + u * (w - 2 * padA), y: h / 2 + v * (h / 2 - padB) };
  const nodes = new Map<string, N>();
  const edges: E[] = [];
  const small = Math.min(w, h) < 420;

  if (!target) {
    // Ego view: you in the middle, your people around you.
    nodes.set(you.id, { id: you.id, name: 'You', x: w / 2, y: h / 2, r: 20, role: 'you', delay: 0 });
    const list = bg.slice(0, small ? 10 : 16);
    const rx = w / 2 - (small ? 46 : 90), ry = h / 2 - (small ? 50 : 70);
    list.forEach((p, i) => {
      const ang = (i / list.length) * Math.PI * 2 - Math.PI / 2 + hash01(p.id) * 0.3;
      const k = i % 2 ? 0.95 : 0.68;
      nodes.set(p.id, { id: p.id, name: firstName(p.display_name), full: p.display_name, x: w / 2 + Math.cos(ang) * rx * k, y: h / 2 + Math.sin(ang) * ry * k, r: small ? 15 : 17, role: 'via', delay: 120 + i * 50 });
      const c = curve(w / 2, h / 2, nodes.get(p.id)!.x, nodes.get(p.id)!.y, 0.06 * (i % 2 ? 1 : -1));
      edges.push({ key: `${you.id}|${p.id}`, d: c.d, routes: [], kind: 'bg', delay: 80 + i * 50, mid: c.mid, pill: null });
    });
    return { portrait, nodes: [...nodes.values()], edges };
  }

  nodes.set(you.id, { id: you.id, name: 'You', ...at(0, 0), r: 18, role: 'you', delay: 0 });
  const shown = routes.slice(0, small ? 3 : 4);
  shown.forEach((r, ri) => {
    const k = r.people.length;
    r.people.forEach((p, i) => {
      if (nodes.has(p.id)) return;
      const lane = LANES[ri] ?? 0;
      const u = (i + 1) / (k + 1);
      const wobble = k > 1 && ri === 0 ? (i % 2 ? 0.16 : -0.16) : 0;
      nodes.set(p.id, { id: p.id, name: firstName(p.display_name), full: p.display_name, ...at(u, lane + wobble), r: 16, role: 'via', delay: BASE_MS + (i + 1) * HOP_MS - 90 });
    });
  });
  // The destination is known before any route is: it is on the map from the start, like a pin.
  nodes.set(target.id, { id: target.id, name: firstName(target.display_name), full: target.display_name, ...at(1, 0), r: 20, role: 'target', delay: 0 });

  const byKey = new Map<string, E>();
  shown.forEach((r, ri) => {
    const seq = [you.id, ...r.people.map((p) => p.id), target.id];
    const places = hopPlaces(r.hops);
    seq.slice(1).forEach((b, i) => {
      const a = seq[i];
      const key = `${a}>${b}`;
      const existing = byKey.get(key);
      if (existing) { existing.routes.push(r.id); return; }
      const A = nodes.get(a)!, B = nodes.get(b)!;
      // A direct route (no intermediaries) arcs clear of the lane-0 route unless it is itself the recommended one.
      const bend = r.people.length === 0 && ri > 0 ? 0.3 : (ri === 0 ? 0.05 : 0.09) * (i % 2 ? -1 : 1);
      const c = curve(A.x, A.y, B.x, B.y, bend);
      const e: E = { key, d: c.d, routes: [r.id], kind: 'route', delay: BASE_MS + i * HOP_MS, mid: c.mid, pill: i > 0 && places[i] === places[i - 1] ? null : places[i] ?? null };
      byKey.set(key, e);
      edges.push(e);
    });
  });

  // Your other people, faint, clustered near you. Never more than a handful; the route is the point.
  const others = bg.filter((p) => !nodes.has(p.id)).slice(0, small ? 0 : 8);
  const you0 = nodes.get(you.id)!;
  others.forEach((p, i) => {
    let spot = at(0.12, 0.9);
    for (let t = 0; t < 30; t++) {
      const u = 0.02 + 0.24 * hash01(`${p.id}u${t}`);
      const v = -0.98 + 1.96 * hash01(`${p.id}v${t}`);
      const s = at(u, v);
      if ([...nodes.values()].every((o) => Math.hypot(o.x - s.x, o.y - s.y) > (small ? 40 : 54))) { spot = s; break; }
    }
    nodes.set(p.id, { id: p.id, name: firstName(p.display_name), ...spot, r: small ? 7 : 8, role: 'bg', delay: 80 + i * 60 });
    const c = curve(you0.x, you0.y, spot.x, spot.y, 0.08);
    edges.unshift({ key: `${you.id}|${p.id}`, d: c.d, routes: [], kind: 'bg', delay: 60 + i * 60, mid: c.mid, pill: null });
  });
  return { portrait, nodes: [...nodes.values()], edges };
}

const dly = (ms: number): CSSProperties => ({ ['--d' as string]: `${ms}ms` });

export function NetworkMap({ you, target = null, routes = [], selectedRouteId = null, hoverRouteId = null, background, onSelectRoute, onSelectPerson, label, decorative = false, searching = false }: {
  you: MapPerson;
  target?: MapPerson | null;
  routes?: MapRoute[];
  selectedRouteId?: string | null;
  hoverRouteId?: string | null;
  background: MapPerson[];
  onSelectRoute?: (id: string) => void;
  onSelectPerson?: (id: string) => void;
  label: string;
  /** Illustration only: hidden from assistive tech and not focusable. */
  decorative?: boolean;
  /** Routes are being calculated: show the probe between You and the target. */
  searching?: boolean;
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

  // The routes draw hop by hop once per target per session; after that, changes appear without replaying.
  const drawKey = decorative ? null : target ? (routes.length ? `t:${target.id}` : null) : `ego:${background.length > 0}`;
  const longest = Math.max(1, ...routes.slice(0, 4).map((r) => r.people.length + 1));
  const [, rerender] = useState(0);
  const t0 = Date.now();
  let started: number | null = null;
  if (drawKey && !prefersReducedMotion()) {
    if (!drawnAt.has(drawKey)) drawnAt.set(drawKey, t0); // idempotent, so a StrictMode double render is harmless
    started = drawnAt.get(drawKey)!;
  }
  const span = target ? totalMs(longest) : 1400;
  const animating = decorative || (started !== null && t0 - started < span);
  useEffect(() => {
    if (!animating || decorative || started === null) return;
    const t = window.setTimeout(() => rerender((n) => n + 1), Math.max(0, started + span - Date.now()) + 20);
    return () => window.clearTimeout(t);
  }, [animating, decorative, started, span]);
  const settled = !animating;

  const g = useMemo(() => (size.w > 60 && size.h > 60 ? layout(size.w, size.h, you, target, routes, background) : null), [size.w, size.h, you, target, routes, background]);
  const selected = selectedRouteId ?? routes[0]?.id ?? null;
  const routeOf = (id: string) => routes.find((r) => r.people.some((p) => p.id === id));

  const activate = (n: N) => {
    if (n.role === 'via' && target) { const r = (selected && routes.find((x) => x.id === selected && x.people.some((p) => p.id === n.id))) || routeOf(n.id); if (r) onSelectRoute?.(r.id); return; }
    if (n.role !== 'you') onSelectPerson?.(n.id);
  };
  const onKey = (n: N) => (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(n); } };
  const inSelected = (id: string) => id === you.id || id === target?.id || !!routes.find((r) => r.id === selected)?.people.some((p) => p.id === id);

  return (
    <div ref={wrap} className="map">
      <div className="map-grid" aria-hidden="true" />
      {g && (
        <svg key={target?.id ?? 'ego'} width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} className={`map-svg ${settled ? 'is-settled' : 'is-drawing'}`} style={{ ['--hop' as string]: `${HOP_MS}ms` }} role={decorative ? undefined : 'group'} aria-label={decorative ? undefined : label} aria-hidden={decorative || undefined}>
          <g>{g.edges.filter((e) => e.kind === 'bg').map((e) => <path key={e.key} d={e.d} pathLength={1} className="m-edge m-bgedge" style={dly(e.delay)} />)}</g>
          {searching && target && !routes.length && (() => {
            const a = g.nodes.find((n) => n.id === you.id), b = g.nodes.find((n) => n.id === target.id);
            if (!a || !b) return null;
            return (
              <g className="m-probe" aria-hidden="true">
                <path d={`M${a.x.toFixed(1)} ${a.y.toFixed(1)} L${b.x.toFixed(1)} ${b.y.toFixed(1)}`} />
                <circle cx={a.x} cy={a.y} r={a.r} className="m-sonar" />
                <circle cx={a.x} cy={a.y} r={a.r} className="m-sonar m-sonar-2" />
              </g>
            );
          })()}
          <g>{g.edges.filter((e) => e.kind === 'route' && !(selected && e.routes.includes(selected))).map((e) => (
            <path key={e.key} d={e.d} pathLength={1} className={`m-edge m-alt ${hoverRouteId && e.routes.includes(hoverRouteId) ? 'is-hover' : ''}`} style={dly(e.delay)}
              onClick={() => onSelectRoute?.(e.routes[0])} />
          ))}</g>
          <g>{g.edges.filter((e) => selected && e.routes.includes(selected)).map((e) => (
            <g key={`${e.key}-sel`}>
              <path d={e.d} pathLength={1} className="m-edge m-glow" style={dly(e.delay)} />
              <path d={e.d} pathLength={1} className="m-edge m-main" style={dly(e.delay)} />
              {!settled && !decorative && (
                <circle r={3.5} className="m-head" opacity={0}>
                  <animateMotion dur={`${HOP_MS}ms`} begin={`${e.delay}ms`} fill="freeze" path={e.d} />
                  <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.1;0.8;1" dur={`${HOP_MS}ms`} begin={`${e.delay}ms`} fill="freeze" />
                </circle>
              )}
            </g>
          ))}</g>
          {[...g.nodes].sort((a, b) => Number(a.role !== 'bg') - Number(b.role !== 'bg') || Number(inSelected(a.id)) - Number(inSelected(b.id))).map((n) => {
            const dim = target && n.role === 'via' && !inSelected(n.id);
            const showLabel = n.role !== 'bg';
            const name = n.role === 'you' ? 'You' : n.name;
            // Labels face away from the centre column so side lanes never collide with it (portrait), or away from the target (landscape).
            const side = !target ? (n.x >= size.w / 2 ? 1 : -1) : g.portrait ? (n.x < size.w * 0.4 || n.x > size.w * 0.6 ? -1 : 1) : n.x > size.w * 0.6 ? -1 : 1;
            const lx = g.portrait || !target ? side * (n.r + 9) : 0;
            return (
              <g key={n.id} className={`m-node m-${n.role} ${dim ? 'is-dim' : ''}`} transform={`translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`}
                role={decorative ? undefined : 'button'} tabIndex={decorative || n.role === 'bg' ? -1 : 0} aria-label={n.role === 'you' ? 'You' : `${n.full ?? n.name}${n.role === 'target' ? ', the person you want to meet' : ''}`}
                onClick={() => activate(n)} onKeyDown={onKey(n)}>
                <g className="m-pop" style={dly(n.delay)}>
                  <circle r={Math.max(22, n.r + 6)} className="m-hit" />
                  {n.role === 'target' && <circle r={n.r + 7} className="m-halo" />}
                  <circle r={n.r} className="m-dot" />
                  {n.r >= 14 && <text className="m-init" dy="0.35em" textAnchor="middle" fontSize={Math.round(n.r * 0.72)}>{n.role === 'you' ? 'You' : initials(n.full ?? n.name)}</text>}
                  {showLabel && n.role !== 'you' && (g.portrait || !target
                    ? <text className="m-label" x={lx} dy="0.35em" textAnchor={lx < 0 ? 'end' : 'start'}>{name}</text>
                    : <text className="m-label" y={n.r + 17} textAnchor="middle">{name}</text>)}
                </g>
              </g>
            );
          })}
          <g className="m-pills" aria-hidden="true">{g.edges.filter((e) => e.pill && selected && e.routes.includes(selected)).map((e) => {
            const wd = e.pill!.length * 6.1 + 20;
            // Skip a pill that would cover a node; the route card already names the community.
            const covers = g.nodes.some((n) => n.role !== 'bg' && Math.abs(n.x - e.mid.x) < wd / 2 + n.r + 2 && Math.abs(n.y - e.mid.y) < 11 + n.r + 2);
            if (covers) return null;
            return (
              <g key={`${e.key}-pill`} transform={`translate(${e.mid.x.toFixed(1)} ${e.mid.y.toFixed(1)})`} className="m-pill" style={dly(e.delay + 300)}>
                <rect x={-wd / 2} y={-11} width={wd} height={22} rx={11} />
                <text dy="0.35em" textAnchor="middle">{e.pill}</text>
              </g>
            );
          })}</g>
        </svg>
      )}
    </div>
  );
}
