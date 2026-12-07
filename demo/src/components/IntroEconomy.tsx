import { ENTERPRISE } from '../lib/mode';
import { ECONOMY, type IntroRequest, type RequestKind } from '../data/economy';
import { PEOPLE_BY_ID } from '../data/people';
import { useStore } from '../lib/store';
import { Avatar, Icon } from './bits';
import { firstName } from './NetworkGraph';

/** The karma price next to a button: the zap and amount, or the crossed-out price when the institution covers it. */
export function Price({ price, inline = false }: { price: number; inline?: boolean }) {
  const { membership } = useStore();
  if (ENTERPRISE) return <span className={`price ${inline ? 'inline' : ''}`}><Icon name="zap" size={13} /> {price} Karma</span>;
  return membership === 'institution'
    ? <span className={`price is-covered ${inline ? 'inline' : ''}`}><s><Icon name="zap" size={13} /> {price} karma</s><em>Covered by {ECONOMY.sponsor}</em></span>
    : <span className={`price ${inline ? 'inline' : ''}`}><Icon name="zap" size={13} /> {price} karma</span>;
}

/**
 * A button label with its price that never wraps: "Request introduction · ⚡ 25 karma" on one line. When the
 * institution covers it, the price is struck through and "Covered by Harvard" sits underneath as a sub-label.
 */
export function CtaLabel({ label, price }: { label: string; price: number }) {
  const { membership } = useStore();
  if (!ENTERPRISE && membership === 'institution') {
    return (
      <span className="cta-in">
        <span className="cta-main">
          {label} <span className="cta-dot" aria-hidden="true">·</span>{' '}
          <span className="price inline is-covered"><s><Icon name="zap" size={13} /> {price} karma</s></span>
        </span>
        <span className="cta-sub">Covered by {ECONOMY.sponsor}</span>
      </span>
    );
  }
  return <span className="cta-main">{label} <span className="cta-dot" aria-hidden="true">·</span> <Price price={price} inline /></span>;
}

/** The line under a button: the refund promise, or the institution's coverage. */
export function Reassure({ price, kind = 'intro' }: { price: number; kind?: RequestKind }) {
  const { membership, availableKarma } = useStore();
  const refund = kind === 'intro' ? 'Your karma is refunded if the introduction falls through.'
    : ECONOMY.messaging.refundIfUnanswered ? 'Your karma is refunded if you get no reply. Later messages are free.' : 'Only the first message costs karma. Later messages are free.';
  if (ENTERPRISE) {
    return (
      <>
        <p className="reassure"><Icon name="shield" size={14} /> <span>Paid from {ECONOMY.sponsor}’s Karma allocation and refunded if the introduction falls through.</span></p>
        <p className="reassure"><Icon name="users" size={14} /> <span>The introducer decides whether to accept. Nothing is shared without their yes.</span></p>
      </>
    );
  }
  if (membership === 'institution') {
    return <p className="reassure"><Icon name="school" size={14} /> <span>Included with your {ECONOMY.sponsor} membership. No karma needed.</span></p>;
  }
  return (
    <>
      <p className="reassure"><Icon name="shield" size={14} /> <span>{refund}</span></p>
      {availableKarma < price && (
        <p className="reassure is-low"><Icon name="zap" size={14} /> <span>You have {availableKarma} karma available. Help someone in a Pipeline to earn more.</span></p>
      )}
    </>
  );
}

/** Can John start this right now? Covered members can while their institution's reserve lasts. */
export function useCanAfford(price: number): boolean {
  const { membership, availableKarma, institution } = useStore();
  return membership === 'institution' ? institution.available >= price : availableKarma >= price;
}

