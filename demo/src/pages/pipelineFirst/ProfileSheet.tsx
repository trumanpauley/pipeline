import { useState } from 'react';
import { Avatar, Icon, Sheet } from '../../components/bits';
import { ComfortSheet } from '../../components/ComfortSheet';
import { InfoTip } from '../../components/Hint';
import { IntroStatusCard, Price, Reassure, useCanAfford } from '../../components/IntroEconomy';
import { IntroSheet } from '../../components/IntroSheet';
import { introPrice } from '../../data/economy';
import { describeEntry } from '../../data/comfort';
import { openTo, overlappingAffiliations, sharedInterests } from '../../data/context';
import { JOHN, JOHN_ID, PEOPLE_BY_ID, subtitle } from '../../data/people';
import { PIPELINES_BY_ID } from '../../data/pipelines';
import { mutualCount, routesTo, sharedPipelines, tie } from '../../data/graph';
import { useStore } from '../../lib/store';

const first = (name: string) => name.replace(/^(Dr\.|Prof\.)\s+/, '').split(' ')[0];

function draftFor(targetId: string, via: string | null): string {
  const t = PEOPLE_BY_ID[targetId];
  if (via) {
    return `Hi ${first(PEOPLE_BY_ID[via].name)}, I would love to meet ${first(t.name)}. Would you be open to introducing us? I am interested in ${t.interests[0]?.toLowerCase()}. Thank you!`;
  }
  const shared = t.pipelines.find((x) => JOHN.pipelines.includes(x));
  return `Hi ${first(t.name)}, we are both part of ${shared ? PIPELINES_BY_ID[shared].name : 'Pipeline'}. I would appreciate 15 minutes to hear how you got into ${t.org}. Thank you!`;
}

