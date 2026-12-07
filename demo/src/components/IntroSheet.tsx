import { ENTERPRISE } from '../lib/mode';
import { useRef, useState } from 'react';
import { ECONOMY, introPrice, type RequestKind } from '../data/economy';
import { sharedPipelines } from '../data/graph';
import { JOHN_ID, PEOPLE_BY_ID, subtitle } from '../data/people';
import { PIPELINES_BY_ID } from '../data/pipelines';
import { useCountUp } from '../lib/useCountUp';
import { useStore } from '../lib/store';
import { useTour } from '../lib/tour';
import { Avatar, Icon, Sheet } from './bits';
import { IntroStatusCard, Price, Reassure, useCanAfford } from './IntroEconomy';
import { firstName } from './NetworkGraph';

/**
 * The editable first draft of an introduction request, addressed to the first intermediary. With one intermediary
 * they can introduce John to the target directly; with two, the next person in the chain is named.
 */
export const introDraft = (target: string, via: string[]) => {
  const t = PEOPLE_BY_ID[target];
  const hi = `Hi ${firstName(PEOPLE_BY_ID[via[0]].name)}`;
  const ask = via[1]
    ? `I believe you could connect me through ${firstName(PEOPLE_BY_ID[via[1]].name)}. Would you be open to an introduction?`
    : `Would you be open to introducing me to ${firstName(t.name)}?`;
  if (ENTERPRISE) {
    return `${hi}, I am hoping to reach ${t.name}, ${t.title} at ${t.org}, about how Northgate’s planning and forecasting platform could help their team. ${ask} No pressure either way. Thank you!`;
  }
  const interest = t.interests[0] ? ` I am interested in ${t.interests[0].toLowerCase()}.` : '';
  // "I would love to meet Camille" already names the target, so a direct ask stays short.
  return `${hi}, I would love to meet ${firstName(t.name)}. ${via[1] ? ask : 'Would you be open to introducing us?'}${interest} Thank you!`;
};
export const messageDraft = (target: string) => {
  const t = PEOPLE_BY_ID[target];
  const shared = sharedPipelines(JOHN_ID, target)[0] ?? t.pipelines[0];
  return `Hi ${firstName(t.name)}, we are both part of ${shared ? PIPELINES_BY_ID[shared].name : 'Pipeline'}. I would appreciate 15 minutes to hear how you got into ${t.org}. Thank you!`;
};

/** The one Pipeline a contribution is attributed to: where John and the helper already share a community. */
export const attributionFor = (helper: string, target: string): string =>
  sharedPipelines(JOHN_ID, helper)[0] ?? sharedPipelines(JOHN_ID, target)[0] ?? PEOPLE_BY_ID[helper].pipelines[0];

/** Ask for an introduction, or open a new conversation. Sending reserves the karma; nothing is spent until it completes. */
export function IntroSheet({ target, via, mode = 'intro', onClose }: { target: string; via: string[]; mode?: RequestKind; onClose: () => void }) {
  const { requestKarma, availableKarma, membership, institution } = useStore();
  const allocBefore = useRef(institution.available);
  const tour = useTour();
  const t = PEOPLE_BY_ID[target];
  const isMsg = mode === 'message';
  const price = isMsg ? ECONOMY.prices.newConversation : introPrice([JOHN_ID, ...via, target]);
  const afford = useCanAfford(price);
  const [text, setText] = useState(() => (isMsg ? messageDraft(target) : introDraft(target, via)));
  const [sentId, setSentId] = useState<string | null>(null);
  const before = useRef(availableKarma);
  const busy = useRef(false);

  const send = () => {
    if (busy.current || sentId) return; // one tap, one reservation
    busy.current = true;
    before.current = availableKarma;
    allocBefore.current = institution.available;
    const r = requestKarma({ kind: mode, target, via: isMsg ? [target] : via, message: text, price, pipeline: attributionFor(isMsg ? target : via[0], target) });
    if (r) { setSentId(r.id); tour.emit('requested'); } else busy.current = false;
  };

  const allocShown = useCountUp(allocBefore.current, allocBefore.current - price, 900, 500);
  const shown = useCountUp(before.current, membership === 'institution' ? before.current : before.current - price, 900, 500);

  return (
    <Sheet onClose={onClose}>
      {!sentId ? (
        <>
          <h2 className="title">{isMsg ? `Message ${firstName(t.name)}` : 'Request an introduction'}</h2>
          <div className="isheet-who">
            {!isMsg && (
              <div className="isheet-chain">
                <Avatar person={PEOPLE_BY_ID[JOHN_ID]} size={34} />
                {via.map((v) => <span key={v} className="isheet-step"><Icon name="arrow" size={14} /><Avatar person={PEOPLE_BY_ID[v]} size={34} /></span>)}
                <span className="isheet-step"><Icon name="arrow" size={14} /><Avatar person={t} size={34} /></span>
              </div>
            )}
            <p className="muted">{isMsg
              ? `Start a new conversation with ${t.name}, ${subtitle(t)}. Only this first message costs karma.`
              : ENTERPRISE ? `${via.map((v) => PEOPLE_BY_ID[v].name).join(' and ')} can introduce you to ${t.name}, ${subtitle(t)}. ${via.length > 1 ? 'Each of them' : 'They'} can accept or decline.`
              : `${PEOPLE_BY_ID[via[0]].name} can introduce you to ${t.name}, ${subtitle(t)}.`}</p>
          </div>
          <textarea className="input textarea" rows={5} value={text} onChange={(e) => setText(e.target.value)} aria-label="Message" />
          <div className="cta-block">
            <button className="btn btn-primary cta" onClick={send} disabled={!afford || !text.trim()}>
              {isMsg ? 'Send message' : 'Send request'} <span className="cta-dot">·</span> <Price price={price} inline />
            </button>
            <Reassure price={price} kind={mode} />
          </div>
          <p className="fine isheet-note">Simulated: nothing is sent, charged, or shared.{ENTERPRISE ? ' Introductions are always voluntary.' : ''}</p>
        </>
      ) : (
        <div className="isheet-sent">
          <span className="sent-check"><Icon name="check" size={26} stroke={2} /></span>
          <h2 className="title">{isMsg ? 'Message sent' : 'Request sent'}</h2>
          {ENTERPRISE ? (
            <div className="reserve-card">
              <span className="eyebrow">{ECONOMY.sponsor} Karma allocation</span>
              <p className="reserve-num"><b>{allocShown.toLocaleString('en-US')}</b><span className="e-gain reserve-chip">{price} reserved</span></p>
              <p className="fine">Held until {via.map((v) => PEOPLE_BY_ID[v].name.split(' ')[0]).join(' and ')} {via.length > 1 ? 'respond' : 'responds'}, and returned in full if the introduction falls through.</p>
            </div>
          ) : membership === 'institution' ? (
            <p className="muted">Covered by {ECONOMY.sponsor}. Your own karma is untouched.</p>
          ) : (
            <div className="reserve-card">
              <span className="eyebrow">Available karma</span>
              <p className="reserve-num"><b>{shown}</b><span className="e-gain reserve-chip">{price} reserved</span></p>
              <p className="fine">Held until {isMsg ? 'they reply' : 'the introduction is completed'}, and refunded in full if it falls through.</p>
            </div>
          )}
          <IntroStatusCard id={sentId} />
          <button className="btn btn-secondary" onClick={onClose}>Done</button>
        </div>
      )}
    </Sheet>
  );
}
