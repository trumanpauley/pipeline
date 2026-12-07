import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { bandLabel, bandOf, comfortQuestion } from '../core/comfort';

// Geometry in SVG units (the SVG scales to its box). Same gesture as the Experiment and demo dials.
const SIZE = 320;
const C = SIZE / 2;
const R = 128;
const GRAB = 44;
const MAX_STEP = 25;
const KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'];

const pointOnCircle = (pct: number) => {
  const a = (pct / 100) * 2 * Math.PI;
  return { x: C + R * Math.sin(a), y: C - R * Math.cos(a) };
};

/**
 * Private, directional comfort (0–100), shown only as words. Drag the node clockwise; only the node
 * can be grabbed, so tapping the ring never jumps the value. The visually hidden native range input
 * carries keyboard and screen-reader control. The track always shows the unfilled part (DESIGN §5).
 */
export function ComfortDial({ name, value: initial, onChange, compact }: {
  name: string;
  value: number | null;
  onChange: (value: number) => void;
  compact?: boolean;
}) {
  const [value, setValue] = useState(initial ?? 0);
  const [touched, setTouched] = useState(initial !== null);
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const valueRef = useRef(initial ?? 0);
  const cb = useRef(onChange);
  cb.current = onChange;
  const rated = useRef(initial !== null);
  // Follow external resets (e.g. "Reset" in the what-if panel) without echoing them back.
  useEffect(() => {
    if (initial === null || Math.round(initial) === Math.round(valueRef.current)) return;
    valueRef.current = initial;
    setValue(initial);
    setTouched(true);
  }, [initial]);

  /** Only user input reports changes (never mount, re-mount or prop syncs). */
  const set = useCallback((v: number) => {
    const c = Math.min(100, Math.max(0, v));
    const changed = Math.round(c) !== Math.round(valueRef.current) || !rated.current;
    rated.current = true;
    valueRef.current = c;
    setValue(c);
    setTouched(true);
    if (changed) cb.current(Math.round(c));
  }, []);

  const toSvg = (e: ReactPointerEvent) => {
    const rect = svgRef.current!.getBoundingClientRect();
    const k = SIZE / rect.width;
    return { x: (e.clientX - rect.left) * k, y: (e.clientY - rect.top) * k };
  };
  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = toSvg(e);
    const n = pointOnCircle(valueRef.current);
    if (Math.hypot(p.x - n.x, p.y - n.y) > GRAB) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    setTouched(true);
  };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!dragging) return;
    const p = toSvg(e);
    const dx = p.x - C, dy = p.y - C;
    if (Math.hypot(dx, dy) < R * 0.35) return;
    const angle = ((Math.atan2(dx, -dy) / (2 * Math.PI)) * 100 + 100) % 100;
    let delta = angle - valueRef.current;
    if (delta > 50) delta -= 100;
    if (delta < -50) delta += 100;
    if (Math.abs(delta) > MAX_STEP) return;
    set(valueRef.current + delta);
  };
  const end = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
  };

  const pct = Math.round(value);
  const node = pointOnCircle(value);
  const label = touched ? bandLabel(bandOf(pct)) : null;

  return (
    <div className={`cdial ${compact ? 'is-compact' : ''} ${dragging ? 'is-dragging' : ''} ${touched ? 'is-touched' : ''}`} style={{ ['--g' as string]: (value / 100).toFixed(3) }}>
      <svg ref={svgRef} viewBox={`0 0 ${SIZE} ${SIZE}`} className="cdial-svg" aria-hidden="true"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end}>
        <circle className="cdial-track" cx={C} cy={C} r={R} />
        {value > 0.3 && <circle className="cdial-progress" cx={C} cy={C} r={R} pathLength={100} strokeDasharray={`${value} 100`} transform={`rotate(-90 ${C} ${C})`} />}
        <circle className="cdial-hit" cx={node.x} cy={node.y} r={GRAB} />
        <circle className="cdial-node" cx={node.x} cy={node.y} r={compact ? 14 : 11} />
        <circle className="cdial-focus" cx={node.x} cy={node.y} r={compact ? 22 : 18} />
      </svg>
      <div className="cdial-readout" aria-hidden="true">
        {label ? <span key={label} className="cdial-label">{label}</span> : <span className="cdial-prompt">Drag the dot<br />clockwise</span>}
      </div>
      <input className="sr-only cdial-input" type="range" min={0} max={100} step={1} value={pct}
        aria-label={comfortQuestion(name)} aria-valuetext={label ?? 'Not rated yet'}
        onChange={(e) => set(Number(e.target.value))}
        onKeyDown={(e) => { if (KEYS.includes(e.key)) setTouched(true); }} />
    </div>
  );
}
