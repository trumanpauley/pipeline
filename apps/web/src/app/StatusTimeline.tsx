import type { IntroRequest } from '../api/types';
import { relDays } from '../lib/hooks';
import { Icon } from '../components/ui';

type Step = { label: string; sub?: string; state: 'done' | 'now' | 'todo' | 'stop' };

/**
 * The requester's view of a request. While it is open, the server names who holds it now
 * (`next_person`, contract v0.2). Once it is resolved that is null, so nobody learns who declined.
 */
export function timelineSteps(i: IntroRequest): Step[] {
  const targetFirst = i.target.display_name.split(' ')[0];
  const direct = i.position?.of === 1 || (i.position === null && i.price === 0);
  const holder = i.next_person && i.next_person.id !== i.target.id ? i.next_person.display_name.split(' ')[0] : null;
  const atTarget = i.status === 'accepted' || (i.next_person?.id === i.target.id);
  const stage = i.status === 'completed' || i.status === 'disputed' ? 3 : i.status === 'accepted' ? 2 : atTarget ? 1.5 : i.status === 'pending' || i.status === 'forwarded' ? (holder && i.position && i.position.hop > 1 ? 1 : 0) : -1;
  const passed: Step = {
    label: 'Being passed along',
    sub: holder && stage < 1.5 && i.position ? `With ${holder} now · step ${i.position.hop} of ${i.position.of}` : undefined,
    state: stage >= 1.5 ? 'done' : 'now',
  };
  const base: Step[] = [
    { label: 'Request sent', sub: relDays(i.created_at), state: 'done' },
    ...(direct ? [] : [passed]),
    { label: `${targetFirst} agrees to ${direct ? 'talk' : 'an intro'}`, sub: stage === 1.5 ? `With ${targetFirst} now` : undefined, state: stage >= 2 ? 'done' : stage === 1.5 || (direct && stage >= 0) ? 'now' : 'todo' },
    { label: direct ? 'Connected' : 'Introduced', sub: i.price === 0 ? undefined : stage >= 3 ? 'Karma went to the people who helped' : 'Karma is paid only now', state: stage >= 3 ? 'done' : stage === 2 ? 'now' : 'todo' },
  ];
  // P6: the requester sees 'closed' for a decline and is never told by whom or at which step.
  if (i.status === 'declined' || i.status === 'closed' || i.status === 'expired' || i.status === 'cancelled') {
    const what = i.status === 'expired' ? 'Expired before it was completed' : i.status === 'cancelled' ? 'Cancelled' : 'Couldn’t go ahead';
    const when = i.resolved_at ? ` · ${relDays(i.resolved_at)}` : '';
    return [base[0], { label: what, sub: `${i.price > 0 ? `${i.price} karma refunded in full` : 'Nothing was held'}${when}`, state: 'stop' }];
  }
  if (i.status === 'disputed') base.push({ label: 'Under review', sub: 'Pipeline staff are looking into it', state: 'now' });
  if (stage < 3 && stage >= 0) { const last = base[base.length - 1]; last.sub = last.sub ? `${last.sub} · expires ${relDays(i.expires_at)}` : `Expires ${relDays(i.expires_at)}`; }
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
