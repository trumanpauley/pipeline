import { useEffect } from 'react';
import { BASE_PIPELINE_KARMA, KARMA_VALUES, rankOf } from '../data/karma';
import { PIPELINES_BY_ID } from '../data/pipelines';
import { useStore } from '../lib/store';
import { useTour } from '../lib/tour';
import { Glyph, Icon, Sheet } from './bits';
import { InfoTip } from './Hint';

const fmt = (n: number) => n.toLocaleString('en-US');

export function KarmaSheet({ onClose }: { onClose: () => void }) {
  const { personalKarma, pipelineKarma, joined, log } = useStore();
  const tour = useTour();
  useEffect(() => { tour.emit('karmaOpened'); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const order = Object.entries(pipelineKarma).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const max = order[0]?.[1] || 1;
  const mine = (id: string) => log.filter((l) => l.pipeline === id && l.fresh).reduce((s, l) => s + l.points, 0);

  return (
    <Sheet onClose={onClose} wide>
      <div className="karma-head">
        <span className="karma-orb"><Icon name="zap" size={22} /></span>
        <div className="grow">
          <p className="eyebrow">Your karma <InfoTip id="karma" /></p>
          <p className="karma-big">{fmt(personalKarma)}</p>
        </div>
      </div>
      <p className="muted karma-line">Earned by helping people in your Pipelines. Every point you earn also counts for the Pipeline where you helped.</p>

      <details className="how" open>
        <summary>How karma works</summary>
        <ul className="how-list">
          {Object.values(KARMA_VALUES).map((v) => (
            <li key={v.label}><span>{v.label}</span><b>+{v.points}</b></li>
          ))}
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

      <section className="stack-s">
        <h3 className="eyebrow">Your contributions</h3>
        <ul className="contrib">
          {log.map((l) => (
            <li key={l.id} className={l.fresh ? 'is-fresh' : ''}>
              <span><strong>{l.label}</strong><span className="fine">{PIPELINES_BY_ID[l.pipeline].name}</span></span>
              <b>+{l.points}</b>
            </li>
          ))}
        </ul>
      </section>
    </Sheet>
  );
}