export function ProfileSheet({ id, via: initialVia, onClose }: { id: string; via?: string | null; onClose: () => void }) {
  const p = PEOPLE_BY_ID[id];
  const { intros, sendIntro, comfort, requests } = useStore();
  const [introVia, setIntroVia] = useState<string[] | null>(null);
  const [rating, setRating] = useState(false);
  // People who can introduce you, in the order Pipeline would recommend them.
  const paths = routesTo(id, comfort).filter((r) => r.path.length === 3).map((r) => ({ via: r.path[1] }));
  const direct = tie(JOHN_ID, id);
  const [via, setVia] = useState<string | null>(initialVia ?? (direct === 0 ? paths[0]?.via ?? null : null));
  const [composing, setComposing] = useState(false);
  const [text, setText] = useState('');
  const sent = intros[id];
  const shared = p.pipelines.filter((x) => JOHN.pipelines.includes(x));

  const price = introPrice([JOHN_ID, via ?? '', id]);
  const afford = useCanAfford(price);
  const latest = requests.find((r) => r.target === id);
  const canRequest = !latest || latest.status === 'declined' || latest.status === 'expired';

  const compose = (v: string | null) => {
    // An introduction goes through the karma flow; a message to a direct connection is free.
    if (v) { setVia(v); setIntroVia([v]); return; }
    setVia(v);
    setText(draftFor(id, v));
    setComposing(true);
  };

  return (
    <>
    <Sheet onClose={onClose}>
      <div className="profile-head">
        <Avatar person={p} size={72} />
        <div>
          <h2 className="title">{p.name}</h2>
          <p className="muted">{subtitle(p)}</p>
          <p className="fine">{p.education}{p.gradYear ? ` · ${p.gradYear}` : ''} · {p.location}</p>
        </div>
      </div>
      <p className="fine fictional">Fictional profile for demonstration</p>

      <div className="profile-stats">
        <div>
          <span className="eyebrow">Connection</span>
          <strong>{direct > 0 ? 'Direct connection' : 'Not directly connected'}</strong>
          <span className="fine">{mutualCount(id) ? `${mutualCount(id)} mutual connection${mutualCount(id) > 1 ? 's' : ''}` : 'No mutual connections'}</span>
        </div>
        <div>
          <span className="eyebrow">Open to</span>
          {openTo(p).length
            ? <span className="chips">{openTo(p).map((o) => <span key={o} className="chip ghost">{o}</span>)}</span>
            : <span className="fine">Nothing listed</span>}
        </div>
      </div>

      <div className="comfort-row">
        <span className="comfort-lock"><Icon name="lock" size={16} /></span>
        <div className="grow">
          <strong>Your comfort reaching out</strong>
          <span className="fine">{describeEntry(comfort[id])} · only you can see this</span>
        </div>
        <button className="chip" onClick={() => setRating(true)}>{comfort[id]?.kind === 'rated' ? 'Update' : 'Rate'}</button>
      </div>

      <section className="stack-s">
        <h3 className="eyebrow">Shared Pipelines <InfoTip id="profile" /></h3>
        <div className="chips">
          {shared.length
            ? shared.map((s) => <span key={s} className="chip">{PIPELINES_BY_ID[s].name}</span>)
            : <span className="fine">None yet</span>}
        </div>
        {(overlappingAffiliations(id).length > 0 || sharedInterests(id).length > 0) && (
          <p className="fine">
            {overlappingAffiliations(id).length > 0 && <>Both part of {overlappingAffiliations(id).join(', ')}. </>}
            {sharedInterests(id).length > 0 && <>Shared interests: {sharedInterests(id).join(', ')}.</>}
          </p>
        )}
      </section>

      <section className="stack-s">
        <h3 className="eyebrow">Experience</h3>
        <ul className="exp">
          {p.experience.map((e, i) => (
            <li key={i}><strong>{e.title}</strong><span>{e.org} · {e.when}</span></li>
          ))}
        </ul>
      </section>

      <section className="stack-s">
        <h3 className="eyebrow">Interests</h3>
        <div className="chips">{p.interests.map((i) => <span key={i} className="chip ghost">{i}</span>)}</div>
      </section>

      {latest && <IntroStatusCard id={latest.id} />}
      {sent ? (
        <div className="sent">
          <Icon name="check" />
          {sent.via ? `Introduction requested through ${PEOPLE_BY_ID[sent.via].name}` : 'Message sent'} (simulated)
        </div>
      ) : latest && !canRequest ? null : composing ? (
        <div className="compose">
          <textarea className="input textarea" rows={5} value={text} onChange={(e) => setText(e.target.value)} aria-label="Message" />
          <div className="row">
            <button className="btn btn-ghost" onClick={() => setComposing(false)}>Cancel</button>
            <button className="btn btn-primary" onClick={() => { sendIntro(id, via, text); setComposing(false); }}>
              <Icon name="send" size={16} />&nbsp;Send (simulated)
            </button>
          </div>
        </div>
      ) : (
        <>
          {paths.length > 0 && (
            <section className="stack-s">
              <h3 className="eyebrow">{direct ? 'Or ask a mutual connection' : 'Who can introduce you'}</h3>
              <div className="paths">
                {paths.slice(0, 3).map((x) => {
                  const m = PEOPLE_BY_ID[x.via];
                  return (
                    <button key={x.via} className={`path ${via === x.via ? 'is-on' : ''}`} onClick={() => setVia(x.via)}>
                      <Avatar person={m} size={32} />
                      <span><strong>{m.name}</strong><span className="fine">{subtitle(m)}</span></span>
                      <span className="fine path-shared">{sharedPipelines(JOHN_ID, x.via).slice(0, 2).map((s) => PIPELINES_BY_ID[s].name).join(' · ')}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
          <div className="row">
            {direct > 0 ? (
              <>
                <button className="btn btn-primary" onClick={() => compose(null)}>Send message</button>
                {via && <button className="btn btn-secondary" onClick={() => compose(via)} disabled={!afford}>Ask for intro <Price price={price} inline /></button>}
              </>
            ) : (
              <button className="btn btn-primary" onClick={() => compose(via)} disabled={!via || !afford}>Request introduction {via && <><span className="cta-dot">·</span> <Price price={price} inline /></>}</button>
            )}
          </div>
          {via && <div className="cta-block"><Reassure price={price} /></div>}
        </>
      )}
    </Sheet>
    {introVia && <IntroSheet target={id} via={introVia} onClose={() => setIntroVia(null)} />}
    {rating && <ComfortSheet id={id} onClose={() => setRating(false)} />}
    </>
  );
}
