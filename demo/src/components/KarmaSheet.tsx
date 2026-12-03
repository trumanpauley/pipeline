import { ENTERPRISE } from '../lib/mode';
import { useEffect } from 'react';
import { BASE_PIPELINE_KARMA, KARMA_VALUES, rankOf } from '../data/karma';
import { PEOPLE_BY_ID } from '../data/people';
import { PIPELINES_BY_ID } from '../data/pipelines';
import { useStore } from '../lib/store';
import { useTour } from '../lib/tour';
import { Glyph, Icon, Sheet } from './bits';
import { InfoTip } from './Hint';
import { IntroStatusCard } from './IntroEconomy';
import { ContributionDetails, KarmaStat } from './PublicKarma';
import { ECONOMY } from '../data/economy';

const fmt = (n: number) => n.toLocaleString('en-US');

export function KarmaSheet({ onClose }: { onClose: () => void }) {
  const { institution, availableKarma: personalKarma, reservedKarma: personalReserved, lifetimeKarma, pipelineKarma, joined, log, received, requests, ledger, membership } = useStore();
  const tour = useTour();
  useEffect(() => { tour.emit('karmaOpened'); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const availableKarma = ENTERPRISE ? institution.available : personalKarma;
  const reservedKarma = ENTERPRISE ? institution.held : personalReserved;
  const order = Object.entries(pipelineKarma).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const max = order[0]?.[1] || 1;
  const mine = (id: string) => log.filter((l) => l.pipeline === id && l.fresh).reduce((s, l) => s + l.points, 0);

  return (
    <Sheet onClose={onClose} wide>
      <div className="karma-head">
        <span className="karma-orb"><Icon name="zap" size={22} /></span>
        <div className="karma-pair">
          <div>
            <p className="eyebrow">{ENTERPRISE ? `${ECONOMY.sponsor} Karma allocation` : 'Karma balance'} {!ENTERPRISE && <InfoTip id="balance" />}</p>
            <p className="karma-big">{fmt(availableKarma)}</p>
            <p className="fine karma-held"><Icon name="lock" size={12} /> {ENTERPRISE ? 'Company-funded' : 'Private'}{reservedKarma > 0 ? ` · ${reservedKarma} reserved` : ''}</p>
          </div>
          <div>
            <p className="eyebrow">Lifetime earned <InfoTip id="lifetime" /></p>
            <p className="karma-big is-lifetime">{fmt(lifetimeKarma)}</p>
            <p className="fine karma-held"><Icon name="users" size={12} /> Public</p>
          </div>
        </div>
      </div>
      {membership === 'institution' && !ENTERPRISE && (
        <p className="covered-line"><Icon name="school" size={15} /> Covered by {ECONOMY.sponsor} <InfoTip id="funding" /></p>
      )}
      <p className="muted karma-line">{ENTERPRISE ? `Searching your network is free. Introductions are paid from ${ECONOMY.sponsor}’s Karma allocation and returned if they fall through. Your lifetime Karma earned is yours: it is never spent and is separate from the company allocation.` : 'Searching your network is free. Asking for an introduction costs karma, refunded if it falls through. Your lifetime karma earned never goes down when you spend.'}</p>

      <details className="how" open>
        <summary>How karma works</summary>
        <ul className="how-list">
          {Object.values(KARMA_VALUES).map((v) => (
            <li key={v.label}><span>{v.label}</span><b>+{v.points}</b></li>
          ))}
        </ul>
        <ul className="how-list">
          <li><span>Search your network</span><b>Free</b></li>
          <li><span>Introduction (per person)</span><b>{ECONOMY.prices.introPerIntermediary}</b></li>
        </ul>
        <p className="fine">Karma rewards help that someone confirms was useful. It does not count popularity, follower counts, or how often you post. These point values are illustrative for this demo.</p>
      </details>

      <section className="stack-s">
        <h3 className="eyebrow">Pipeline standings</h3>
        <ol className="standings">
          {order.map(([id, v], i) => {
            const p = PIPELINES_BY_ID[id];
            const rank = i + 1;
            const delta = rankOf(BASE_PIPELINE_KARMA, id) - rank;
            const gain = mine(id);
            return (
              <li key={id} className={`stand ${gain ? 'is-boosted' : ''} ${joined.includes(id) ? 'is-mine' : ''}`}>
                <span className="stand-rank">{rank}</span>
                <span className="stand-glyph" style={{ background: `linear-gradient(135deg, hsl(${p.hue[0]} 55% 40%), hsl(${p.hue[1]} 55% 24%))` }}><Glyph kind={p.kind} size={16} /></span>
                <span className="stand-main">
                  <span className="stand-name">{p.name}{joined.includes(id) && <i className="you-dot" title="You are in this Pipeline" />}</span>
                  <span className="stand-bar"><i style={{ width: `${(v / max) * 100}%` }} /></span>
                </span>
                <span className="stand-num">
                  <b>{fmt(v)}</b>
                  {gain > 0 && <span className="e-gain">+{gain} you</span>}
                  {delta > 0 && <span className="stand-up"><Icon name="up" size={12} />{delta}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      {requests.length > 0 && (
        <section className="stack-s">
          <h3 className="eyebrow">Introduction requests</h3>
          <div className="stack-s">{requests.map((r) => <IntroStatusCard key={r.id} id={r.id} compact />)}</div>
        </section>
      )}

      {ledger.length > 0 && (
        <section className="stack-s">
          <h3 className="eyebrow">Karma activity</h3>
          <ul className="contrib">
            {ledger.map((l) => (
              <li key={l.id} className={l.fresh ? 'is-fresh' : ''}>
                <span><strong>{l.label}</strong></span>
                <b className={l.amount > 0 ? 'is-plus' : l.amount < 0 ? 'is-minus' : ''}>{l.amount > 0 ? `+${l.amount}` : l.amount < 0 ? `−${-l.amount}` : l.kind === 'covered' ? 'Included' : 'Spent'}</b>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="stack-s">
        <h3 className="eyebrow">How others see you</h3>
        <KarmaStat person="john" />
        <ContributionDetails person="john" />
      </section>

      <section className="stack-s">
        <h3 className="eyebrow">Help you provided</h3>
        <ul className="contrib">
          {log.map((l) => (
            <li key={l.id} className={l.fresh ? 'is-fresh' : ''}>
              <span><strong>{l.label}</strong><span className="fine">{PIPELINES_BY_ID[l.pipeline].name}</span></span>
              <b>+{l.points}</b>
            </li>
          ))}
        </ul>
      </section>

      <section className="stack-s">
        <h3 className="eyebrow">Help you received</h3>
        <ul className="contrib">
          {received.map((r) => (
            <li key={r.id} className={r.fresh ? 'is-fresh' : ''}>
              <span><strong>{r.note}</strong><span className="fine">{PEOPLE_BY_ID[r.helper].name} · {PIPELINES_BY_ID[r.pipeline].name}</span></span>
              <Icon name="check" size={16} />
            </li>
          ))}
        </ul>
        <p className="fine">Private to you. It records who helped, however it was funded, and is never shown as a score.</p>
      </section>
    </Sheet>
  );
}
