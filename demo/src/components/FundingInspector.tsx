import { ECONOMY } from '../data/economy';
import { balanceOf, fundingLabel, lifetimeOf, receivedValueOf, SEEDS, type Membership } from '../data/ledger';
import { JOHN_ID, PEOPLE_BY_ID } from '../data/people';
import { PIPELINES_BY_ID } from '../data/pipelines';
import { useStore } from '../lib/store';
import { Icon, Sheet } from './bits';

const fmt = (n: number) => n.toLocaleString('en-US');

/** Presenter view: how institutional funding works, and why the same contributions can leave different balances. */
export function FundingInspector({ onClose }: { onClose: () => void }) {
  const { institution: inst, balanceKarma, lifetimeKarma, pipelineKarma, transfers, membership } = useStore();
  const compare = (m: Membership) => {
    const all = SEEDS[m];
    return { lifetime: lifetimeOf(all, JOHN_ID), received: receivedValueOf(all, JOHN_ID), balance: balanceOf(all, JOHN_ID) };
  };
  const cols: [Membership, string][] = [['institution', 'Harvard-sponsored'], ['independent', 'Independent']];
  const recent = transfers.filter((t) => t.helper && (t.helper === JOHN_ID || t.receivers.includes(JOHN_ID))).slice(0, 5);
  const top = Object.entries(pipelineKarma).sort((a, b) => b[1] - a[1])[0];

  return (
    <Sheet onClose={onClose} wide>
      <p className="eyebrow"><span className="demo-tag">Presenter view</span></p>
      <h2 className="title">How funding works</h2>
      <p className="muted">Karma has three jobs that never mix: it funds networking, it measures what you can spend, and it records what you have contributed.</p>

      <ol className="flow" aria-label="Lifecycle of a covered introduction">
        <li><Icon name="school" size={18} /><b>{ECONOMY.sponsor} buys karma</b><span className="fine">A reserve for members</span></li>
        <li><Icon name="hourglass" size={18} /><b>Request reserves it</b><span className="fine">Held, not spent</span></li>
        <li><Icon name="handshake" size={18} /><b>Help completes</b><span className="fine">Paid to the helper</span></li>
        <li><Icon name="refund" size={18} /><b>Falls through</b><span className="fine">Back to the reserve</span></li>
      </ol>

      <section className="stack-s">
        <h3 className="eyebrow">The four numbers</h3>
        <dl className="insp">
          <div><dt><Icon name="school" size={15} /> {inst.name} institutional reserve</dt>
            <dd><b>{fmt(inst.available)}</b><span className="fine">of {fmt(inst.allocation)} · {fmt(inst.paidOut)} paid to helpers{inst.held ? ` · ${inst.held} held` : ''}</span></dd></div>
          <div><dt><Icon name="lock" size={15} /> John’s karma balance</dt>
            <dd><b>{fmt(balanceKarma)}</b><span className="fine">private · purchasing power</span></dd></div>
          <div><dt><Icon name="users" size={15} /> John’s lifetime earned</dt>
            <dd><b>{fmt(lifetimeKarma)}</b><span className="fine">public · never falls when spending</span></dd></div>
          <div><dt><Icon name="trophy" size={15} /> Collective Pipeline karma</dt>
            <dd><b>{top ? PIPELINES_BY_ID[top[0]].name : ''}</b><span className="fine">{top ? fmt(top[1]) : ''} · contributions only, never the reserve</span></dd></div>
        </dl>
        <p className="fine">Each contribution counts once, toward the Pipeline it happened in. Institutional karma can’t be moved into a personal wallet.</p>
      </section>

      <section className="stack-s">
        <h3 className="eyebrow">Same contributions, different funding</h3>
        <div className="cmp">
          {cols.map(([m, label]) => {
            const c = compare(m);
            return (
              <div key={m} className={`cmp-col ${membership === m ? 'is-on' : ''}`}>
                <strong>{label}</strong>
                <span><i>Lifetime earned</i><b>{c.lifetime}</b></span>
                <span><i>Help received</i><b>{c.received}</b></span>
                <span><i>Karma balance</i><b>{c.balance}</b></span>
              </div>
            );
          })}
        </div>
        <p className="fine">Opening history. Lifetime earned and help received match; only the balance differs, because a university paid for one and the member paid for the other. Pipeline never reads a larger balance as generosity.</p>
      </section>

      <section className="stack-s">
        <h3 className="eyebrow">Latest transfers · every one has a funding source</h3>
        <ul className="contrib">
          {recent.map((t) => (
            <li key={t.id} className={t.fresh ? 'is-fresh' : ''}>
              <span>
                <strong>{t.helper === JOHN_ID ? 'You' : PEOPLE_BY_ID[t.helper!].name} earned {t.value}</strong>
                <span className="fine">{t.note} · {PIPELINES_BY_ID[t.pipeline].name} · funded by {fundingLabel(t.funding)}</span>
              </span>
              <Icon name="zap" size={14} />
            </li>
          ))}
        </ul>
      </section>
    </Sheet>
  );
}
