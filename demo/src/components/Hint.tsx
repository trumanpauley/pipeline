import { useEffect, useRef, useState } from 'react';
import { GUIDE, PAGE_TIPS, type GuideId } from '../data/guide';
import { useStore } from '../lib/store';
import { useTour } from '../lib/tour';
import { Icon } from './bits';

/** A small (i) that opens a one-line explanation. Hidden when hints are turned off. */
export function InfoTip({ id, className = '' }: { id: GuideId; className?: string }) {
  const { hintsOn } = useStore();
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const down = (e: PointerEvent) => { if (!(e.target as Element).closest('.tip-pop, .tip-btn')) close(); };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', down);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', down);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [pos]);

  if (!hintsOn) return null;
  const g = GUIDE[id];
  const toggle = () => {
    if (pos) return setPos(null);
    const r = btn.current!.getBoundingClientRect();
    const width = Math.min(284, window.innerWidth - 24);
    setPos({ top: r.bottom + 8, width, left: Math.min(Math.max(12, r.left + r.width / 2 - width / 2), window.innerWidth - width - 12) });
  };
  return (
    <>
      <button ref={btn} type="button" className={`tip-btn ${className}`} aria-label={`About ${g.title}`} aria-expanded={!!pos}
        onClick={(e) => { e.stopPropagation(); toggle(); }}>
        <Icon name="info" size={15} />
      </button>
      {pos && (
        <div className="tip-pop" role="note" style={{ top: pos.top, left: pos.left, width: pos.width }}>
          <strong>{g.title}</strong>
          <span>{g.body}</span>
        </div>
      )}
    </>
  );
}

/** A single dismissible first-visit note for a page. */
export function PageTip({ id }: { id: keyof typeof PAGE_TIPS }) {
  const { hintsOn, seenTips, markTip } = useStore();
  const tour = useTour();
  if (!hintsOn || tour.active || tour.welcome || seenTips.has(`page-${id}`)) return null;
  return (
    <div className="page-tip fade-up" role="note">
      <Icon name="bulb" size={16} />
      <span>{PAGE_TIPS[id]}</span>
      <button className="link" onClick={() => markTip(`page-${id}`)}>Got it</button>
    </div>
  );
}
