import { useState } from 'react';
import { Avatar, Icon, Sheet } from '../../components/bits';
import { ComfortSheet } from '../../components/ComfortSheet';
import { InfoTip } from '../../components/Hint';
import { CtaLabel, IntroStatusCard, Reassure, useCanAfford } from '../../components/IntroEconomy';
import { IntroSheet } from '../../components/IntroSheet';
import { ContributionDetails, KarmaStat } from '../../components/PublicKarma';
import { KarmaMark } from '../../components/KarmaMark';
import { ECONOMY, introPrice } from '../../data/economy';
import { describeEntry } from '../../data/comfort';
import { openTo, overlappingAffiliations, sharedInterests } from '../../data/context';
import { JOHN, JOHN_ID, PEOPLE_BY_ID, subtitle } from '../../data/people';
import { PIPELINES_BY_ID } from '../../data/pipelines';
import { mutualCount, routesTo, sharedPipelines, tie } from '../../data/graph';
import { useStore } from '../../lib/store';

export function ProfileSheet({ id, via: initialVia, onClose }: { id: string; via?: string | null; onClose: () => void }) {
  const p = PEOPLE_BY_ID[id];
  const { intros, sendIntro, comfort, requests } = useStore();
  const [introVia, setIntroVia] = useState<string[] | null>(null);
  const [msgOpen, setMsgOpen] = useState(false);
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
  const latest = requests.find((r) => r.kind === 'intro' && r.target === id);
  const convo = requests.find((r) => r.kind === 'message' && r.target === id);
  const convoOpen = !!convo && (convo.status === 'pending' || convo.status === 'completed');
  const msgPrice = ECONOMY.prices.newConversation;
  const msgAfford = useCanAfford(msgPrice);
  const canRequest = !latest || latest.status === 'declined' || latest.status === 'expired';

  const compose = (v: string | null) => {
    // An introduction goes through the karma flow; a message to a direct connection is free.
    if (v) { setVia(v); setIntroVia([v]); return; }
    setVia(v);
    // A new conversation costs karma; once one is open, follow-ups are free.
    if (!convoOpen) { setMsgOpen(true); return; }
    setText('');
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
          <KarmaStat person={id} />
        </div>
      </div>
      <p className="fine fictional">Fictional profile for demonstration</p>

      <div className="profile-stats is-quiet">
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

      <ContributionDetails person={id} />

      {convo && <IntroStatusCard id={convo.id} />}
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
                      <span><span className="namerow"><strong>{m.name}</strong><KarmaMark person={m.id} /></span><span className="fine">{subtitle(m)}</span></span>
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
                <button className="btn btn-primary" onClick={() => compose(null)} disabled={!convoOpen && !msgAfford}>
                  {convoOpen ? <span className="cta-main">Send message <span className="cta-dot" aria-hidden="true">·</span> <span className="price inline">Free</span></span> : <CtaLabel label="Send message" price={msgPrice} />}
                </button>
                {via && <button className="btn btn-secondary" onClick={() => compose(via)} disabled={!afford}><CtaLabel label="Ask for intro" price={price} /></button>}
              </>
            ) : (
              <button className="btn btn-primary" onClick={() => compose(via)} disabled={!via || !afford}>{via ? <CtaLabel label="Request introduction" price={price} /> : 'Request introduction'}</button>
            )}
          </div>
          {via && <div className="cta-block"><Reassure price={price} /></div>}
        </>
      )}
    </Sheet>
    {msgOpen && <IntroSheet target={id} via={[id]} mode="message" onClose={() => setMsgOpen(false)} />}
    {introVia && <IntroSheet target={id} via={introVia} onClose={() => setIntroVia(null)} />}
    {rating && <ComfortSheet id={id} onClose={() => setRating(false)} />}
    </>
  );
}
