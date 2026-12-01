import { useRef, useState } from 'react';
import { introPrice } from '../data/economy';
import { JOHN_ID, PEOPLE_BY_ID, subtitle } from '../data/people';
import { useCountUp } from '../lib/useCountUp';
import { useStore } from '../lib/store';
import { Avatar, Icon, Sheet } from './bits';
import { IntroStatusCard, Price, Reassure, useCanAfford } from './IntroEconomy';
import { firstName } from './NetworkGraph';

const draft = (target: string, via: string[]) => {
  const t = PEOPLE_BY_ID[target];
  return `Hi ${firstName(PEOPLE_BY_ID[via[0]].name)}, I would love to meet ${firstName(t.name)}. Would you be open to introducing us? I am interested in ${t.interests[0]?.toLowerCase()}. Thank you!`;
};

/** Ask someone to make an introduction. Sending reserves the karma; nothing is spent until it is completed. */
export function IntroSheet({ target, via, onClose }: { target: string; via: string[]; onClose: () => void }) {
  const { requestIntro, availableKarma, membership } = useStore();
  const t = PEOPLE_BY_ID[target];
  const price = introPrice([JOHN_ID, ...via, target]);
  const afford = useCanAfford(price);
  const [text, setText] = useState(() => draft(target, via));
  const [sentId, setSentId] = useState<string | null>(null);
  const before = useRef(availableKarma);
  const busy = useRef(false);

  const send = () => {
    if (busy.current || sentId) return; // one tap, one reservation
    busy.current = true;
    before.current = availableKarma;
    const r = requestIntro(target, via, text, price);
    if (r) setSentId(r.id); else busy.current = false;
  };

  const shown = useCountUp(before.current, membership === 'institution' ? before.current : before.current - price, 900, 500);

  return (
    <Sheet onClose={onClose}>
      {!sentId ? (
        <>
          <h2 className="title">Request an introduction</h2>
          <div className="isheet-who">
            <div className="isheet-chain">
              <Avatar person={PEOPLE_BY_ID[JOHN_ID]} size={34} />
              {via.map((v) => <span key={v} className="isheet-step"><Icon name="arrow" size={14} /><Avatar person={PEOPLE_BY_ID[v]} size={34} /></span>)}
              <span className="isheet-step"><Icon name="arrow" size={14} /><Avatar person={t} size={34} /></span>
            </div>
            <p className="muted">{PEOPLE_BY_ID[via[0]].name} can introduce you to {t.name}, {subtitle(t)}.</p>
          </div>
          <textarea className="input textarea" rows={5} value={text} onChange={(e) => setText(e.target.value)} aria-label="Message" />
          <div className="cta-block">
            <button className="btn btn-primary cta" onClick={send} disabled={!afford || !text.trim()}>
              Send request <span className="cta-dot">·</span> <Price price={price} inline />
            </button>
            <Reassure price={price} />
          </div>
          <p className="fine isheet-note">Simulated: nothing is sent, charged, or shared.</p>
        </>
      ) : (
        <div className="isheet-sent">
          <span className="sent-check"><Icon name="check" size={26} stroke={2} /></span>
          <h2 className="title">Request sent</h2>
          {membership === 'institution' ? (
            <p className="muted">Covered by Harvard. No karma was used.</p>
          ) : (
            <div className="reserve-card">
              <span className="eyebrow">Available karma</span>
              <p className="reserve-num"><b>{shown}</b><span className="e-gain reserve-chip">{price} reserved</span></p>
              <p className="fine">Held until the introduction is completed, and refunded in full if it falls through.</p>
            </div>
          )}
          <IntroStatusCard id={sentId} />
          <button className="btn btn-secondary" onClick={onClose}>Done</button>
        </div>
      )}
    </Sheet>
  );
}