/** One request's status, with discreet demo controls to simulate how it ends. */
export function IntroStatusCard({ id, compact = false }: { id: string; compact?: boolean }) {
  const { resolveIntro, requests } = useStore();
  const request: IntroRequest | undefined = requests.find((r) => r.id === id);
  if (!request) return null;
  const isMsg = request.kind === 'message';
  const target = PEOPLE_BY_ID[request.target];
  const via = request.via.map((v) => PEOPLE_BY_ID[v]);
  const helpers = via.map((v) => firstName(v.name)).join(' and ');
  const t = firstName(target.name);
  const cover = ENTERPRISE ? `${ECONOMY.sponsor} Karma allocation` : `Covered by ${ECONOMY.sponsor}`;
  const none = ENTERPRISE ? `${request.price} Karma returned to ${ECONOMY.sponsor}’s allocation.` : request.covered ? 'Nothing was charged.' : `Your ${request.price} karma was refunded in full.`;

  const states = {
    pending: { icon: 'hourglass' as const, tone: 'pending', title: isMsg ? 'Message sent' : ENTERPRISE ? 'Waiting for ' + helpers : 'Introduction pending',
      body: ENTERPRISE ? `${request.price} Karma is reserved from ${ECONOMY.sponsor}’s allocation until ${helpers} ${via.length > 1 ? 'respond' : 'responds'}.` : isMsg
        ? (request.covered ? `Waiting for a reply from ${t}. ${cover}.` : `${request.price} karma is reserved until ${t} replies.`)
        : (request.covered ? `${helpers} was notified. ${cover}.` : `${request.price} karma is reserved until the introduction is completed. ${helpers} was notified.`) },
    completed: { icon: 'check' as const, tone: 'done', title: isMsg ? 'Conversation started' : 'Introduction made',
      body: ENTERPRISE ? `${helpers} accepted and introduced you to ${t}. ${request.price} Karma spent from the allocation.` : isMsg ? `${t} replied. ${request.covered ? cover : `${request.price} karma spent`}. Replies from here are free.`
        : `${helpers} introduced you to ${t}. ${request.covered ? cover : `${request.price} karma spent`}.` },
    declined: { icon: 'refund' as const, tone: 'refund', title: ENTERPRISE ? `${helpers} declined` : 'Introduction declined', body: none },
    expired: { icon: 'refund' as const, tone: 'refund', title: isMsg ? 'No reply yet' : 'Request expired', body: none },
  }[request.status];

  return (
    <div className={`istat is-${states.tone} ${compact ? 'is-compact' : ''}`} role="status" aria-live="polite" data-tour="intro-status">
      <div className="istat-row">
        <span className="istat-ico"><Icon name={states.icon} size={18} /></span>
        <div className="grow">
          <strong>{states.title} · {t}</strong>
          <span className="fine">{states.body}</span>
        </div>
        {request.status === 'pending' && !request.covered && <span className="price"><Icon name="zap" size={13} /> {request.price}</span>}
        {request.status === 'pending' && request.covered && !ENTERPRISE && <span className="chip ghost">{cover}</span>}
        {request.status === 'pending' && request.covered && ENTERPRISE && <span className="price"><Icon name="zap" size={13} /> {request.price}</span>}
      </div>
      {!isMsg && via.length > 0 && (
        <div className="istat-via">
          {via.map((v) => <Avatar key={v.id} person={v} size={22} />)}
          <span className="fine">via {via.map((v) => v.name).join(' and ')}</span>
        </div>
      )}
      {request.status === 'pending' && (
        <div className="demo-row" aria-label="Demo controls" data-tour="demo-outcome">
          <span className="demo-tag">Demo</span>
          <span className="fine">{ENTERPRISE ? `Simulate ${helpers}’s response` : 'Simulate the outcome'}</span>
          {isMsg ? (
            <>
              <button className="mini good" onClick={() => resolveIntro(request.id, 'completed')}><Icon name="check" size={13} /> Replies</button>
              <button className="mini" onClick={() => resolveIntro(request.id, 'expired')}><Icon name="clock" size={13} /> No reply</button>
            </>
          ) : (
            <>
              <button className="mini good" onClick={() => resolveIntro(request.id, 'completed')}><Icon name="check" size={13} /> {ENTERPRISE ? `${helpers} ${via.length > 1 ? 'accept' : 'accepts'}` : 'Completed'}</button>
              <button className="mini" onClick={() => resolveIntro(request.id, 'declined')}><Icon name="refund" size={13} /> {ENTERPRISE ? `${helpers} ${via.length > 1 ? 'decline' : 'declines'}` : 'Declined'}</button>
              {!ENTERPRISE && <button className="mini" onClick={() => resolveIntro(request.id, 'expired')}><Icon name="clock" size={13} /> Expires</button>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Presenter control: show the business model both ways (covered by the university, or paying with karma). */
export function MembershipSwitch({ label = true }: { label?: boolean }) {
  const { membership, setMembership } = useStore();
  if (ENTERPRISE) return null;
  return (
    <div className="m-switch" role="group" aria-label="Membership (demo)">
      {label && <span className="demo-tag">Demo</span>}
      <div className="seg">
        <button className={membership === 'institution' ? 'is-on' : ''} onClick={() => setMembership('institution')}><Icon name="school" size={14} /> Harvard-sponsored</button>
        <button className={membership === 'independent' ? 'is-on' : ''} onClick={() => setMembership('independent')}><Icon name="user" size={14} /> Independent</button>
      </div>
    </div>
  );
}
