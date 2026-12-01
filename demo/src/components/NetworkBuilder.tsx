import { KarmaMark } from './KarmaMark';
import { useState } from 'react';
import { BrandArc } from './BrandArc';
import { Avatar, Icon } from './bits';
import { ComfortRater } from './ComfortDial';
import type { Ratings } from '../data/comfort';
import { contextLine } from '../data/context';
import { mutualCount, tie } from '../data/graph';
import { JOHN_ID, subtitle } from '../data/people';
import { PIPELINES_BY_ID, membersOf } from '../data/pipelines';
import { useStore } from '../lib/store';
import { useTour } from '../lib/tour';

/** Who to ask about next: people not yet answered, those you are confirmed connected to first. */
function eligible(pipelineId: string, comfort: Ratings, startWith?: string): string[] {
  const rank = (id: string) => (tie(JOHN_ID, id) > 0 ? 1000 : 0) + mutualCount(id);
  const ids = membersOf(pipelineId).filter((p) => p.id !== JOHN_ID).map((p) => p.id)
    .filter((id) => { const e = comfort[id]; return !e || e.kind === 'skipped'; });
  const fresh = ids.filter((id) => !comfort[id]).sort((a, b) => rank(b) - rank(a));
  const skipped = ids.filter((id) => comfort[id]);
  const all = [...fresh, ...skipped];
  // The guided tour can ask about one specific person even if they were rated before.
  return startWith ? [startWith, ...all.filter((x) => x !== startWith)] : all;
}

/**
 * "Build your network": one person at a time, from one Pipeline, in small batches. Optional by design:
 * every screen can be skipped, and you can say you do not know someone. Nothing here is ever shown to
 * the other person.
 */
export function NetworkBuilder({ pipelineId, startWith, batch = 5, onClose }: {
  pipelineId: string; startWith?: string; batch?: number; onClose: () => void;
}) {
  const { comfort, rate } = useStore();
  const tour = useTour();
  const pipe = PIPELINES_BY_ID[pipelineId];
  const [queue, setQueue] = useState(() => eligible(pipelineId, comfort, startWith).slice(0, batch));
  const [idx, setIdx] = useState(0);
  const [saved, setSaved] = useState(0);
  const done = idx >= queue.length;
  const person = !done ? membersOf(pipelineId).find((p) => p.id === queue[idx])! : null;

  const next = () => setIdx((i) => i + 1);
  const more = () => { setQueue(eligible(pipelineId, comfort).filter((id) => comfort[id]?.kind !== 'skipped').slice(0, batch)); setIdx(0); setSaved(0); };
  const remaining = eligible(pipelineId, comfort).filter((id) => !comfort[id]).length;

  return (
    <div className="overlay builder" role="dialog" aria-modal="true" aria-label="Build your network">
      <div className="overlay-bar builder-bar">
        <span className="builder-title"><Icon name="network" size={18} /> Build your network</span>
        <button className="link" onClick={onClose}>{done ? 'Done' : 'Close'}</button>
      </div>
      <div className="builder-body">
        {person ? (
          <>
            <div className="builder-progress" role="progressbar" aria-label="Progress" aria-valuemin={1} aria-valuemax={queue.length} aria-valuenow={idx + 1}>
              {queue.map((id, i) => <i key={id} className={i < idx ? 'is-done' : i === idx ? 'is-on' : ''} />)}
            </div>
            <p className="builder-count fine">{idx + 1} of {queue.length} · {pipe.name}</p>
            <div className="builder-card" key={person.id}>
              <div className="builder-who">
                <Avatar person={person} size={76} />
                <h2 className="title">{person.name}</h2>
                <p className="muted">{subtitle(person)}</p>
                <KarmaMark person={person.id} />
                <p className="fine">{[person.gradYear ? `Class of ${person.gradYear}` : null, contextLine(person.id) || null].filter(Boolean).join(' · ')}</p>
              </div>
              <ComfortRater person={person}
                onSubmit={(value) => { rate(person.id, { kind: 'rated', value }); setSaved((n) => n + 1); tour.emit('rated'); next(); }}
                onSkip={() => { rate(person.id, { kind: 'skipped' }); next(); }}
                onUnknown={() => { rate(person.id, { kind: 'unknown' }); next(); }} />
            </div>
          </>
        ) : (
          <div className="builder-done">
            {saved > 0 ? (
              <>
                <BrandArc className="builder-arc" />
                <h2 className="display small">Your network just got stronger.</h2>
                <p className="lede">Your answers stay private. Pipeline uses them to find introduction paths you would actually feel comfortable asking for.</p>
              </>
            ) : (
              <>
                <span className="builder-lock"><Icon name="lock" size={22} /></span>
                <h2 className="display small">Nothing saved this time.</h2>
                <p className="lede">That is fine. Come back whenever you like, and only rate the people you want to.</p>
              </>
            )}
            <div className="row builder-actions">
              {remaining > 0 && <button className="btn btn-secondary" onClick={more}>Rate {Math.min(batch, remaining)} more</button>}
              <button className="btn btn-primary" onClick={onClose}>Done</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
