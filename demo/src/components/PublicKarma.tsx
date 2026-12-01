import { contributionsByPipeline, institutionOf, lifetimeOf, membersHelped } from '../data/ledger';
import { PEOPLE_BY_ID } from '../data/people';
import { PIPELINES_BY_ID } from '../data/pipelines';
import { useStore } from '../lib/store';
import { useAnimatedNumber } from '../lib/useCountUp';
import { Icon } from './bits';
import { InfoTip } from './Hint';

const fmt = (n: number) => n.toLocaleString('en-US');

/**
 * What anyone can see about a member's contributions: lifetime karma earned (never their spendable balance),
 * how many members they have helped, where, and their institution. It never shows spending, funding, or help received.
 */
export function PublicKarma({ person }: { person: string }) {
  const { transfers, membership } = useStore();
  const p = PEOPLE_BY_ID[person];
  const lifetime = lifetimeOf(transfers, person);
  const { shown, rising } = useAnimatedNumber(lifetime);
  const helped = membersHelped(transfers, person);
  const where = contributionsByPipeline(transfers, person).slice(0, 3);
  const inst = institutionOf(p);
  const sponsored = person !== 'john' || membership === 'institution';
  const member = !sponsored ? null : inst === 'harvard' ? 'Harvard member' : inst ? 'Institutional member' : null;
  return (
    <section className="pk" aria-label="Contributions">
      <div className="pk-top">
        <span className="pk-orb"><Icon name="zap" size={18} /></span>
        <div className="grow">
          <span className="eyebrow">Lifetime karma earned <InfoTip id="lifetime" /></span>
          <b className={`pk-num ${rising ? 'is-rising' : ''}`} aria-label={`${fmt(lifetime)} lifetime karma earned`}>{fmt(shown)}</b>
        </div>
        <div className="pk-meta">
          <span><b>{helped}</b> {helped === 1 ? 'member' : 'members'} helped</span>
          {member && <span className="chip ghost">{person === 'john' ? 'Covered by Harvard' : member}</span>}
        </div>
      </div>
      {where.length > 0 && (
        <div className="pk-where">
          {where.map((w) => <span key={w.pipeline} className="chip ghost">{PIPELINES_BY_ID[w.pipeline].name} · {w.count}</span>)}
        </div>
      )}
    </section>
  );
}
