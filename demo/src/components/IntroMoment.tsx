import { ENTERPRISE } from '../lib/mode';
import { useStore } from '../lib/store';
import { useEffect } from 'react';
import { useTour } from '../lib/tour';
import { ECONOMY, type IntroMoment as Moment } from '../data/economy';
import { PEOPLE_BY_ID } from '../data/people';
import { useCountUp } from '../lib/useCountUp';
import { BrandArc } from './BrandArc';
import { Avatar, Icon } from './bits';
import { firstName } from './NetworkGraph';

const fmt = (n: number) => n.toLocaleString('en-US');

/** A completed introduction pays the people who made it; a failed one returns your karma. Same language as the earn screen. */
export function IntroMoment({ moment, onClose, onKarma }: { moment: Moment; onClose: () => void; onKarma: () => void }) {
  const m = moment;
  const tour = useTour();
  useEffect(() => { if (m.kind === 'refunded' || m.kind === 'failed-covered') tour.emit('refunded'); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const r = m.request;
  const target = firstName(PEOPLE_BY_ID[r.target].name);
  const isMsg = r.kind === 'message';
  const refund = m.kind === 'refunded';
  const done = m.kind === 'completed';
  const amount = refund ? r.price : done && (!r.covered || ENTERPRISE) ? r.price : 0;
  const plus = useCountUp(0, amount, 700, 950);
  const { institution } = useStore();
  // Enterprise: the company's allocation moves; each helper's lifetime Karma earned is theirs alone.
  // The price left the allocation when the request was reserved. Completing only turns that hold into a payment,
  // so the allocation does not drop again; a decline releases the hold and the allocation rises by the price.
  const allocAfter = institution.available;
  const allocBefore = done ? allocAfter : allocAfter - r.price;
  const mine = useCountUp(ENTERPRISE ? allocBefore : m.availableBefore, ENTERPRISE ? allocAfter : m.availableAfter, 900, 1500);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  const helpers = r.via.map((v) => PEOPLE_BY_ID[v]);
  const title = done ? (isMsg ? 'Conversation started' : 'Introduction made') : refund ? 'Karma refunded' : isMsg ? 'No reply' : 'Introduction did not go through';
  const sub = done
    ? (isMsg ? `${helpers[0].name} replied to your message.` : `${helpers.map((h) => h.name).join(' and ')} introduced you to ${PEOPLE_BY_ID[r.target].name}.`)
    : refund
      ? (isMsg ? `${helpers[0].name} did not reply, so your reserved karma is back.`
        : `${helpers[0].name} ${m.reason === 'expired' ? 'did not respond in time' : 'could not make the introduction'}, so your reserved karma is back.`)
      : `Nothing was charged to you: the ${ECONOMY.sponsor} reserve was released. Your own karma was never touched.`;
  const names = helpers.map((h) => h.name).join(' and ');
  const entSub = done ? `${names} accepted and introduced you to ${PEOPLE_BY_ID[r.target].name}.`
    : `${names} declined, so the ${r.price} Karma is back in ${ECONOMY.sponsor}’s allocation.`;

  return (
    <div className={`earned ${refund ? 'is-refund' : ''}`} role="dialog" aria-modal="true" aria-labelledby="moment-title" aria-live="polite">
      <div className="earned-in">
        <BrandArc className="earned-arc" />
        {amount > 0 && (
          <p className="earned-plus" aria-label={`${refund ? 'Plus' : 'Minus'} ${amount} karma`}>{refund ? '+' : '−'}{plus}<span> {ENTERPRISE ? 'Karma' : 'karma'}</span></p>
        )}
        <h2 id="moment-title" className="earned-title">{title}</h2>
        <p className="muted earned-sub">{ENTERPRISE ? entSub : sub}</p>

        {(refund || (done && (!r.covered || ENTERPRISE))) && (
          <dl className="earned-rows">
            <div className="e-row">
              <dt>{ENTERPRISE ? `${ECONOMY.sponsor} Karma allocation` : 'Available karma'}</dt>
              <dd><b>{fmt(mine)}</b>{refund && <span className="e-gain">+{r.price} refunded</span>}{done && <span className="e-spent">{r.price} spent</span>}</dd>
            </div>
          </dl>
        )}
        {done && (
          <dl className="earned-rows earned-rewards">
            {m.rewards.map((rw) => (
              <div key={rw.person} className="e-row">
                <dt className="e-who"><Avatar person={PEOPLE_BY_ID[rw.person]} size={28} /> {PEOPLE_BY_ID[rw.person].name}</dt>
                <dd><span className="e-gain">+{rw.points} {ENTERPRISE ? 'lifetime Karma earned' : 'karma earned'}</span></dd>
              </div>
            ))}
            {r.covered && !ENTERPRISE && (
              <div className="e-row"><dt><Icon name="school" size={15} /> Covered by {ECONOMY.sponsor}</dt><dd><span className="e-spent">No karma used</span></dd></div>
            )}
          </dl>
        )}
        <p className="fine earned-why">
          {done
            ? (ENTERPRISE ? `The allocation is ${ECONOMY.sponsor}’s. ${helpers[0].name.split(' ')[0]}’s lifetime Karma earned is theirs, and is never spent.` : r.covered ? `${ECONOMY.sponsor}'s sponsorship paid ${helpers[0].name.split(' ')[0]}. Your own karma balance is unchanged.` : `Karma is earned when help actually happens, not for accepting a request.`)
            : refund ? `Karma is only spent when ${isMsg ? 'someone replies' : `${target} is actually introduced to you`}.` : `Your request to ${target} has closed.`}
        </p>
        <div className="row earned-actions">
          <button className="btn btn-secondary" onClick={onKarma}>Karma activity</button>
          <button className="btn btn-primary" autoFocus onClick={onClose}>Continue</button>
        </div>
      </div>
    </div>
  );
}
