import type { IntroRequest } from '../api/types';
import { relDays } from '../lib/hooks';
import { Icon } from '../components/ui';

type Step = { label: string; sub?: string; state: 'done' | 'now' | 'todo' | 'stop' };

/**
 * The requester's view of a request. It never names who has it now or who declined (silent declines):
 * only the stage, and the refund when it falls through.
 */
export function timelineSteps(i: IntroRequest): Step[] {
  const stage = { pending: 0, forwarded: 1, accepted: 2, completed: 3, disputed: 3 }[i.status as 'pending'] ?? -1;
  const base: Step[] = [
    { label: 'Request sent', sub: relDays(i.created_at), state: 'done' },
    { label: 'Being passed along', state: stage >= 1 ? 'done' : stage === 0 ? 'now' : 'todo' },
    { label: `${i.target.display_name.split(' ')[0]} agrees to an intro`, state: stage >= 2 ? 'done' : stage === 1 ? 'now' : 'todo' },
    { label: 'Introduced', sub: stage >= 3 ? 'Karma went to the people who helped' : 'Karma is paid only now', state: stage >= 3 ? 'done' : stage === 2 ? 'now' : 'todo' },
  ];
  if (i.status === 'declined' || i.status === 'expired' || i.status === 'cancelled') {
    const what = i.status === 'declined' ? 'Not available right now' : i.status === 'expired' ? 'Expired' : 'Cancelled';
    return [base[0], { label: what, sub: `${i.price} karma refunded in full`, state: 'stop' }];
  }
  if (i.status === 'disputed') base.push({ label: 'Under review', sub: 'Pipeline staff are looking into it', state: 'now' });
  if (stage < 3 && stage >= 0) base[base.length - 1].sub = `${base[base.length - 1].sub} · expires ${relDays(i.expires_at)}`;
  return base;
}

export function StatusTimeline({ intro }: { intro: IntroRequest }) {
  return (
    <ol className="timeline" aria-label="Status">
      {timelineSteps(intro).map((s, n) => (
        <li key={n} className={`tl-step ${s.state}`}>
          <span className="tl-dot" aria-hidden="true">{s.state === 'done' && <Icon name="check" size={12} stroke={3} />}</span>
          <span className="tl-text">
            <span className={s.state === 'todo' ? '' : 't-strong'}>{s.label}<span className="sr-only">{s.state === 'done' ? ' (done)' : s.state === 'now' ? ' (current)' : s.state === 'stop' ? '' : ' (not yet)'}</span></span>
            {s.sub && <span className="small faint">{s.sub}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
