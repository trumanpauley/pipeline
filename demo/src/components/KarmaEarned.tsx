import { useEffect } from 'react';
import { KARMA_VALUES } from '../data/karma';
import { fundingLabel } from '../data/ledger';
import { PEOPLE_BY_ID } from '../data/people';
import { PIPELINES_BY_ID } from '../data/pipelines';
import { BASE_PIPELINE_KARMA } from '../data/karma';
import type { EarnResult } from '../lib/store';
import { useCountUp } from '../lib/useCountUp';
import { BrandArc } from './BrandArc';
import { firstName } from './NetworkGraph';
import { Icon } from './bits';

const TITLES = { answer: 'Answer confirmed', intro: 'Introduction made', referral: 'Referral completed' } as const;
const fmt = (n: number) => n.toLocaleString('en-US');

/** The moment a contribution is confirmed: the Pipeline arc draws, then the two scores rise. */
export function KarmaEarned({ result, onClose, onStandings }: { result: EarnResult; onClose: () => void; onStandings: () => void }) {
  const r = result;
  const pipe = PIPELINES_BY_ID[r.request.pipeline];
  const plus = useCountUp(0, r.points, 700, 950);
  const mine = useCountUp(r.personalBefore, r.personalAfter, 900, 1500);
  const life = useCountUp(r.lifetimeBefore, r.lifetimeAfter, 900, 1600);
  const comm = useCountUp(r.pipelineBefore, r.pipelineAfter, 900, 1650);
  const up = r.rankAfter < r.rankBefore;
  const total = Object.keys(BASE_PIPELINE_KARMA).length;

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  return (
    <div className="earned" role="dialog" aria-modal="true" aria-labelledby="earned-title" aria-live="polite">
      <div className="earned-in">
        <BrandArc className="earned-arc" />
        <p className="earned-plus" aria-label={`Plus ${r.points} karma`}>+{plus}<span> karma</span></p>
        <h2 id="earned-title" className="earned-title">{TITLES[r.request.kind]}</h2>
        <p className="muted earned-sub">{r.request.thanks}</p>

        <dl className="earned-rows">
          <div className="e-row">
            <dt>Karma balance</dt>
            <dd><b>{fmt(mine)}</b><span className="e-gain">+{r.points}</span></dd>
          </div>
          <div className="e-row">
            <dt>Lifetime earned</dt>
            <dd><b>{fmt(life)}</b><span className="e-gain">+{r.points}</span></dd>
          </div>
          <div className="e-row">
            <dt>{pipe.name}</dt>
            <dd><b>{fmt(comm)}</b><span className="e-gain">+{r.points}</span></dd>
          </div>
        </dl>
        <p className="earned-rank">
          {up
            ? <><Icon name="up" size={15} /> {pipe.name} moves up to #{r.rankAfter} of {total}</>
            : <>{pipe.name} is #{r.rankAfter} of {total}</>}
        </p>
        <p className="fine earned-why">
          {KARMA_VALUES[r.request.kind].label}: karma comes from help {firstName(PEOPLE_BY_ID[r.request.asker].name)} confirmed, not from posting or popularity.
          {' '}Paid from {fundingLabel(r.funding, r.request.asker)}.
        </p>
        <div className="row earned-actions">
          <button className="btn btn-secondary" onClick={onStandings}>See standings</button>
          <button className="btn btn-primary" autoFocus onClick={onClose}>Continue</button>
        </div>
      </div>
    </div>
  );
}
