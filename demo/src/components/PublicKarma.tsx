import { ENTERPRISE } from '../lib/mode';
import { ECONOMY } from '../data/economy';
import { contributionsByPipeline, institutionOf, lifetimeOf, membersHelped } from '../data/ledger';
import { PEOPLE_BY_ID } from '../data/people';
import { PIPELINES_BY_ID } from '../data/pipelines';
import { useStore } from '../lib/store';
import { useAnimatedNumber } from '../lib/useCountUp';
import { Icon } from './bits';
import { InfoTip } from './Hint';

const fmt = (n: number) => n.toLocaleString('en-US');

/**
 * The primary public number on a profile, in its header under the name: lifetime karma earned.
 * It never shows anyone's spendable balance, and counts up when the person earns more.
 */
export function KarmaStat({ person }: { person: string }) {
  const { transfers } = useStore();
  const lifetime = lifetimeOf(transfers, person);
  // Opening a profile: the bolt pulses once and the number counts up from zero, all in under a second.
  const { shown, rising } = useAnimatedNumber(lifetime, 650, 0);
  return (
    <p className={`ks ${rising ? 'is-rising' : ''}`}>
      <Icon name="zap" size={18} />
      <b className="ks-num" aria-label={`${fmt(lifetime)} karma earned`}>{fmt(shown)}</b>
      <span className="ks-label">karma earned</span>
      <InfoTip id="lifetime" />
    </p>
  );
}

/**
 * Optional detail, kept out of the way: who they have helped and where. Collapsed by default.
 * Never shows spending, funding, or help received.
 */
export function ContributionDetails({ person }: { person: string }) {
  const { transfers, membership } = useStore();
  const p = PEOPLE_BY_ID[person];
  const helped = membersHelped(transfers, person);
  const where = contributionsByPipeline(transfers, person).slice(0, 4);
  const inst = institutionOf(p);
  const sponsored = person !== 'john' || membership === 'institution';
  const member = !sponsored ? null : ENTERPRISE ? (inst ? `${ECONOMY.sponsor} team` : null) : inst === 'harvard' ? 'Harvard member' : inst ? 'Institutional member' : null;
  if (!helped && !where.length) return null;
  return (
    <details className="pk-more">
      <summary>Contributions</summary>
      <p className="fine"><b>{helped}</b> {helped === 1 ? 'member' : 'members'} helped{member ? ` · ${person === 'john' ? (ENTERPRISE ? member : 'Covered by Harvard') : member}` : ''}</p>
      {where.length > 0 && (
        <div className="pk-where">
          {where.map((w) => <span key={w.pipeline} className="chip ghost">{PIPELINES_BY_ID[w.pipeline].name} · {w.count}</span>)}
        </div>
      )}
    </details>
  );
}
