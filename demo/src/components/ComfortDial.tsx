import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { COMFORT_BANDS, COMFORT_QUESTION, PRIVACY_NOTE, comfortLabel } from '../data/comfort';
import { ENTERPRISE } from '../lib/mode';
import type { Person } from '../data/types';
import { Icon } from './bits';
import { firstName } from './NetworkGraph';

// Geometry in SVG units (the SVG scales to the screen). Same values as the Pipeline Experiments dial.
const SIZE = 320;
const C = SIZE / 2;
const R = 128;
const GRAB_RADIUS = 40; // generous touch target around the node
const MAX_STEP = 25; // ignore pointer jumps larger than this (in %) between two moves

const pointOnCircle = (pct: number) => {
  const a = (pct / 100) * 2 * Math.PI;
  return { x: C + R * Math.sin(a), y: C - R * Math.cos(a) };
};

/**
 * The circular slider from Pipeline Experiments, carried over with its gesture intact: the node starts
 * at the top and is dragged clockwise, a full turn is 100, and movement is tracked incrementally so
 * crossing the top can't jump between 0 and 100. Only the node can be grabbed. The one change is the
 * centre: it shows words, never a number. Until the dot is touched, nothing is rated.
 */
export function ComfortDial({ name, initial, onChange }: {
  name: string;
  /** An existing rating to start from (editing). Without it the dial starts unrated at the top. */
  initial?: number;
  onChange: (value: number, touched: boolean) => void;
}) {
  const [value, setValue] = useState(initial ?? 0); // continuous, 0–100
  const [touched, setTouched] = useState(false);
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const valueRef = useRef(initial ?? 0);
  const touchedRef = useRef(false);
  const cb = useRef(onChange);
  cb.current = onChange;

  const pct = Math.round(value);
  const node = pointOnCircle(value);
  const label = comfortLabel(pct);
  const shown = touched || initial !== undefined;

  useEffect(() => { cb.current(Math.round(value), touched); }, [value, touched]);

  const markInteracted = useCallback(() => {
    if (touchedRef.current) return;
    touchedRef.current = true;
    setTouched(true);
  }, []);

  const set = (v: number) => {
    const clamped = Math.min(100, Math.max(0, v));
    valueRef.current = clamped;
    setValue(clamped);
  };

  /** Pointer position → SVG coordinates. */
  const toSvg = (e: ReactPointerEvent) => {
    const rect = svgRef.current!.getBoundingClientRect();
    const scale = SIZE / rect.width;
    return { x: (e.clientX - rect.left) * scale, y: (e.clientY - rect.top) * scale };
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = toSvg(e);
    const n = pointOnCircle(valueRef.current);
    // Only the node can be grabbed: tapping elsewhere on the ring never jumps the value.
    if (Math.hypot(p.x - n.x, p.y - n.y) > GRAB_RADIUS) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    markInteracted();
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!dragging) return;
    const p = toSvg(e);
    const dx = p.x - C;
    const dy = p.y - C;
    if (Math.hypot(dx, dy) < R * 0.35) return; // too close to the centre: angle is unstable
    const angle = ((Math.atan2(dx, -dy) / (2 * Math.PI)) * 100 + 100) % 100; // 0 at top, clockwise
    // Shortest signed step from the current position, so crossing the top can't flip
    // between 0 and 100; the ends simply hold.
    let delta = angle - valueRef.current;
    if (delta > 50) delta -= 100;
    if (delta < -50) delta += 100;
    if (Math.abs(delta) > MAX_STEP) return;
    set(valueRef.current + delta);
  };

  const endDrag = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
  };

  return (
    <div className={`cdial ${dragging ? 'is-dragging' : ''} ${touched ? 'is-touched' : ''}`} style={{ ['--g' as string]: (value / 100).toFixed(3) }}>
      <div className="cdial-halo" aria-hidden="true" />
      <svg ref={svgRef} viewBox={`0 0 ${SIZE} ${SIZE}`} className="cdial-svg"
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} aria-hidden="true">
        <circle className="cdial-track" cx={C} cy={C} r={R} />
        {value > 0.3 && (
          <circle className="cdial-progress" cx={C} cy={C} r={R} pathLength={100} strokeDasharray={`${value} 100`} transform={`rotate(-90 ${C} ${C})`} />
        )}
        <circle className="cdial-node-hit" cx={node.x} cy={node.y} r={GRAB_RADIUS} />
        <circle className="cdial-node" cx={node.x} cy={node.y} r={11} />
        {/* Keyboard focus rings the node; it must never recolour the track, which would read as a full rating. */}
        <circle className="cdial-focus" cx={node.x} cy={node.y} r={18} />
      </svg>
      <div className="cdial-readout" aria-hidden="true">
        {shown
          ? <span key={label} className="cdial-label">{label}</span>
          : <span className="cdial-prompt">Drag the dot<br />clockwise</span>}
      </div>
      {/* The accessible control: arrow keys, Page Up/Down, Home/End, and screen-reader adjustments. */}
      <input className="cdial-input sr-only" type="range" min={0} max={100} step={1} value={pct}
        aria-label={`${COMFORT_QUESTION(name)}`} aria-valuetext={shown ? label : 'Not rated yet'}
        onChange={(e) => { markInteracted(); set(Number(e.target.value)); }}
        onKeyDown={(e) => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) markInteracted(); }} />
    </div>
  );
}

/** The question, the dial, the privacy note, and the actions. Used by the builder and by profiles. */
export function ComfortRater({ person, initial, submitLabel = 'Continue', onSubmit, onSkip, onUnknown }: {
  person: Person;
  initial?: number;
  submitLabel?: string;
  onSubmit: (value: number) => void;
  onSkip?: () => void;
  onUnknown: () => void;
}) {
  const first = firstName(person.name);
  const [state, setState] = useState({ v: initial ?? 0, touched: false, forced: false });
  const [dial, setDial] = useState({ key: 0, initial });
  const change = useCallback((v: number, touched: boolean) => setState((s) => ({ ...s, v, touched: touched || s.forced })), []);
  // Enterprise demo: tap a word to set the dial, as a steady alternative to dragging it.
  const pickBand = (b: { min: number; max: number }) => {
    const v = b.max === 100 ? 90 : Math.round((b.min + b.max) / 2);
    setState({ v, touched: true, forced: true });
    setDial((d) => ({ key: d.key + 1, initial: v }));
  };
  return (
    <div className="rater">
      <h2 className="rater-q">{COMFORT_QUESTION(first)}</h2>
      <ComfortDial key={dial.key} name={first} initial={dial.initial} onChange={change} />
      {ENTERPRISE && (
        <div className="comfort-bands" role="group" aria-label="Set comfort">
          {COMFORT_BANDS.map((b) => <button key={b.label} className={`chip ${state.touched && comfortLabel(Math.round(state.v)) === b.label ? 'is-on' : ''}`} onClick={() => pickBand(b)}>{b.label}</button>)}
        </div>
      )}
      <p className="rater-private"><Icon name="lock" size={14} />{PRIVACY_NOTE}</p>
      <div className="rater-actions">
        {onSkip && <button className="btn btn-secondary" onClick={onSkip}>Skip</button>}
        <button className="btn btn-primary" disabled={!state.touched} onClick={() => onSubmit(Math.round(state.v))}>{submitLabel}</button>
      </div>
      <button className="link rater-unknown" onClick={onUnknown}>I do not know {first}</button>
    </div>
  );
}
