import { ENTERPRISE } from '../lib/mode';
import { useEffect, useRef, useState } from 'react';
import { navigate } from '../lib/router';
import { useStore } from '../lib/store';
import { PEOPLE_BY_ID } from '../data/people';
import { STAGES, tourVia, useTour } from '../lib/tour';
import { BrandArc } from './BrandArc';
import { FundingInspector } from './FundingInspector';
import { MembershipSwitch } from './IntroEconomy';
import { Icon } from './bits';

function Segments({ stage, animate }: { stage: number; animate?: boolean }) {
  return (
    <div className="segs" role="progressbar" aria-label="Tour progress" aria-valuemin={1} aria-valuemax={STAGES.length} aria-valuenow={stage + 1}>
      {STAGES.map((s, i) => (
        <i key={s.id} className={`tseg ${i < stage ? 'is-done' : i === stage ? `is-on ${animate ? 'fill' : ''}` : ''}`} />
      ))}
    </div>
  );
}

/** The optional guided pitch: intro screens, a coach bar while you use the real app, and a finish. */
export function TourLayer({ nextPostId }: { nextPostId: () => string | null }) {
  const tour = useTour();
  const s = STAGES[tour.stage];

  // Point at the control to use, with a soft pulse. Removed as soon as the step ends.
  useEffect(() => {
    if (!tour.active || tour.phase !== 'task') return;
    const selector = () => s.id === 'pipelines' ? '[data-tour="pipeline-card"]'
      : s.id === 'spend' || s.id === 'sponsored' ? '[data-tour="intro-cta"]'
      : s.id === 'refund' ? '[data-tour="demo-outcome"]'
      : s.id === 'help' ? (nextPostId() ? `[data-tour="help-${nextPostId()}"]` : null) : null;
    let scrolled: Element | null = null;
    const apply = () => {
      const sel = selector();
      document.querySelectorAll('.tour-spot').forEach((e) => { if (!sel || !e.matches(sel)) e.classList.remove('tour-spot'); });
      const el = sel ? document.querySelector(sel) : null;
      if (el) {
        el.classList.add('tour-spot');
        if (scrolled !== el) { scrolled = el; el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      }
    };
    apply();
    const id = window.setInterval(apply, 400);
    return () => { window.clearInterval(id); document.querySelectorAll('.tour-spot').forEach((e) => e.classList.remove('tour-spot')); };
  }, [tour.active, tour.phase, s.id, nextPostId]);

  // Lets sheets and overlays leave room for the coach bar.
  const coaching = tour.active && (tour.phase === 'task' || tour.phase === 'done');
  useEffect(() => {
    document.body.classList.toggle('tour-coach', coaching);
    return () => document.body.classList.remove('tour-coach');
  }, [coaching]);

  useEffect(() => {
    if (!tour.active) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && tour.phase !== 'task') tour.skip(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [tour]);

  if (!tour.active) {
    return tour.welcome ? (
      <div className="welcome fade-up" role="dialog" aria-label="Guided tour">
        <span className="welcome-ico"><Icon name="compass" size={20} /></span>
        <div className="grow">
          <strong>New to Pipeline?</strong>
          <span className="fine">Take a short guided tour of the app.</span>
        </div>
        <button className="btn btn-primary compact" onClick={() => tour.start(0)}>Start tour</button>
        <button className="icon-btn" onClick={tour.dismissWelcome} aria-label="Dismiss"><Icon name="x" size={18} /></button>
      </div>
    ) : null;
  }

  if (tour.phase === 'finale') {
    return (
      <div className="tour-intro tour-finale" role="dialog" aria-modal="true" aria-label="Tour complete">
        <div className="tour-intro-in" key="finale">
          <BrandArc className="finale-arc" />
          <h2 className="display small">That is Pipeline.</h2>
          <p className="lede">Other networks show you who you know. Pipeline helps you understand who you can actually reach. Discovery is free, karma activates your network, and universities can sponsor it.</p>
        </div>
        <Segments stage={STAGES.length} />
        <div className="tour-actions">
          <button className="btn btn-ghost" onClick={tour.back}>Back</button>
          <button className="btn btn-secondary" onClick={() => tour.start(0)}>Restart tour</button>
          <button className="btn btn-primary" onClick={tour.skip}>Keep exploring</button>
        </div>
      </div>
    );
  }

  if (tour.phase === 'intro') {
    return (
      <div className="tour-intro" role="dialog" aria-modal="true" aria-label={`Tour step ${tour.stage + 1}: ${s.title}`}>
        <div className="tour-intro-in" key={s.id}>
          <span className="tour-icon"><Icon name={s.icon} size={56} stroke={1.4} /></span>
          <p className="eyebrow">Step {tour.stage + 1} of {STAGES.length}</p>
          <h2 className="display small">{s.title}</h2>
          <p className="lede">{s.blurb}</p>
        </div>
        <Segments stage={tour.stage} animate />
        <div className="tour-actions">
          {tour.stage > 0 ? <button className="btn btn-ghost" onClick={tour.back}>Back</button> : <button className="btn btn-ghost" onClick={tour.skip}>Skip tour</button>}
          <button className="btn btn-primary" autoFocus onClick={tour.begin}>{s.cta}&nbsp;<Icon name="arrow" size={18} /></button>
        </div>
        {tour.stage > 0 && <button className="link tour-skip" onClick={tour.skip}>Skip tour</button>}
      </div>
    );
  }

  const done = tour.phase === 'done';
  return (
    <div className={`coach ${done ? 'is-done' : ''}`} role="status" aria-live="polite">
      <Segments stage={tour.stage} />
      <div className="coach-row">
        <span className="coach-ico"><Icon name={done ? 'check' : s.icon} size={20} /></span>
        <div className="grow coach-text">
          <strong>{s.title}</strong>
          <span>{done ? s.done : s.task.replace('{name}', PEOPLE_BY_ID[tourVia()].name.split(' ')[0])}</span>
        </div>
        {done
          ? <button className="btn btn-primary compact" onClick={tour.next}>{tour.stage === STAGES.length - 1 ? 'Finish' : 'Next'}&nbsp;<Icon name="arrow" size={16} /></button>
          : <button className="link" onClick={tour.next}>Skip step</button>}
        <button className="icon-btn" onClick={tour.skip} aria-label="End tour"><Icon name="x" size={18} /></button>
      </div>
    </div>
  );
}

/** Small floating control: restart the tour, switch hints off, or reset the demo for the next audience. */
export function DemoMenu() {
  const tour = useTour();
  const { hintsOn, setHintsOn, reset, requests, resolveIntro } = useStore();
  const pending = requests.filter((r) => r.status === 'pending');
  const [open, setOpen] = useState(false);
  const [inspect, setInspect] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  }, [open]);

  if (tour.active && (tour.phase === 'intro' || tour.phase === 'finale')) return null;
  return (
    <div className="demo-menu" ref={box}>
      {inspect && <FundingInspector onClose={() => setInspect(false)} />}
      {open && (
        <div className="demo-pop" role="menu">
          {!ENTERPRISE && (
            <button role="menuitem" onClick={() => { setOpen(false); tour.start(0); }}>
              <Icon name="play" size={16} /> {tour.active ? 'Restart guided tour' : 'Start guided tour'}
            </button>
          )}
          {!ENTERPRISE && (
            <div className="demo-sec" role="group" aria-label="Membership">
              <span className="demo-sec-h">Membership</span>
              <MembershipSwitch label={false} />
            </div>
          )}
          {pending.length > 0 && (
            <div className="demo-sec" role="group" aria-label="Pending introductions">
              <span className="demo-sec-h">Pending introductions</span>
              {pending.map((r) => (
                <div key={r.id} className="demo-pend">
                  <span>{PEOPLE_BY_ID[r.target].name.split(' ')[0]} · {r.covered ? 'covered' : `${r.price} reserved`}</span>
                  <button className="mini good" onClick={() => { setOpen(false); resolveIntro(r.id, 'completed'); }}>{ENTERPRISE ? 'Accepts' : 'Completed'}</button>
                  <button className="mini" onClick={() => { setOpen(false); resolveIntro(r.id, 'declined'); }}>{ENTERPRISE ? 'Declines' : 'Falls through'}</button>
                </div>
              ))}
            </div>
          )}
          {!ENTERPRISE && (
            <button role="menuitem" onClick={() => { setOpen(false); setInspect(true); }}>
              <Icon name="school" size={16} /> How funding works
            </button>
          )}
          <button role="menuitem" onClick={() => setHintsOn(!hintsOn)}>
            <Icon name={hintsOn ? 'eyeoff' : 'eye'} size={16} /> {hintsOn ? 'Hide hints' : 'Show hints'}
          </button>
          <button role="menuitem" onClick={() => { setOpen(false); reset(); navigate('/', true); }}>
            <Icon name="reset" size={16} /> Reset demo
          </button>
          <p className="fine">Everything here is fictional and lives only in this tab.</p>
        </div>
      )}
      <button className="demo-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
        <Icon name="compass" size={16} /> Demo
      </button>
    </div>
  );
}
