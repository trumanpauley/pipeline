import { useMemo } from 'react';
import { lifetimeOf } from '../data/ledger';
import { useAnimatedNumber } from '../lib/useCountUp';
import { useStore } from '../lib/store';
import { Icon } from './bits';

const fmt = (n: number) => n.toLocaleString('en-US');

/**
 * Lifetime karma earned, as a small credential next to a name: the zap and a number. Nothing else.
 * It is public by design and never shows anyone's spendable balance. Counts up when the person earns more.
 */
export function KarmaMark({ person }: { person: string }) {
  const { transfers } = useStore();
  const value = useMemo(() => lifetimeOf(transfers, person), [transfers, person]);
  const { shown, rising } = useAnimatedNumber(value);
  return (
    <span className={`km ${rising ? 'is-rising' : ''}`} title="Lifetime karma earned" aria-label={`${fmt(value)} lifetime karma earned`}>
      <Icon name="zap" size={12} stroke={2} />
      <span className="km-n" aria-hidden="true">{fmt(shown)}</span>
    </span>
  );
}
